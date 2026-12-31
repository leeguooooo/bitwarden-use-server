import { digest } from './auth.js'
import { decideTeamAccess } from './team-policy.js'

const uuid = (s) => typeof s === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s)
const scope = (s) => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(s)
const nowMs = "(CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER))"

function shape(input, fields) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).length !== fields.length || !fields.every((f) => Object.hasOwn(input, f))) throw 400
}

function encoded(value, url = false) {
  if (typeof value !== 'string' || !value) return -1
  try {
    const decoded = atob(url ? value.replaceAll('-', '+').replaceAll('_', '/') : value)
    const normal = btoa(decoded)
    const canonical = url ? normal.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '') : normal
    return value === canonical ? decoded.length : -1
  } catch {
    return -1
  }
}

function wrapped(value, limit) {
  if (typeof value !== 'string' || value.length > limit || !value.startsWith('2.')) return false
  const pieces = value.slice(2).split('|')
  if (pieces.length !== 3 || encoded(pieces[0]) !== 16 || encoded(pieces[2]) !== 32) return false
  const size = encoded(pieces[1])
  return size > 0 && size % 16 === 0
}

function validateMember(m) {
  shape(m, ['id', 'kind', 'sponsorId', 'expiresAt', 'wrapped', 'tokenHash'])
  if (!uuid(m.id) || !wrapped(m.wrapped, 4096) || m.tokenHash?.length !== 43 ||
      encoded(m.tokenHash, true) !== 32) throw 422
  if (m.expiresAt !== null && (!Number.isSafeInteger(m.expiresAt) || m.expiresAt <= Date.now())) throw 422
  if (m.kind === 'employee' && m.sponsorId === null) return
  if (m.kind !== 'guest' || !uuid(m.sponsorId) || m.sponsorId === m.id || m.expiresAt === null) throw 422
}

function validateResource(r) {
  shape(r, ['id', 'vaultId', 'environment', 'version', 'envelopes', 'ownerWrapped'])
  if (!uuid(r.id) || !uuid(r.version) || !scope(r.vaultId) || !scope(r.environment) ||
      !wrapped(r.ownerWrapped, 90000) || !Array.isArray(r.envelopes) || r.envelopes.length > 32) throw 422
  const ids = new Set()
  for (const e of r.envelopes) {
    shape(e, ['memberId', 'ciphertext'])
    if (!uuid(e.memberId) || ids.has(e.memberId) || typeof e.ciphertext !== 'string' ||
        e.ciphertext.length > 87382 || encoded(e.ciphertext, true) < 29) throw 422
    ids.add(e.memberId)
  }
  const envelopes = JSON.stringify(r.envelopes)
  if (envelopes.length > 500000 || JSON.stringify(r).length > 524288) throw 413
  return envelopes
}

const membersFor = "(SELECT json_group_array(json_extract(j.value,'$.memberId')) FROM json_each(r.envelopes) j)"
const asResource = (row) => ({
  id: row.id, vaultId: row.vault_id, environment: row.environment, version: row.version,
  memberIds: JSON.parse(row.member_ids),
  ...(row.direct_ids == null ? {} : { directIds: JSON.parse(row.direct_ids) }),
})

async function overview(db, owner) {
  // A single statement reads one consistent snapshot without projecting any
  // resource payloads or token digests into the owner list.
  const { results } = await db.read(
    `SELECT 'owner' AS kind,json_object('count',(SELECT count(*) FROM team_events WHERE owner_id=owner.id),
      'through',COALESCE((SELECT max(seq) FROM team_events WHERE owner_id=owner.id),0),
      'changeCount',(SELECT count(*) FROM team_changes WHERE owner_id=owner.id),
      'changeThrough',COALESCE((SELECT max(seq) FROM team_changes WHERE owner_id=owner.id),0)) AS item FROM owner WHERE id=?
     UNION ALL SELECT 'member',json_object('id',id,'kind',kind,'active',active,'expiresAt',expires_at,
      'sponsorId',sponsor_id,'wrapped',wrapped) FROM team_members WHERE owner_id=?
     UNION ALL SELECT 'group',json_object('id',id,'version',version,'wrapped',wrapped,
      'memberIds',json(member_ids),'resourceIds',json(resource_ids)) FROM team_groups WHERE owner_id=?
     UNION ALL SELECT 'resource',json_object('id',r.id,'vaultId',r.vault_id,'environment',r.environment,
      'version',r.version,'memberIds',json(${membersFor}),'directIds',json(d.member_ids))
      FROM team_resources r LEFT JOIN team_resource_direct d ON d.resource_id=r.id WHERE r.owner_id=?
     UNION ALL SELECT 'event',json_object('memberId',member_id,'resourceId',resource_id,
      'version',version,'at',at) FROM (SELECT * FROM team_events WHERE owner_id=? ORDER BY seq DESC LIMIT 100)`,
    owner, owner, owner, owner, owner,
  ).all()
  if (!results.some((row) => row.kind === 'owner')) throw 401
  const rows = (kind) => results.filter((row) => row.kind === kind).map((row) => JSON.parse(row.item))
  const page=rows('owner')[0]
  return {
    orgId: owner,
    eventCount: page.count,
    eventThrough: page.through,
    changeCount: page.changeCount,
    changeThrough: page.changeThrough,
    members: rows('member').map((m) => ({ ...m, active: m.active === 1 })),
    groups: rows('group'),
    resources: rows('resource').map(({ directIds, ...resource }) =>
      directIds == null ? resource : { ...resource, directIds }),
    events: rows('event').reverse(),
  }
}

