import {digest} from './auth.js'

const uuid=s=>typeof s==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s)
const clock="(CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER))"
function exact(obj,names) {
  if (!obj || typeof obj!=='object' || Array.isArray(obj) ||
      Object.keys(obj).length!==names.length || !names.every(k=>Object.hasOwn(obj,k))) throw 400
}
async function commit(stmt) {
  if ((await stmt.run()).meta.changes!==1) throw 409
  return {ok:true}
}

export async function ownerMachines(db,u,method,path,expected,input) {
  const root='/v1/team/machines'
  if (method==='GET' && path===root) {
    const {results}=await db.read(`SELECT id,member_id AS memberId,resource_id AS resourceId,version,
        vault_id AS vaultId,environment,action,created_at AS createdAt,expires_at AS expiresAt,
        run_limit AS "limit",used,state FROM team_machine_status WHERE owner_id=?
        ORDER BY CASE WHEN state IN ('active','running','unknown') THEN 0 ELSE 1 END,
        created_at DESC,id LIMIT 200`,u.id).all()
    return {orgId:u.id,grants:results}
  }
  const review=path.match(/^\/v1\/team\/machines\/review\/([^/]+)(?:\/([^/]+))?$/)
  if (review && method==='GET') {
    const [,subject,after]=review
    if (!uuid(subject) || (after && !uuid(after))) throw 400
    const {results}=await db.read(`SELECT g.id,g.member_id AS memberId,g.resource_id AS resourceId,
        g.version,g.vault_id AS vaultId,g.environment,g.state,g.used,
        (SELECT count(*) FROM team_machine_runs r WHERE r.machine_id=g.id AND r.started_at IS NOT NULL) AS released,
        (SELECT count(*) FROM team_machine_history r WHERE r.machine_id=g.id AND r.state='unknown') AS uncertain,
        count(*) OVER () AS remaining
      FROM team_machine_status g JOIN team_members m ON m.owner_id=g.owner_id AND m.id=g.member_id
      WHERE g.owner_id=? AND (m.id=? OR m.sponsor_id=?) AND g.id>? ORDER BY g.id LIMIT 100`,
      u.id,subject,subject,after || '').all()
    return {orgId:u.id,memberId:subject,remaining:results[0]?.remaining ?? 0,
      data:results.map(({remaining,...row})=>row)}
  }
  const [,id,op]=path.match(/^\/v1\/team\/machines\/([^/]+)\/(runs|revoke)$/) || []
  if (uuid(id) && method==='GET' && op==='runs') {
    const {results}=await db.read(`SELECT r.id,r.claimed_at AS claimedAt,r.started_at AS startedAt,
      r.finished_at AS finishedAt,r.state FROM team_machines g LEFT JOIN team_machine_history r
      ON g.id=r.machine_id WHERE g.owner_id=? AND g.id=? ORDER BY r.claimed_at DESC,r.id LIMIT 100`,u.id,id).all()
    if (!results.length) throw 404
    return {orgId:u.id,id,runs:results.filter(r=>r.id)}
  }
  if (uuid(id) && method==='POST' && op==='revoke') {
    if (input!==undefined) throw 400
    if (!uuid(expected)) throw 428
    return commit(db.authorized(`UPDATE team_machines SET revoked_at=${clock},envelope=NULL
      WHERE id=? AND owner_id=? AND version=? AND revoked_at IS NULL`,id,u.id,expected))
  }
  if (method!=='POST' || path!==root) throw 404
  exact(input,['id','memberId','resourceId','version','action','expiresAt','limit','tokenHash','envelope','previousId'])
  const {memberId,resourceId,version,action,expiresAt,limit,tokenHash,envelope,previousId}=input
  if (![input.id,memberId,resourceId,version].every(uuid) ||
      !(previousId===null || (uuid(previousId) && previousId!==input.id)) ||
      typeof action!=='string' || !/^[a-z][a-z0-9-]{0,47}$/.test(action) ||
      !Number.isSafeInteger(expiresAt) || !Number.isInteger(limit) || limit<1 || limit>100 ||
      typeof tokenHash!=='string' || !/^[A-Za-z0-9_-]{43}$/.test(tokenHash) ||
      typeof envelope!=='string' || envelope.length>100000 || !/^[A-Za-z0-9_-]{40,}$/.test(envelope)) throw 422
  // Rotation and retiring the predecessor (by trigger) are one transaction.
  // Do not rebind a predecessor to a different subject, purpose or resource.
  return commit(db.authorized(`INSERT OR IGNORE INTO team_machines
    (id,owner_id,member_id,resource_id,version,vault_id,environment,action,created_at,
     expires_at,run_limit,token_hash,envelope,previous_id)
    SELECT ?,r.owner_id,m.id,r.id,r.version,r.vault_id,r.environment,?,${clock},?,?,?,?,?
    FROM team_resources r JOIN team_active_members m ON m.owner_id=r.owner_id
    WHERE r.owner_id=? AND r.id=? AND m.id=? AND r.version=?
    AND ? BETWEEN ${clock}+1 AND ${clock}+2592000000
    AND NOT EXISTS(SELECT 1 FROM json_each(r.envelopes) e WHERE json_extract(e.value,'$.memberId')=m.id)
    AND (? IS NULL OR EXISTS(SELECT 1 FROM team_machines g WHERE g.id=? AND g.owner_id=r.owner_id
        AND g.revoked_at IS NULL AND g.resource_id=r.id AND g.member_id=m.id AND g.action=?
        AND NOT EXISTS(SELECT 1 FROM team_machine_runs h WHERE h.machine_id=g.id
          AND h.result IS NULL AND h.claimed_at+60000>${clock})))
    AND (SELECT count(*) FROM team_machine_status g WHERE g.owner_id=r.owner_id AND g.id IS NOT ?
      AND g.state IN ('active','running','unknown'))<100`,
    input.id,action,expiresAt,limit,tokenHash,envelope,previousId,u.id,resourceId,memberId,version,expiresAt,
    previousId,previousId,action,previousId))
}

