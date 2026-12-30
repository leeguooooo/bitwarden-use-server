import { decideTeamAccess, reviewTeamDeparture } from './team-policy.js'

// Fixed training data only. The sample clock never governs the owner's session.
const asOf = Date.UTC(2026, 0, 2)
const orgId = 'demo'
const actions = ['read', 'use', 'rotate', 'grant']

function example() {
  const production = { orgId, vaultId: 'ops', environment: 'production' }
  const staging = { orgId, vaultId: 'ops', environment: 'staging' }
  const group = { subjectType: 'group', subjectId: 'on-call', effect: 'allow', expiresAt: null }
  const direct = { subjectType: 'member', subjectId: 'alex', effect: 'allow', expiresAt: null }
  const current = {
    orgId,
    members: [
      { orgId, id: 'alex', kind: 'employee', active: true, expiresAt: null, sponsorId: null },
      { orgId, id: 'guest', kind: 'guest', active: true, expiresAt: Date.UTC(2026, 0, 3), sponsorId: 'alex' },
    ],
    groups: [{ orgId, id: 'on-call', memberIds: ['alex', 'guest'] }],
    resources: [
      { ...production, id: 'alpha', version: 'v2' },
      { ...staging, id: 'beta', version: 'v1' },
    ],
    rules: [
      { ...production, ...group, id: 'use-prod', resourceId: null, action: 'use' },
      { ...production, ...direct, id: 'read-alpha', resourceId: 'alpha', action: 'read' },
      { ...production, ...direct, id: 'rotate-alpha', resourceId: 'alpha', action: 'rotate' },
      { ...staging, ...group, id: 'read-stage', resourceId: null, action: 'read' },
      { ...staging, ...direct, id: 'deny-beta', resourceId: 'beta', action: 'read', effect: 'deny' },
    ],
    events: [
      { orgId, id: 'e1', memberId: 'guest', resourceId: 'alpha', version: 'v2', kind: 'used', at: asOf - 3000 },
      { orgId, id: 'e2', memberId: 'alex', resourceId: 'alpha', version: 'v2', kind: 'retrieved', at: asOf - 2000 },
      { orgId, id: 'e3', memberId: 'alex', resourceId: 'beta', version: 'v1', kind: 'created', at: asOf - 1000 },
    ],
    historyComplete: false,
  }
  return { current, previous: { ...current, events: current.events.slice(0, 2) } }
}

// Call only after the worker has authenticated the owner and created session-bound db.read.
export async function teamAuditRoute(db, req, env) {
  const url = new URL(req.url)
  if (url.pathname !== '/v1/team/preview' || env?.KEYTOMO_TEAM_PREVIEW !== 'demo') throw 404
  if (req.method !== 'GET') throw 405
  if (url.search || req.body !== null || ![null, '0'].includes(req.headers.get('content-length'))) throw 400
  if (typeof db?.read !== 'function') throw 401
  const owner = await db.read('SELECT 1 AS verified').first()
  if (owner?.verified !== 1) throw 401

  const { current, previous } = example()
  const resources = current.resources.map(({ id, vaultId, environment, version }) => ({
    id, vaultId, environment, version,
  }))
  const members = current.members.map(({ id, kind, active, expiresAt, sponsorId }) => {
    const subject = { orgId, memberId: id }
    const access = resources.flatMap(({ id: resourceId }) =>
      actions.map((action) => ({
        resourceId,
        action,
        ...decideTeamAccess(current, { ...subject, resourceId, action }, asOf),
      })),
    )
    const departure = reviewTeamDeparture(current, subject, asOf, previous)
    return { id, kind, active, expiresAt, sponsorId, access, departure }
  })
  return { preview: true, synthetic: true, asOf, orgId, resources, members }
}