async function write(statement) {
  if (!(await statement.run()).meta.changes) throw 409
  return { ok: true }
}

function addMember(db, owner, m) {
  validateMember(m)
  return write(db.authorized(
    `INSERT INTO team_members(id,owner_id,kind,sponsor_id,expires_at,wrapped,token_hash)
     SELECT ?,id,?,?,?,?,? FROM owner WHERE id=?
     AND (SELECT count(*) FROM team_active_members WHERE owner_id=?)<128
     AND NOT EXISTS(SELECT 1 FROM team_members WHERE id=? OR token_hash=?)
     AND (? IS NULL OR ?>${nowMs})
     AND (? IS NULL OR EXISTS(SELECT 1 FROM team_active_members WHERE id=? AND owner_id=? AND kind='employee'))`,
    m.id, m.kind, m.sponsorId, m.expiresAt, m.wrapped, m.tokenHash, owner,
    owner, m.id, m.tokenHash, m.expiresAt, m.expiresAt, m.sponsorId, m.sponsorId, owner,
  ))
}

// Validate every recipient again under the same write lock as the version CAS.
const allowed = `NOT EXISTS(SELECT 1 FROM team_versions WHERE version=?)
  AND NOT EXISTS(SELECT 1 FROM json_each(?) e WHERE NOT EXISTS(
    SELECT 1 FROM team_active_members m WHERE m.owner_id=? AND m.id=json_extract(e.value,'$.memberId')))`