export async function machineOperation(db,path,token,version,input) {
  const [,id,op]=path.match(/^\/v1\/machine\/([^/]+)\/(claim|start|finish)$/) || []
  if (!uuid(id) || !uuid(version)) throw 400
  exact(input,op==='finish' ? ['runId','state'] : ['runId'])
  if (!uuid(input.runId)) throw 400
  const hash=await digest(token)
  if (op==='claim') {
    // Reserve capacity without disclosing the encrypted selection.
    return commit(db(`INSERT OR IGNORE INTO team_machine_runs(id,machine_id,claimed_at)
      SELECT ?,id,${clock} FROM team_machine_status
      WHERE id=? AND token_hash=? AND version=? AND state='active'`,
      input.runId,id,hash,version))
  }
  const where=`WHERE id=? AND machine_id=? AND result IS NULL AND
    EXISTS(SELECT 1 FROM team_machines WHERE id=? AND token_hash=? AND version=?)`
  const args=[input.runId,id,id,hash,version]
  if (op==='start') {
    const row=await db(`UPDATE team_machine_runs SET started_at=${clock} ${where} AND started_at IS NULL
      AND claimed_at+20000>${clock}
      AND EXISTS(SELECT 1 FROM team_machine_live WHERE id=?)
      RETURNING (SELECT envelope FROM team_machines WHERE id=?) AS envelope`,...args,id,id).first()
    if (!row?.envelope) throw 409
    return {runId:input.runId,envelope:row.envelope}
  }
  if (!['stopped','succeeded','failed'].includes(input.state)) throw 400
  // A revoked runner may still report the outcome of its own in-flight
  // invocation. This transition can never retrieve an envelope or start a run.
  return commit(db(`UPDATE team_machine_runs SET result=?,finished_at=${clock} ${where}
    AND claimed_at+60000>${clock} AND (?='stopped' OR started_at IS NOT NULL)`,input.state,...args,input.state))
}
