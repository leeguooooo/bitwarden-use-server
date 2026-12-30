import test from 'node:test'
import assert from 'node:assert/strict'
import { decideTeamAccess, reviewTeamDeparture } from '../worker/team-policy.js'

const orgId = 'demo'
const now = 1000
const person = { orgId, memberId: 'alex' }
const request = { ...person, resourceId: 'alpha', action: 'read' }
const scope = { vaultId: 'ops', environment: 'production' }
const employee = { orgId, id: 'alex', active: true, kind: 'employee', expiresAt: null, sponsorId: null }
const rule = {
  orgId, id: 'group-rule', ...scope, resourceId: null,
  subjectType: 'group', subjectId: 'on-call', action: 'read', effect: 'allow', expiresAt: null,
}
const direct = { ...rule, id: 'direct', subjectType: 'member', subjectId: 'alex', resourceId: 'alpha' }
const event = { ...person, id: 'receipt', resourceId: 'alpha', version: 'v2', kind: 'retrieved', at: 900 }
function fixture() {
  return structuredClone({
    orgId,
    members: [employee, { orgId, id: 'guest', kind: 'guest', active: true, expiresAt: 1100, sponsorId: 'alex' }],
    groups: [{ orgId, id: 'on-call', memberIds: ['alex', 'guest'] }],
    resources: [
      { orgId, id: 'alpha', ...scope, version: 'v2' },
      { orgId, id: 'beta', ...scope, version: 'v1' },
      { orgId, id: 'stage', ...scope, environment: 'staging', version: 'v1' },
      { orgId, id: 'other', ...scope, vaultId: 'finance', version: 'v1' },
    ],
    rules: [rule],
    events: [],
    historyComplete: true,
  })
}
const can = (data, patch = {}, time = now) => decideTeamAccess(data, { ...request, ...patch }, time).allowed
const review = (data, previous = null) => reviewTeamDeparture(data, person, now, previous)

test('independent rights and exact scope, no implicit group rights', () => {
  const data = fixture()
  assert.ok(can(data))
  assert.ok(can(data, { resourceId: 'beta' }))
  for (const resourceId of ['stage', 'other']) assert.ok(!can(data, { resourceId }))
  const rights = ['read', 'use', 'rotate', 'grant']
  for (const action of rights) {
    data.rules = [{ ...direct, action }]
    for (const requested of rights) assert.equal(can(data, { action: requested }), action === requested)
    assert.ok(!can(data, { resourceId: 'beta', action }))
    assert.ok(!can(data, { memberId: 'guest', action }))
  }
  data.rules = []
  assert.ok(!can(data))
})

test('explicit deny beats direct and group allows in either order, expiry is exclusive', () => {
  const data = fixture()
  for (const [allow, deny] of [[direct, rule], [rule, direct]]) {
    data.rules = [allow, { ...deny, effect: 'deny', expiresAt: now + 1 }]
    assert.equal(decideTeamAccess(data, request, now).reason, 'explicit-deny')
    data.rules.reverse()
    assert.ok(!can(data))
    assert.ok(can(data, {}, now + 1))
  }
  data.rules = [{ ...direct, expiresAt: now }]
  assert.ok(!can(data))
})

test('a guest needs both an active sponsor and an unexpired membership', () => {
  const data = fixture()
  const guest = { memberId: 'guest' }
  assert.ok(can(data, guest))
  assert.ok(!can(data, guest, 1100))
  data.members[0].expiresAt = now
  assert.ok(!can(data, guest))
  assert.ok(!can(data))
  data.members[0].expiresAt = null
  data.members[0].active = false
  assert.ok(!can(data, guest))
  assert.ok(!can(data))
})