export async function ownerTeam(db, u, method, path, input, ifMatch) {
  const owner = u?.id
  if (!owner || !(await db.read('SELECT 1 FROM owner WHERE id=?', owner).first())) throw 401
  if (path === '/v1/team' && method === 'GET') return overview(db, owner)
  if (path === '/v1/team/groups' && method === 'POST') return changeGroup(db, owner, method, null, input)
  const group = path.match(/^\/v1\/team\/groups\/([^/]+)$/)
  if (group && uuid(group[1]) && ['PUT', 'DELETE'].includes(method))
    return changeGroup(db, owner, method, group[1], input, ifMatch)
  if (path === '/v1/team/members' && method === 'POST') return addMember(db, owner, input)
  const member = path.match(/^\/v1\/team\/members\/([^/]+)$/)
  if (member && method === 'DELETE' && uuid(member[1])) {
    return write(db.authorized(
      'UPDATE team_members SET active=0 WHERE id=? AND owner_id=? AND active=1', member[1], owner,
    ))
  }
  if (path === '/v1/team/resources' && method === 'POST') {
    const envelopes = validateResource(input)
    const { id, version, vaultId, environment, ownerWrapped } = input
    return write(db.authorized(
      `INSERT INTO team_resources(id,owner_id,vault_id,environment,version,owner_wrapped,envelopes)
       SELECT ?,id,?,?,?,?,? FROM owner WHERE id=?
       AND (SELECT count(*) FROM team_resources WHERE owner_id=?)<256
       AND NOT EXISTS(SELECT 1 FROM team_versions WHERE owner_id=? AND resource_id=?)
       AND ${allowed}`,
      id, vaultId, environment, version, ownerWrapped, envelopes, owner, owner, owner, id,
      version, envelopes, owner,
    ))
  }
  const incident = path.match(/^\/v1\/team\/resources\/([^/]+)\/(exposure|stop)$/)
  if (incident && uuid(incident[1])) {
    const [, resourceId, operation] = incident
    if (operation === 'exposure' && method === 'GET') return exposure(db, owner, resourceId)
    if (operation === 'stop' && method === 'POST') return stopResource(db, owner, resourceId, input, ifMatch)
    throw 405
  }
  const match = path.match(/^\/v1\/team\/resources\/([^/]+)$/)
  if (!match || !uuid(match[1])) throw 404
  const id = match[1]
  if (method === 'GET') {
    const row = await db.read(
      `SELECT r.id,r.vault_id,r.environment,r.version,${membersFor} AS member_ids,r.owner_wrapped,d.member_ids AS direct_ids
       FROM team_resources r LEFT JOIN team_resource_direct d ON d.resource_id=r.id WHERE r.id=? AND r.owner_id=?`, id, owner,
    ).first()
    if (!row) throw 404
    return { ...asResource(row), ownerWrapped: row.owner_wrapped }
  }
  if (method !== 'PUT' && method !== 'DELETE') throw 405
  if (!ifMatch) throw 428
  if (!uuid(ifMatch)) throw 409
  if (method === 'DELETE') {
    return write(db.authorized(
      `DELETE FROM team_resources WHERE id=? AND owner_id=? AND version=?
       AND NOT EXISTS(SELECT 1 FROM team_resource_direct WHERE resource_id=team_resources.id)
       AND NOT EXISTS(SELECT 1 FROM team_groups g,json_each(g.resource_ids) j
         WHERE g.owner_id=team_resources.owner_id AND j.value=team_resources.id)`, id, owner, ifMatch,
    ))
  }
  if (input && Object.hasOwn(input, 'directIds')) {
    const { directIds, ...resource } = input
    if (resource.id !== id) throw 422
    const state = await overview(db, owner)
    if (!state.groups.some((g) => g.resourceIds.includes(id))) throw 409
    return rewrite(db, state, state.groups, [{ previousVersion: ifMatch, directIds, resource }], null)
  }
  const envelopes = validateResource(input)
  if (input.id !== id) throw 422
  return write(db.authorized(
    `UPDATE team_resources SET version=?,owner_wrapped=?,envelopes=?
     WHERE id=? AND owner_id=? AND version=? AND vault_id=? AND environment=? AND ${allowed}
       AND NOT EXISTS(SELECT 1 FROM team_resource_direct WHERE resource_id=team_resources.id)
       AND NOT EXISTS(SELECT 1 FROM team_groups g,json_each(g.resource_ids) j
         WHERE g.owner_id=team_resources.owner_id AND j.value=team_resources.id)`,
    input.version, input.ownerWrapped, envelopes,
    id, owner, ifMatch, input.vaultId, input.environment, input.version, envelopes, owner,
  ))
}

// The only read grants are envelopes chosen by the deployment owner. Build a
// small policy projection from the server's live membership and matching grant.
function canRead(row, resource) {
  const orgId = row.owner_id
  const member = {
    orgId, id: row.member_id, active: true, kind: row.kind, sponsorId: row.sponsor_id, expiresAt: row.expires_at,
  }
  const members = [member]
  if (member.sponsorId) {
    members.push({
      orgId, id: member.sponsorId, active: true, kind: 'employee', sponsorId: null, expiresAt: row.sponsor_expiry,
    })
  }
  const request = { orgId, memberId: member.id, resourceId: resource.id, action: 'read' }
  const rule = {
    orgId, id: 'envelope', subjectType: 'member', subjectId: member.id,
    vaultId: resource.vaultId, environment: resource.environment, resourceId: resource.id,
    action: 'read', effect: 'allow', expiresAt: null,
  }
  return decideTeamAccess({
    orgId, members, groups: [], resources: [{ ...resource, orgId }], rules: [rule],
    events: [], historyComplete: false,
  }, request, Date.now()).allowed
}

// Require both an encrypted envelope and a live source of permission. A
// missing grant-source table row must not resurrect inherited permissions.
const linkedGroups = `SELECT 1 FROM team_groups g,json_each(g.resource_ids) link
  WHERE g.owner_id=r.owner_id AND link.value=r.id`
