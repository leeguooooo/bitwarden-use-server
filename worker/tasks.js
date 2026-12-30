import { digest } from './auth.js'

const uuid = value => typeof value==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
const clock = "(CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER))"
const fields = `t.id,t.member_id AS memberId,t.resource_id AS resourceId,t.version,
  t.vault_id AS vaultId,t.environment,t.action,
  CASE WHEN t.effective='canceled' AND t.claimed_at IS NOT NULL THEN 'stopped' ELSE t.effective END AS state,t.created_at AS createdAt,
  t.expires_at AS expiresAt,t.requested_at AS requestedAt,t.claimed_at AS claimedAt,t.finished_at AS finishedAt`
const order = "ORDER BY CASE WHEN t.effective IN ('ready','requested','claimed') THEN 0 ELSE 1 END,t.created_at DESC,t.id LIMIT 200"
function exact(input,names) {
  if (!input || typeof input!=='object' || Array.isArray(input) ||
      Object.keys(input).length!==names.length || names.some(k=>!Object.hasOwn(input,k))) throw 400
}
async function commit(stmt) {
  const result=await stmt.run()
  if (result.meta.changes!==1) throw 409
  return {ok:true}
}

export async function memberTasksRoute(db,token,method,path,version) {
  const hash=await digest(token)
  if (method==='GET' && path==='/v1/member/tasks') {
    const {results}=await db(`SELECT m.owner_id AS orgId,m.id AS subject,${fields}
      FROM team_active_members m LEFT JOIN team_task_status t ON
        t.owner_id=m.owner_id AND t.member_id=m.id
      WHERE m.token_hash=? ${order}`,hash).all()
    if (!results.length) throw 401
    return {orgId:results[0].orgId,memberId:results[0].subject,
      tasks:results.filter(row=>row.id).map(({orgId,subject,...row})=>row)}
  }
  const id=path.match(/^\/v1\/member\/tasks\/([^/]+)\/request$/)?.[1]
  if (method!=='POST' || !uuid(id)) throw 404
  if (!version) throw 428
  if (!uuid(version)) throw 400
  // No member-supplied options. An atomic predicate rechecks the token,
  // sponsor, current version and expiry before consuming this request slot.
  const changed=await db(`UPDATE team_tasks SET state='requested',requested_at=${clock}
    WHERE id=? AND version=? AND state='ready'
    AND EXISTS(SELECT 1 FROM team_task_status t JOIN team_active_members m
        ON t.member_id=m.id AND t.owner_id=m.owner_id
        WHERE t.id=team_tasks.id AND t.effective='ready' AND m.token_hash=?)`,id,version,hash).run()
  if (changed.meta.changes!==1) {
    if (!await db('SELECT 1 FROM team_active_members WHERE token_hash=?',hash).first()) throw 401
    throw 409
  }
  return {ok:true}
}

