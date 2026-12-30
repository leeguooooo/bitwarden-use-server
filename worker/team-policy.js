// Pure decisions over a complete, server-owned snapshot. Never trust caller-supplied roles or time.
const actions = ['read', 'use', 'rotate', 'grant']
const valid = (condition) => {
  if (!condition) throw new TypeError('invalid-team-policy')
}
function dataField(value, name) {
  const descriptor = Object.getOwnPropertyDescriptor(value, name)
  valid(descriptor?.enumerable && Object.hasOwn(descriptor, 'value'))
}
function fields(value, names) {
  valid(value && Object.getPrototypeOf(value) === Object.prototype)
  valid(Reflect.ownKeys(value).length === names.length)
  for (const name of names) dataField(value, name)
}
function id(value) {
  valid(typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(value))
  return value
}
function time(value) {
  valid(Number.isSafeInteger(value) && value >= 0)
}
function array(items) {
  valid(Array.isArray(items) && Object.getPrototypeOf(items) === Array.prototype)
  valid(Reflect.ownKeys(items).length === items.length + 1)
  for (let i = 0; i < items.length; i++) dataField(items, i)
}
function snapshot(data, request, now, review) {
  time(now)
  fields(request, review ? ['orgId', 'memberId'] : ['orgId', 'memberId', 'resourceId', 'action'])
  fields(data, ['orgId', 'members', 'groups', 'resources', 'rules', 'events', 'historyComplete'])
  valid(id(data.orgId) === id(request.orgId) && typeof data.historyComplete === 'boolean')
  const index = (rows, keys, check) => {
    array(rows)
    const map = new Map()
    for (const row of rows) {
      fields(row, ['orgId', 'id', ...keys])
      valid(row.orgId === data.orgId && !map.has(id(row.id)))
      check(row)
      map.set(row.id, row)
    }
    return map
  }
  const members = index(data.members, ['kind', 'active', 'expiresAt', 'sponsorId'], (m) => {
    valid(typeof m.active === 'boolean')
    if (m.expiresAt !== null) time(m.expiresAt)
    if (m.kind === 'guest') valid(m.expiresAt !== null && id(m.sponsorId) !== m.id)
    else valid(m.kind === 'employee' && m.sponsorId === null)
  })
  for (const m of members.values()) {
    if (m.kind === 'guest') valid(members.get(m.sponsorId)?.kind === 'employee')
  }
  const member = members.get(id(request.memberId))
  valid(member)
  const groups = index(data.groups, ['memberIds'], (g) => {
    array(g.memberIds)
    valid(new Set(g.memberIds).size === g.memberIds.length)
    for (const key of g.memberIds) valid(members.has(id(key)))
  })
  const resources = index(data.resources, ['vaultId', 'environment', 'version'], (r) => {
    id(r.vaultId)
    id(r.environment)
    id(r.version)
  })
  const rules = index(data.rules,
    ['subjectType', 'subjectId', 'vaultId', 'environment', 'resourceId', 'action', 'effect', 'expiresAt'],
    (r) => {
      valid(r.subjectType === 'member' || r.subjectType === 'group')
      valid((r.subjectType === 'group' ? groups : members).has(id(r.subjectId)))
      id(r.vaultId)
      id(r.environment)
      if (r.resourceId !== null) {
        const resource = resources.get(id(r.resourceId))
        valid(resource && resource.vaultId === r.vaultId && resource.environment === r.environment)
      }
      valid(actions.includes(r.action) && ['allow', 'deny'].includes(r.effect))
      if (r.expiresAt !== null) time(r.expiresAt)
    })
  const events = index(data.events, ['memberId', 'resourceId', 'version', 'kind', 'at'], (e) => {
    valid(members.has(id(e.memberId)) && resources.has(id(e.resourceId)))
    id(e.version)
    time(e.at)
    valid(e.at <= now && ['created', 'retrieved', 'used'].includes(e.kind))
  })
  const joined = new Set()
  for (const g of groups.values()) if (g.memberIds.includes(member.id)) joined.add(g.id)
  const applicable = [...rules.values()].filter((r) =>
    r.subjectType === 'group' ? joined.has(r.subjectId) : r.subjectId === member.id)
  return { member, members, joined, resources, applicable, events, historyComplete: data.historyComplete }
}