const granted = `EXISTS(SELECT 1 FROM json_each(r.envelopes) e WHERE json_extract(e.value,'$.memberId')=m.id)
  AND CASE WHEN EXISTS(${linkedGroups}) THEN
    EXISTS(SELECT 1 FROM team_resource_direct d WHERE d.resource_id=r.id AND (
      EXISTS(SELECT 1 FROM json_each(d.member_ids) direct WHERE direct.value=m.id)
      OR EXISTS(${linkedGroups} AND EXISTS(SELECT 1 FROM json_each(g.member_ids) gm WHERE gm.value=m.id))))
  ELSE NOT EXISTS(SELECT 1 FROM team_resource_direct d WHERE d.resource_id=r.id) END`

export async function memberTeam(db, token, method, path, expectedVersion) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw 401
  const list = method === 'GET' && path === '/v1/member'
  const target = path.match(/^\/v1\/member\/resources\/([^/]+)$/)?.[1]
  if (!list && (method !== 'POST' || !uuid(target))) throw 404
  const hash = await digest(token)
  const { results } = await db(
    `SELECT m.id AS member_id,m.owner_id,m.kind,m.sponsor_id,m.expires_at,s.expires_at AS sponsor_expiry,
            r.id,r.version,r.vault_id,r.environment
     FROM team_active_members m
     LEFT JOIN team_active_members s ON s.id=m.sponsor_id AND s.owner_id=m.owner_id
     LEFT JOIN team_resources r ON r.owner_id=m.owner_id AND (? IS NULL OR r.id=?) AND ${granted}
     WHERE m.token_hash=? ORDER BY r.id`,
    target ?? null, target ?? null, hash,
  ).all()
  if (!results.length) throw 401
  const { owner_id: orgId, member_id: memberId } = results[0]
  const resources = []
  for (const row of results) {
    if (!row.id) continue
    const resource = { id: row.id, version: row.version, vaultId: row.vault_id, environment: row.environment }
    if (canRead(row, resource)) resources.push(resource)
  }
  if (list) return { orgId, memberId, resources }
  if (!resources.length) throw 404
  const resource = resources[0]
  if (!expectedVersion) throw 428
  if (resource.version !== expectedVersion) throw 409
  // The read and audit share one SQL statement. Do not fetch any ciphertext
  // before rechecking the live token, sponsor, envelope and exact version.
  const receipt = await db(
    `INSERT INTO team_events(owner_id,member_id,resource_id,version,at)
     SELECT m.owner_id,m.id,r.id,r.version,${nowMs}
     FROM team_active_members m JOIN team_resources r ON r.owner_id=m.owner_id
     WHERE m.token_hash=? AND m.owner_id=? AND m.id=? AND r.id=? AND r.version=? AND ${granted}
     RETURNING (SELECT json_extract(e.value,'$.ciphertext')
       FROM team_resources r,json_each(r.envelopes) e
       WHERE r.id=? AND r.owner_id=? AND r.version=? AND json_extract(e.value,'$.memberId')=?) AS ciphertext`,
    hash, orgId, memberId, resource.id, resource.version,
    resource.id, orgId, resource.version, memberId,
  ).first()
  if (!receipt?.ciphertext) throw 404
  return { ...resource, ciphertext: receipt.ciphertext }
}


// Each feed has an independent cursor. The boundary and the page are read
// under the same session guard, even when the requested page contains no rows.
export function teamEvents(db, u, params) {
  return historyPage(db, u, params, false)
}

export function teamChanges(db, u, params) {
  return historyPage(db, u, params, true)
}

async function historyPage(db, u, params, changes) {
  if (!u?.id) throw 401
  const seen = new Set()
  for (const [key, value] of params) {
    if (!['after', 'through', 'from', 'until'].includes(key) || seen.has(key) ||
        !/^(0|[1-9][0-9]*)$/.test(value) || !Number.isSafeInteger(Number(value))) throw 400
    seen.add(key)
  }
  const after = Number(params.get('after') ?? 0)
  const start = Number(params.get('from') ?? 0)
  const end = Number(params.get('until') ?? Number.MAX_SAFE_INTEGER)
  const bound = params.has('through') ? Number(params.get('through')) : null
  if (start >= end || (bound !== null && after > bound)) throw 400
  const table = changes ? 'team_changes' : 'team_events'
  const extra = changes ? ',c.kind,c.granted,c.removed' : ''
  const { results } = await db.read(
    `WITH boundary AS (
       SELECT id,COALESCE((SELECT max(seq) FROM ${table} WHERE owner_id=o.id),0) AS top
       FROM owner o WHERE id=?
     )
     SELECT b.top,c.seq,c.member_id AS memberId,c.resource_id AS resourceId,c.version,c.at${extra}
     FROM boundary b LEFT JOIN ${table} c ON c.owner_id=b.id AND c.seq>? AND c.seq<=COALESCE(?,b.top)
       AND c.at>=? AND c.at<?
     ORDER BY c.seq LIMIT 101`,
    u.id, after, bound, start, end,
  ).all()
  if (!results.length) throw 401
  const through = bound ?? results[0].top
  if (through > results[0].top || after > through) throw 400
  const data = results.slice(0, 100).filter((row) => row.seq != null).map((row) => {
    const { seq, memberId, resourceId, version, at } = row
    const event = { seq, memberId, resourceId, version, at }
    if (!changes) return event
    return { ...event, kind: row.kind, granted: JSON.parse(row.granted), removed: JSON.parse(row.removed) }
  })
  return { orgId: u.id, data, through, next: results.length > 100 ? data.at(-1).seq : null }
}

