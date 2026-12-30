import assert from 'node:assert/strict'
import test from 'node:test'
import { teamAuditRoute } from '../worker/team-audit.js'

const env = { KEYTOMO_TEAM_PREVIEW: 'demo' }
const url = 'https://demo.invalid/v1/team/preview'
const request = () => new Request(url)
function session(row = { verified: 1 }) {
  const reads = []
  return {
    reads,
    read(sql, ...args) {
      reads.push([sql, ...args])
      return { first: async () => row }
    },
  }
}
const status = (code) => (error) => error === code

test('preview is opt-in and accepts only the fixed synthetic profile', async () => {
  const db = session()
  for (const value of [undefined, false, true, 'true', 'DEMO', '{}', { orgId: 'demo' }]) {
    await assert.rejects(teamAuditRoute(db, request(), { KEYTOMO_TEAM_PREVIEW: value }), status(404))
  }
  await assert.rejects(teamAuditRoute(db, new Request(url + '/extra'), env), status(404))
  assert.deepEqual(db.reads, [])
})

test('a session-bound read is required, including when the session has expired', async () => {
  for (const db of [null, {}, session(null), session({ verified: 0 }), session({ verified: '1' })]) {
    await assert.rejects(teamAuditRoute(db, request(), env), status(401))
  }
  const unavailable = { read: () => ({ first: async () => { throw new Error('db unavailable') } }) }
  await assert.rejects(teamAuditRoute(unavailable, request(), env), /db unavailable/)
})

test('no selectors, uploaded snapshots, keys or writes are accepted', async () => {
  const db = session()
  for (const method of ['HEAD', 'POST', 'PATCH', 'PUT', 'DELETE']) {
    const body = method === 'HEAD' ? undefined : JSON.stringify({ snapshot: {}, key: 'synthetic' })
    await assert.rejects(teamAuditRoute(db, new Request(url, { method, body }), env), status(405))
  }
  for (const query of ['?orgId=other', '?snapshot=', '?key=synthetic', '?memberId=guest', '?now=0']) {
    await assert.rejects(teamAuditRoute(db, new Request(url + query), env), status(400))
  }
  await assert.rejects(teamAuditRoute(db, new Request(url, { headers: { 'content-length': '1' } }), env), status(400))
  await assert.rejects(teamAuditRoute(db, { url, method: 'GET', body: {} }, env), status(400))
  assert.deepEqual(db.reads, [])
})

test('owner receives a fixed read-only view, with task changes independent of effective access', async () => {
  const db = session({ verified: 1, id: 'unrelated-owner', wrapped: 'unrelated-data' })
  const result = await teamAuditRoute(db, request(), env)
  assert.deepEqual(db.reads, [['SELECT 1 AS verified']])
  assert.equal(result.preview, true)
  assert.equal(result.synthetic, true)
  assert.equal(result.orgId, 'demo')
  assert.deepEqual(result.resources.map((r) => r.environment), ['production', 'staging'])
  assert.doesNotMatch(JSON.stringify(result), /unrelated|snapshot|wrapped/)
  const [alex, guest] = result.members
  assert.equal(alex.id, 'alex')
  assert.equal(guest.sponsorId, alex.id)
  for (const m of result.members) {
    assert.equal(m.access.length, 8)
    assert.ok(!m.access.some((a) => a.reason === 'invalid-input'))
    assert.ok(!m.access.some((a) => a.action === 'grant' && a.allowed))
    assert.ok(m.departure.tasks.some((t) => t.type === 'investigate-history'))
  }
  assert.deepEqual(alex.access.find((a) => a.resourceId === 'beta' && a.action === 'read'), {
    resourceId: 'beta', action: 'read', allowed: false, reason: 'explicit-deny',
  })
  assert.deepEqual(alex.departure.added, [{ type: 'rotate', resourceId: 'beta', version: 'v1' }])
  assert.ok(alex.departure.tasks.some((t) => t.type === 'review-guest'))
  assert.deepEqual(guest.access.filter((a) => a.allowed).map((a) => [a.resourceId, a.action]),
    [['alpha', 'use'], ['beta', 'read']])
  assert.ok(!guest.departure.tasks.some((t) => t.type === 'rotate'))
  assert.deepEqual(guest.departure.added, [])
  assert.ok(guest.expiresAt > result.asOf)
  alex.id = 'modified'
  const again = await teamAuditRoute(db, request(), env)
  assert.equal(again.members[0].id, 'alex')
  assert.equal(db.reads.length, 2)
})