const current = (item, now) => item.expiresAt === null || now < item.expiresAt
const active = (member, now) => member.active && current(member, now)
function decide(context, resource, action, now) {
  const { member, members, applicable } = context
  if (!active(member, now)) return 'inactive'
  if (member.kind === 'guest' && !active(members.get(member.sponsorId), now)) return 'sponsor-inactive'
  let allowed = false
  for (const r of applicable) {
    if (r.action !== action || r.vaultId !== resource.vaultId || r.environment !== resource.environment ||
        (r.resourceId !== null && r.resourceId !== resource.id) || !current(r, now)) continue
    if (r.effect === 'deny') return 'explicit-deny'
    allowed = true
  }
  return allowed ? 'allowed' : 'not-granted'
}

export function decideTeamAccess(data, request, now) {
  try {
    const context = snapshot(data, request, now, false)
    const resource = context.resources.get(id(request.resourceId))
    valid(resource && actions.includes(request.action))
    const reason = decide(context, resource, request.action, now)
    return { allowed: reason === 'allowed', reason }
  } catch {
    return { allowed: false, reason: 'invalid-input' }
  }
}

function checklist(context, now) {
  const { member, members, joined, resources, applicable, events, historyComplete } = context
  const tasks = []
  const evidence = []
  const permissions = []
  if (member.active) tasks.push({ type: 'disable-member', memberId: member.id })
  for (const groupId of joined) tasks.push({ type: 'remove-membership', groupId })
  for (const m of members.values()) {
    if (m.sponsorId === member.id && m.active) tasks.push({ type: 'review-guest', memberId: m.id })
  }
  for (const r of applicable) {
    if (r.subjectType === 'member' && r.effect === 'allow') tasks.push({ type: 'revoke-rule', ruleId: r.id })
  }
  const exposed = new Set()
  for (const e of events.values()) {
    if (e.memberId !== member.id) continue
    evidence.push({ eventId: e.id, resourceId: e.resourceId, version: e.version, kind: e.kind, at: e.at })
    if (e.kind !== 'used' && e.version === resources.get(e.resourceId).version) exposed.add(e.resourceId)
  }
  for (const r of resources.values()) {
    const effective = actions.filter((action) => decide(context, r, action, now) === 'allowed')
    if (effective.length) permissions.push({ resourceId: r.id, actions: effective })
    if (exposed.has(r.id)) tasks.push({ type: 'rotate', resourceId: r.id, version: r.version })
    else if (effective.includes('read')) tasks.push({ type: 'check-disclosure', resourceId: r.id, version: r.version })
  }
  if (!historyComplete) tasks.push({ type: 'investigate-history' })
  return { tasks, evidence, permissions }
}

// An invalid or inconsistent audit must not look like a successfully cleared checklist.
export function reviewTeamDeparture(data, request, now, previous = null) {
  const context = snapshot(data, request, now, true)
  const result = checklist(context, now)
  if (previous === null) return { ...result, added: null }
  const before = snapshot(previous, request, now, true)
  for (const e of before.events.values()) {
    const after = context.events.get(e.id)
    valid(after && Object.keys(e).every((key) => after[key] === e[key]))
  }
  const baseline = checklist(before, now)
  // Removing a grant does not resolve a previous possible disclosure.
  const covered = new Set(result.tasks.filter((t) => t.type === 'rotate' || t.type === 'check-disclosure')
    .map((t) => t.resourceId))
  for (const task of baseline.tasks) {
    if (task.type === 'check-disclosure' && !covered.has(task.resourceId) &&
        context.resources.get(task.resourceId)?.version === task.version) result.tasks.push(task)
  }
  const existing = new Set(baseline.tasks.map((task) => JSON.stringify(task)))
  return { ...result, added: result.tasks.filter((task) => !existing.has(JSON.stringify(task))) }
}