function ids(list) {
  if (!Array.isArray(list) || list.length > 32 || !list.every(uuid) || new Set(list).size !== list.length)
    throw 422
  return list
}

function sameIds(list, expected) {
  return list.length === expected.size && list.every((id) => expected.has(id))
}

async function changeGroup(db, owner, method, id, input, ifMatch) {
  if (method !== 'POST') {
    if (!ifMatch) throw 428
    if (!uuid(ifMatch)) throw 409
  }
  const deleting = method === 'DELETE'
  shape(input, deleting ? ['updates'] : ['id', 'version', 'wrapped', 'memberIds', 'resourceIds', 'updates'])
  if (!Array.isArray(input.updates) || input.updates.length > 64) throw 422
  if (!deleting) {
    if (!uuid(input.id) || (id && id !== input.id) || !uuid(input.version) || !wrapped(input.wrapped, 4096)) throw 422
    ids(input.memberIds)
    ids(input.resourceIds)
  }
  const state = await overview(db, owner)
  const groupId = id ?? input.id
  const previous = state.groups.find((g) => g.id === groupId)
  if (method === 'POST' ? previous : !previous || previous.version !== ifMatch) throw 409
  const next = deleting ? null : {
    id: groupId, version: input.version, wrapped: input.wrapped, memberIds: input.memberIds, resourceIds: input.resourceIds,
  }
  const pending = new Set([...(previous?.resourceIds ?? []), ...(next?.resourceIds ?? [])])
  for (const update of input.updates) {
    if (!pending.delete(update?.resource?.id)) throw 409
  }
  if (pending.size) throw 409
  if (JSON.stringify(input).length > 8388608) throw 413
  const groups = state.groups.filter((g) => g.id !== groupId)
  if (next) groups.push(next)
  return rewrite(db, state, groups, input.updates, { id: groupId, previous, next })
}

function groupStatement(db, owner, { id, previous, next }) {
  if (!next) return db.authorized(
    'DELETE FROM team_groups WHERE owner_id=? AND id=? AND version=?', owner, id, previous.version,
  )
  const args = [next.version, next.wrapped, JSON.stringify(next.memberIds), JSON.stringify(next.resourceIds)]
  if (!previous) return db.authorized(
    `INSERT INTO team_groups(id,version,wrapped,member_ids,resource_ids,owner_id)
     SELECT ?,?,?,?,?,id FROM owner WHERE id=?
     AND NOT EXISTS(SELECT 1 FROM team_group_versions WHERE group_id=? AND owner_id=?)`,
    id, ...args, owner, id, owner,
  )
  return db.authorized(
    `UPDATE team_groups SET version=?,wrapped=?,member_ids=?,resource_ids=?
     WHERE owner_id=? AND id=? AND version=?`,
    ...args, owner, id, previous.version,
  )
}

// These statements never store data. A conditional no-op must abort the batch
// just like a thrown SQL error, including when a session expires mid-operation.
function conflictIf(db, condition, ...args) {
  return db('INSERT INTO team_group_guard(conflict) SELECT 1 WHERE ' + condition, ...args)
}