export async function ownerTasksRoute(db,u,method,path,version,input) {
  const unresolved=path.match(/^\/v1\/team\/tasks\/review\/([^/]+)\/unknown(?:\/([^/]+))?$/)
  if (unresolved && method==='GET') {
    const [,memberId,after]=unresolved
    if (!uuid(memberId) || (after && !uuid(after))) throw 400
    const {results}=await db.read(`SELECT t.id,t.resource_id AS resourceId,t.member_id AS memberId,
        t.version,t.vault_id AS vaultId,t.environment,t.action,t.claimed_at AS claimedAt,s.started_at AS dispatchAt
      FROM team_task_status t JOIN team_members m ON m.owner_id=t.owner_id AND t.member_id=m.id
      LEFT JOIN team_task_starts s ON s.task_id=t.id
      WHERE t.owner_id=? AND (m.id=? OR m.sponsor_id=?) AND t.effective='unknown' AND t.id>?
      ORDER BY t.id LIMIT 101`,u.id,memberId,memberId,after || '').all()
    const data=results.slice(0,100)
    return {orgId:u.id,memberId,data,next:results.length>100 ? data.at(-1).id : null}
  }
  const subject=path.match(/^\/v1\/team\/tasks\/review\/([^/]+)$/)?.[1]
  if (subject && method==='GET') {
    if (!uuid(subject)) throw 400
    // Keep execution authorization separate from recipient ciphertext
    // receipts. Include inactive people and closed tasks, even beyond the
    // latest task page. Only the bounded active set needs per-task detail.
    const {results}=await db.read(`SELECT m.id AS memberId,
        COUNT(t.id) AS granted,COUNT(t.requested_at) AS requested,
        COUNT(s.task_id) AS dispatched,
        COUNT(CASE WHEN t.effective='unknown' THEN 1 END) AS uncertain,
        MAX(s.started_at) AS lastDispatchAt,
        json_group_array(json_object('id',t.id,'action',t.action,'state',t.effective,
          'resourceId',t.resource_id,'expiresAt',t.expires_at,'dispatchAt',s.started_at))
          FILTER (WHERE t.effective IN ('ready','requested','claimed')) AS active
      FROM team_members m
      LEFT JOIN team_task_status t ON t.owner_id=m.owner_id AND t.member_id=m.id
      LEFT JOIN team_task_starts s ON s.task_id=t.id
      WHERE m.owner_id=? AND (m.id=? OR m.sponsor_id=?)
      GROUP BY m.id ORDER BY m.id`,u.id,subject,subject).all()
    if (!results.some(row=>row.memberId===subject)) throw 404
    return {orgId:u.id,memberId:subject,rows:results.map(row=>({...row,active:JSON.parse(row.active)}))}
  }
  if (path==='/v1/team/tasks' && method==='GET') {
    const {results}=await db.read(`SELECT ${fields} FROM team_task_status t WHERE t.owner_id=? ${order}`,u.id).all()
    return {orgId:u.id,tasks:results}
  }
  if (method!=='POST') throw 405
  if (path==='/v1/team/tasks') {
    exact(input,['id','memberId','resourceId','version','action','expiresAt'])
    const {id,memberId,resourceId,version:expected,action,expiresAt}=input
    if (![id,memberId,resourceId,expected].every(uuid) || typeof action!=='string' ||
        !/^[a-z][a-z0-9-]{0,47}$/.test(action) || !Number.isSafeInteger(expiresAt)) throw 422
    return commit(db.authorized(`INSERT OR IGNORE INTO team_tasks
      (id,owner_id,member_id,resource_id,version,vault_id,environment,action,state,created_at,expires_at)
      SELECT ?,r.owner_id,m.id,r.id,r.version,r.vault_id,r.environment,?,'ready',${clock},?
      FROM team_resources r JOIN team_active_members m ON m.owner_id=r.owner_id
      WHERE r.owner_id=? AND r.id=? AND m.id=? AND r.version=?
        AND ? BETWEEN ${clock}+1 AND ${clock}+3600000
        AND NOT EXISTS(SELECT 1 FROM json_each(r.envelopes) e WHERE json_extract(e.value,'$.memberId')=m.id)
        AND (SELECT count(*) FROM team_task_status t WHERE t.owner_id=r.owner_id
          AND t.effective IN ('ready','requested','claimed'))<100`,
      id,action,expiresAt,u.id,resourceId,memberId,expected,expiresAt))
  }
  const [,id,action]=path.match(/^\/v1\/team\/tasks\/([^/]+)\/(cancel|claim|start|finish)$/) || []
  if (!uuid(id)) throw 404
  if (!version) throw 428
  if (!uuid(version)) throw 400
  const scope=`WHERE id=? AND owner_id=? AND version=?
    AND EXISTS(SELECT 1 FROM team_task_status t WHERE t.id=team_tasks.id AND t.effective`
  const args=[id,u.id,version]
  if (action==='cancel') {
    if (input!==undefined) throw 400
    return commit(db.authorized(`UPDATE team_tasks SET state='canceled',finished_at=${clock}
      ${scope} IN ('ready','requested'))`,...args))
  }
  // A pre-start-check client must fail here, before it would run a helper.
  if (action==='claim' && input?.protocol!=='start-v1') throw 428
  exact(input,action==='finish' ? ['attemptId','state'] : action==='claim' ? ['attemptId','protocol'] : ['attemptId'])
  if (!uuid(input.attemptId)) throw 400
  if (action==='claim') {
    return commit(db.authorized(`UPDATE team_tasks SET state='claimed',claimed_at=${clock},attempt=?
      ${scope}='requested')`,input.attemptId,...args))
  }
  if (action==='start') {
    return commit(db.authorized(`INSERT OR IGNORE INTO team_task_starts(task_id,started_at)
      SELECT t.id,${clock} FROM team_tasks t
      JOIN team_active_members m ON m.id=t.member_id AND m.owner_id=t.owner_id
      JOIN team_resources r ON r.owner_id=t.owner_id AND r.id=t.resource_id
        AND r.version=t.version AND r.vault_id=t.vault_id AND r.environment=t.environment
      WHERE t.id=? AND t.owner_id=? AND t.version=? AND t.state='claimed' AND t.attempt=?
        AND t.claimed_at+20000>${clock} AND t.expires_at>${clock}
        AND NOT EXISTS(SELECT 1 FROM json_each(r.envelopes) e WHERE json_extract(e.value,'$.memberId')=m.id)`,
      ...args,input.attemptId))
  }
  if (!['succeeded','failed','stopped'].includes(input.state)) throw 400
  const result=input.state==='stopped' ? 'canceled' : input.state
  return commit(db.authorized(`UPDATE team_tasks SET state=?,finished_at=${clock},attempt=NULL
    ${scope}='claimed') AND attempt=?
    AND (?='stopped' OR EXISTS(SELECT 1 FROM team_task_starts WHERE task_id=team_tasks.id))`,
    result,...args,input.attemptId,input.state))
}
