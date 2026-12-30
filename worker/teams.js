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
     UNION ALL SELECT 'resource',json_object('id',r.id,'vaultId',r.vault_id,'environment',r.environment,
      'version',r.version,'memberIds',json(${membersFor})) FROM team_resources r WHERE r.owner_id=?
     UNION ALL SELECT 'event',json_object('memberId',member_id,'resourceId',resource_id,
      'version',version,'at',at) FROM (SELECT * FROM team_events WHERE owner_id=? ORDER BY seq DESC LIMIT 100)`,
    owner, owner, owner, owner,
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
    resources: rows('resource'),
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
  const match = path.match(/^\/v1\/team\/resources\/([^/]+)$/)
  if (!match || !uuid(match[1])) throw 404
  const id = match[1]
  if (method === 'GET') {
    const row = await db.read(
      `SELECT r.id,r.vault_id,r.environment,r.version,${membersFor} AS member_ids,r.owner_wrapped
       FROM team_resources r WHERE r.id=? AND r.owner_id=?`, id, owner,
    ).first()
    if (!row) throw 404
    return { ...asResource(row), ownerWrapped: row.owner_wrapped }
  }
  if (method !== 'PUT' && method !== 'DELETE') throw 405
  if (!ifMatch) throw 428
  if (!uuid(ifMatch)) throw 409
  if (method === 'DELETE') {
    return write(db.authorized(
      'DELETE FROM team_resources WHERE id=? AND owner_id=? AND version=?', id, owner, ifMatch,
    ))
  }
  const envelopes = validateResource(input)
  if (input.id !== id) throw 422
  return write(db.authorized(
    `UPDATE team_resources SET version=?,owner_wrapped=?,envelopes=?
     WHERE id=? AND owner_id=? AND version=? AND vault_id=? AND environment=? AND ${allowed}`,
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

const granted = `EXISTS(SELECT 1 FROM json_each(r.envelopes) e WHERE json_extract(e.value,'$.memberId')=m.id)`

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