function resourceBatch(db, owner, rows) {
  // Pair resources to fit even a disjoint swap of two 32-resource sets in
  // 32 statements. Bind each encrypted value once, never a combined large row.
  const values = rows.map(() => '(?,?,?,?,?,?,?)').join(',')
  return db.authorized(
    `WITH patch(rid,prior,fresh,vault,scope,wrapped,boxes) AS (VALUES ${values})
     UPDATE team_resources AS r SET version=p.fresh,owner_wrapped=p.wrapped,envelopes=p.boxes
     FROM patch p WHERE r.owner_id=? AND r.id=p.rid AND r.version=p.prior
       AND r.vault_id=p.vault AND r.environment=p.scope`,
    ...rows.flat(), owner,
  )
}

async function commitBatch(db, statements) {
  try {
    await db.batch(statements)
  } catch (error) {
    if (String(error).includes('team_group_conflict') || String(error?.cause).includes('team_group_conflict')) throw 409
    throw error
  }
  return { ok: true }
}

// Who may already hold a value from any version of this resource. Counts what
// the server released, never whether anyone decrypted it. A deleted resource
// stays reviewable through its registered versions.
async function exposure(db, owner, id) {
  const { results } = await db.read(
    `WITH seen(member,kind,at,open) AS (
       SELECT member_id,'link',at,0 FROM team_events WHERE owner_id=? AND resource_id=?
       UNION ALL SELECT g.member_id,'machine',r.started_at,r.result IS NULL
         FROM team_machines g JOIN team_machine_runs r ON r.machine_id=g.id
         WHERE g.owner_id=? AND g.resource_id=? AND r.started_at IS NOT NULL
       -- A claim without a start record may come from an older executor.
       UNION ALL SELECT t.member_id,'task',COALESCE(s.started_at,t.claimed_at),t.finished_at IS NULL
         FROM team_tasks t LEFT JOIN team_task_starts s ON s.task_id=t.id
         WHERE t.owner_id=? AND t.resource_id=? AND t.claimed_at IS NOT NULL AND t.state<>'canceled'
       UNION ALL SELECT j.value,'grant',c.at,0 FROM team_changes c,json_each(c.granted) j
         WHERE c.owner_id=? AND c.resource_id=?
     )
     SELECT o.id AS orgId,
       EXISTS(SELECT 1 FROM team_versions v WHERE v.owner_id=o.id AND v.resource_id=?) AS known,
       NOT EXISTS(SELECT 1 FROM team_changes c WHERE c.owner_id=o.id AND c.resource_id=? AND c.kind='baseline') AS complete,
       s.member AS memberId,
       COUNT(CASE WHEN s.kind='grant' THEN 1 END) AS grants,
       COUNT(CASE WHEN s.kind='link' THEN 1 END) AS deliveries,
       MAX(CASE WHEN s.kind='link' THEN s.at END) AS lastDeliveryAt,
       COUNT(CASE WHEN s.kind='machine' THEN 1 END) AS machineStarts,
       MAX(CASE WHEN s.kind='machine' THEN s.at END) AS lastMachineAt,
       COUNT(CASE WHEN s.kind='task' THEN 1 END) AS taskStarts,
       MAX(CASE WHEN s.kind='task' THEN s.at END) AS lastTaskAt,
       COALESCE(SUM(s.open),0) AS unfinished
     FROM owner o LEFT JOIN seen s WHERE o.id=? GROUP BY s.member ORDER BY s.member`,
    owner, id, owner, id, owner, id, owner, id, id, id, owner,
  ).all()
  if (!results.length) throw 401
  if (!results[0].known) throw 404
  return {
    orgId: owner, id, complete: results[0].complete === 1,
    rows: results.filter((row) => row.memberId).map(({ orgId, known, complete, ...row }) => row),
  }
}