test('reject inconsistent organization, forged scope, malformed and incomplete input', () => {
  const data = fixture()
  for (const patch of [{ orgId: 'elsewhere' }, { action: 'admin' }, { role: 'owner' },
    { resourceId: 'unknown' }, { memberId: 'unknown' }, { memberId: '*' }, { memberId: ['alex'] }]) {
    assert.ok(!can(data, patch))
  }
  for (const time of [null, NaN, Infinity, '1000', -1, 0.5]) assert.ok(!can(data, {}, time))
  for (const corrupt of [
    (x) => { x.rules[0].effect = 'maybe' },
    (x) => { x.groups[0].orgId = 'other' },
    (x) => { x.members[0].orgId = 'other' },
    (x) => { x.resources[0].orgId = 'other' },
    (x) => { x.rules[0].orgId = 'other' },
    (x) => { x.rules[0].action = '*' },
    (x) => { x.members[1].expiresAt = null },
    (x) => { x.rules[0].resourceId = 'stage' },
    (x) => { x.rules[0].expiresAt = 'never' },
    (x) => { x.members[1].sponsorId = 'guest' },
    (x) => { x.members[1].sponsorId = 'unknown' },
    (x) => { x.members.push(employee) },
    (x) => { x.groups[0].memberIds.push('unknown') },
    (x) => { x.rules[0].secret = 'not-accepted' },
    (x) => { x.events.push({ ...event, orgId: 'other' }) },
    (x) => { x.events.push({ ...event, at: now + 1 }) },
    (x) => { delete x.historyComplete },
  ]) {
    const bad = fixture()
    corrupt(bad)
    assert.deepEqual(decideTeamAccess(bad, request, now), { allowed: false, reason: 'invalid-input' })
    assert.throws(() => review(bad), /invalid-team-policy/)
  }
})

test('separate evidence from effective rights and recheck after revocation', () => {
  const data = fixture()
  data.rules.push(direct, { ...direct, id: 'keep-deny', effect: 'deny' })
  data.events.push(event, { ...event, id: 'usage', resourceId: 'stage', kind: 'used', version: 'v1' },
    { ...event, id: 'old', version: 'v1' }, { ...event, id: 'foreign', memberId: 'guest' })
  data.historyComplete = false
  const initial = review(data)
  assert.deepEqual(initial.evidence.map((e) => e.eventId), ['receipt', 'usage', 'old'])
  assert.deepEqual(initial.permissions, [{ resourceId: 'beta', actions: ['read'] }])
  assert.deepEqual(initial.tasks, [
    { type: 'disable-member', memberId: 'alex' },
    { type: 'remove-membership', groupId: 'on-call' },
    { type: 'review-guest', memberId: 'guest' },
    { type: 'revoke-rule', ruleId: 'direct' },
    { type: 'rotate', resourceId: 'alpha', version: 'v2' },
    { type: 'check-disclosure', resourceId: 'beta', version: 'v1' },
    { type: 'investigate-history' },
  ])
  const after = structuredClone(data)
  after.members[0].active = false
  after.groups[0].memberIds = ['guest']
  after.rules = [rule]
  after.events.push({ ...event, id: 'late', resourceId: 'stage', kind: 'created', version: 'v1' })
  const next = review(after, data)
  assert.deepEqual(next.permissions, [])
  assert.deepEqual(next.added, [{ type: 'rotate', resourceId: 'stage', version: 'v1' }])
  assert.deepEqual(next.tasks.filter((t) => t.type === 'rotate').map((t) => t.resourceId), ['alpha', 'stage'])
  after.resources[0].version = 'v3'
  assert.deepEqual(review(after).tasks.filter((t) => t.type === 'rotate').map((t) => t.resourceId), ['stage'])
})

test('a later snapshot cannot silently remove or rewrite evidence', () => {
  const before = fixture()
  before.events.push(event)
  assert.throws(() => review(fixture(), before), /invalid-team-policy/)
  const after = structuredClone(before)
  after.events[0].kind = 'used'
  assert.throws(() => review(after, before), /invalid-team-policy/)
  assert.throws(() => review(before, { ...before, orgId: 'other' }), /invalid-team-policy/)
})

test('revocation does not resolve possible disclosure and later evidence escalates it', () => {
  const before = fixture()
  const after = fixture()
  after.members[0].active = false
  after.groups[0].memberIds = ['guest']
  after.resources[1].version = 'v2'
  const result = review(after, before)
  assert.deepEqual(result.permissions, [])
  assert.deepEqual(result.tasks.filter((t) => t.type === 'check-disclosure'), [
    { type: 'check-disclosure', resourceId: 'alpha', version: 'v2' },
  ])
  after.events.push(event)
  const confirmed = review(after, before)
  assert.deepEqual(confirmed.added, [{ type: 'rotate', resourceId: 'alpha', version: 'v2' }])
  assert.ok(!confirmed.tasks.some((t) => t.type === 'check-disclosure'))
})

test('plain records and dense lists only, never invoke array element getters', () => {
  const data = fixture()
  let called = false
  Object.defineProperty(data.rules, '0', { enumerable: true, get() { called = true; return rule } })
  assert.ok(!can(data))
  assert.throws(() => review(data), /invalid-team-policy/)
  assert.equal(called, false)
  data.rules = [rule]
  data.rules[Symbol.iterator] = function* () { yield rule }
  assert.ok(!can(data))
  data.rules = Array(1)
  assert.ok(!can(data))
})