// Emergency stop for one resource. Unlike a group edit, removing this resource
// from its groups leaves every other linked resource and its readers unchanged,
// so only the affected group records need a new version.
async function stopResource(db, owner, id, input, ifMatch) {
  if (!ifMatch) throw 428
  if (!uuid(ifMatch)) throw 409
  shape(input, ['resource', 'groups'])
  const { resource, groups } = input
  validateResource(resource)
  if (resource.id !== id || resource.envelopes.length || !Array.isArray(groups)) throw 422
  const versions = new Set([ifMatch, resource.version])
  if (versions.size !== 2) throw 409
  const patch = new Map()
  for (const g of groups) {
    shape(g, ['id', 'previousVersion', 'version', 'wrapped'])
    if (!uuid(g.id) || !uuid(g.previousVersion) || !uuid(g.version) || !wrapped(g.wrapped, 4096)) throw 422
    if (patch.has(g.id) || versions.has(g.version)) throw 409
    versions.add(g.version)
    patch.set(g.id, g)
  }
  const attached = `g.owner_id=? AND EXISTS(SELECT 1 FROM json_each(g.resource_ids) link WHERE link.value=?)`
  const list = JSON.stringify(groups)
  return commitBatch(db, [
    // Every currently linked group must be named at the version that was reviewed.
    conflictIf(db,
      `(SELECT version FROM team_resources WHERE owner_id=? AND id=? AND vault_id=? AND environment=?) IS NOT ?
       OR EXISTS(SELECT 1 FROM team_versions WHERE version=?)
       OR EXISTS(SELECT 1 FROM team_groups g WHERE ${attached} AND NOT EXISTS(
         SELECT 1 FROM json_each(?) j WHERE json_extract(j.value,'$.id')=g.id
           AND json_extract(j.value,'$.previousVersion')=g.version))
       OR (SELECT count(*) FROM team_groups g WHERE ${attached})<>json_array_length(?)
       OR EXISTS(SELECT 1 FROM json_each(?) j JOIN team_group_versions v ON v.version=json_extract(j.value,'$.version'))`,
      owner, id, resource.vaultId, resource.environment, ifMatch, resource.version,
      owner, id, list, owner, id, list, list),
    db.authorized(
      `UPDATE team_groups AS g SET version=json_extract(j.value,'$.version'),wrapped=json_extract(j.value,'$.wrapped'),
         resource_ids=(SELECT json_group_array(link.value) FROM json_each(g.resource_ids) link WHERE link.value<>?)
       FROM json_each(?) j WHERE g.id=json_extract(j.value,'$.id') AND g.owner_id=?`, id, list, owner),
    db.authorized(
      `UPDATE team_resources SET version=?,owner_wrapped=?,envelopes='[]' WHERE id=? AND owner_id=? AND version=?`,
      resource.version, resource.ownerWrapped, id, owner, ifMatch),
    db.authorized('DELETE FROM team_resource_direct WHERE resource_id=?', id),
    db.authorized(
      `UPDATE team_machines SET revoked_at=${nowMs},envelope=NULL
       WHERE owner_id=? AND resource_id=? AND revoked_at IS NULL`, owner, id),
    db.authorized(
      `UPDATE team_tasks SET state='canceled',finished_at=${nowMs}
       WHERE owner_id=? AND resource_id=? AND state IN ('ready','requested')`, owner, id),
    // An expired session turns the writes above into no-ops. Abort in that case.
    conflictIf(db,
      `NOT EXISTS(SELECT 1 FROM team_resources WHERE owner_id=? AND id=? AND version=? AND envelopes='[]')
       OR EXISTS(SELECT 1 FROM team_resource_direct WHERE resource_id=?)
       OR EXISTS(SELECT 1 FROM team_groups g WHERE ${attached})
       OR EXISTS(SELECT 1 FROM team_machines WHERE owner_id=? AND resource_id=? AND revoked_at IS NULL)
       OR EXISTS(SELECT 1 FROM team_tasks WHERE owner_id=? AND resource_id=? AND state IN ('ready','requested'))`,
      owner, id, resource.version, id, owner, id, owner, id, owner, id),
  ])
}

async function rewrite(db, state, groups, updates, change) {
  const owner = state.orgId
  const members = new Map(state.members.map((m) => [m.id, m]))
  const time = Date.now()
  const active = (m) => m?.active && (m.expiresAt == null || m.expiresAt > time)
  const live = (id) => {
    const m = members.get(id)
    return active(m) && (m.kind === 'employee' || active(members.get(m.sponsorId)))
  }
  const recipients = new Set(change?.next?.memberIds ?? [])
  if (![...recipients].every(live)) throw 409
  const versions = new Set()
  const checks = []
  const rows = []
  for (const update of updates) {
    shape(update, ['previousVersion', 'directIds', 'resource'])
    const { previousVersion, directIds, resource } = update
    const boxes = validateResource(resource)
    ids(directIds)
    const { id, version, vaultId, environment, ownerWrapped, envelopes } = resource
    const before = state.resources.find((r) => r.id === id)
    if (!before || before.version !== previousVersion || before.vaultId !== vaultId ||
        before.environment !== environment || versions.has(version) || previousVersion === version) throw 409
    versions.add(version)
    // A partially restored database must not promote inherited readers to
    // direct readers merely because their grant-source mapping is missing.
    if (state.groups.some((g) => g.resourceIds.includes(id)) !== (before.directIds !== undefined)) throw 409
    // A group operation cannot change live direct grants, including a direct
    // grant that also arrives through a group. A standalone PUT may edit them.
    if (!directIds.every(live)) throw 409
    if (change && !sameIds(directIds, new Set((before.directIds ?? before.memberIds).filter(live)))) throw 409
    const linked = groups.filter((g) => g.resourceIds.includes(id))
    const expected = new Set(directIds)
    for (const g of linked) for (const member of g.memberIds) if (live(member)) expected.add(member)
    if (!sameIds(envelopes.map((e) => e.memberId), expected)) throw 409
    for (const member of expected) recipients.add(member)
    checks.push({ id, previousVersion, version, directIds: linked.length ? directIds : null })
    rows.push([id, previousVersion, version, vaultId, environment, ownerWrapped, boxes])
  }
  // All changes to membership of a linked group necessarily advance each
  // affected resource's version. Pinning those versions also pins its other groups.
  const patch = JSON.stringify(checks)
  const statements = []
  if (change) {
    const { id, previous, next } = change
    statements.push(conflictIf(db,
      `(SELECT version FROM team_groups WHERE owner_id=? AND id=?) IS NOT ?
       OR EXISTS(SELECT 1 FROM team_group_versions WHERE version=?)`,
      owner, id, previous?.version ?? null, next?.version ?? null,
    ))
    statements.push(groupStatement(db, owner, change))
  }
  if (rows.length) {
    statements.push(conflictIf(db,
      `EXISTS(SELECT 1 FROM json_each(?) j LEFT JOIN team_resources r
        ON r.id=json_extract(j.value,'$.id') AND r.owner_id=?
        WHERE r.version IS NOT json_extract(j.value,'$.previousVersion')
        OR EXISTS(SELECT 1 FROM team_versions v WHERE v.version=json_extract(j.value,'$.version')))`,
      patch, owner,
    ))
    for (let i = 0; i < rows.length; i += 2) statements.push(resourceBatch(db, owner, rows.slice(i, i + 2)))
    statements.push(db.authorized(
      `DELETE FROM team_resource_direct WHERE resource_id IN (
        SELECT r.id FROM team_resources r JOIN json_each(?) j ON r.id=json_extract(j.value,'$.id')
        WHERE r.owner_id=? AND json_extract(j.value,'$.directIds') IS NULL)`, patch, owner,
    ))
    statements.push(db.authorized(
      `INSERT OR REPLACE INTO team_resource_direct(resource_id,member_ids)
       SELECT r.id,json_extract(j.value,'$.directIds') FROM team_resources r
       JOIN json_each(?) j ON r.id=json_extract(j.value,'$.id')
       WHERE r.owner_id=? AND json_extract(j.value,'$.directIds') IS NOT NULL`, patch, owner,
    ))
    statements.push(conflictIf(db,
      `EXISTS(SELECT 1 FROM json_each(?) j LEFT JOIN team_resources r
        ON r.id=json_extract(j.value,'$.id') AND r.owner_id=?
        LEFT JOIN team_resource_direct d ON d.resource_id=r.id
        WHERE r.version IS NOT json_extract(j.value,'$.version')
          OR d.member_ids IS NOT json_extract(j.value,'$.directIds')
          OR NOT EXISTS(SELECT 1 FROM team_versions v WHERE v.owner_id=r.owner_id
            AND v.resource_id=r.id AND v.version=r.version)
          OR NOT EXISTS(SELECT 1 FROM team_changes c WHERE c.owner_id=r.owner_id
            AND c.resource_id=r.id AND c.version=r.version AND c.kind='update'))`,
      patch, owner,
    ))
  }
  if (change) {
    const { id, next } = change
    statements.push(conflictIf(db,
      `(SELECT version FROM team_groups WHERE owner_id=? AND id=?) IS NOT ?
       OR (? IS NOT NULL AND NOT EXISTS(SELECT 1 FROM team_group_versions
         WHERE owner_id=? AND group_id=? AND version=?))`,
      owner, id, next?.version ?? null, next?.version ?? null, owner, id, next?.version ?? null,
    ))
  }
  statements.push(conflictIf(db,
    `EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(
      SELECT 1 FROM team_active_members m WHERE m.owner_id=? AND m.id=j.value))`,
    JSON.stringify([...recipients]), owner,
  ))
  return commitBatch(db, statements)
}
