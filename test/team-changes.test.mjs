import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fixture } from './local.mjs'
import { digest } from '../worker/auth.js'
import { ownerTeam, memberTeam, teamChanges, teamEvents } from '../worker/teams.js'
import { seal } from '../ui/crypto.js'

const schema = readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8')
const status = (n) => (error) => error === n
const members = '/v1/team/members'
const resources = '/v1/team/resources'

async function setup(t) {
  const { env, db } = fixture()
  t.after(() => db.close())
  const user = { id: randomUUID(), stamp: randomUUID() }
  const access = await digest(randomUUID())
  db.prepare('INSERT INTO owner VALUES(1,?,?,?,?,?,?,?,?,NULL)').run(
    user.id, 'owner@example.invalid', 'x', 'x', 'x', 'x', user.stamp, new Date().toISOString(),
  )
  db.prepare("INSERT INTO sessions VALUES (?,?,unixepoch('now')+300)").run(access, randomUUID())
  const sql = (text, ...args) => env.DB.prepare(text).bind(...args)
  sql.authorized = (text, ...args) => sql(text +
    " AND EXISTS(SELECT 1 FROM owner o JOIN sessions s ON s.access=? WHERE o.id=? AND o.stamp=? AND s.expires>unixepoch('now'))",
    ...args, access, user.id, user.stamp)
  sql.read = (text, ...args) => sql.authorized('SELECT * FROM (' + text + ') WHERE 1', ...args)
  const owner = (...args) => ownerTeam(sql, user, ...args)
  const overview = () => owner('GET', '/v1/team')
  const changes = (query = '') => teamChanges(sql, user, new URLSearchParams(query))
  const events = (query = '') => teamEvents(sql, user, new URLSearchParams(query))
  const wrapped = await seal(randomBytes(64), new TextEncoder().encode('sample-label'))
  async function invite() {
    const token = randomBytes(32).toString('hex')
    const m = { id: randomUUID(), kind: 'employee', sponsorId: null, expiresAt: null, tokenHash: await digest(token), wrapped }
    await owner('POST', members, m)
    return { ...m, token }
  }
  const resource = (...readers) => ({
    id: randomUUID(), vaultId: 'demo-project', environment: 'demo-scope', version: randomUUID(),
    ownerWrapped: wrapped,
    envelopes: readers.map((m) => ({ memberId: m.id, ciphertext: randomBytes(40).toString('base64url') })),
  })
  const create = async (...readers) => {
    const r = resource(...readers)
    await owner('POST', resources, r)
    return r
  }
  const update = async (r, ...readers) => {
    const next = { ...resource(...readers), id: r.id }
    await owner('PUT', resources + '/' + r.id, next, r.version)
    return next
  }
  const remove = (r) => owner('DELETE', resources + '/' + r.id, null, r.version)
  const revoke = (m) => owner('DELETE', members + '/' + m.id)
  const read = (m, r) => memberTeam(sql, m.token, 'POST', '/v1/member/resources/' + r.id, r.version)
  return { user, db, sql, overview, changes, events, invite, create, update, remove, revoke, read }
}

test('record each real configuration change once, diff member IDs, keep deliveries separate', async (t) => {
  const { user, db, overview, changes, events, invite, create, update, remove, revoke, read } = await setup(t)
  assert.deepEqual(await changes(), { orgId: user.id, through: 0, next: null, data: [] })
  const a = await invite(), b = await invite(), c = await invite()
  const r = await create(a, b)
  await read(a, r)
  const shuffled = await update(r, b, a)
  const changed = await update(shuffled, c, a)
  await assert.rejects(update(shuffled, b), status(409))
  await revoke(c)
  await assert.rejects(revoke(c), status(409))
  await remove(changed)
  db.exec(schema)
  const page = await changes()
  const brief = await overview()
  assert.equal(brief.changeCount, 8)
  assert.equal(brief.changeThrough, page.through)
  assert.equal(brief.eventCount, 1)
  assert.equal(brief.eventThrough, 1)
  assert.deepEqual((await events()).data, [{ ...brief.events[0], seq: 1 }])
  assert.equal(page.next, null)
  const rows = page.data.map(({ seq, at, ...row }, i) => {
    assert.equal(seq, i + 1)
    assert.ok(Number.isSafeInteger(at) && at > 0)
    return row
  })
  const member = (kind, m) => ({ kind, memberId: m.id, resourceId: null, version: null, granted: [], removed: [] })
  const change = (kind, item, granted, removed) => ({
    kind, memberId: null, resourceId: item.id, version: item.version, granted, removed,
  })
  assert.deepEqual(rows, [
    member('invite', a), member('invite', b), member('invite', c),
    change('create', r, [a.id, b.id], []), change('update', shuffled, [], []),
    change('update', changed, [c.id], [b.id]), member('revoke', c), change('delete', changed, [], [c.id, a.id]),
  ])
  const raw = JSON.stringify(db.prepare('SELECT * FROM team_changes').all())
  for (const hidden of [a.token, a.tokenHash, a.wrapped, 'sample-label', r.vaultId, r.environment, r.envelopes[0].ciphertext]) {
    assert.ok(!raw.includes(hidden))
  }
})

test('existing members and live resources get one baseline each without fabricated ownership history', async (t) => {
  const { db, changes, invite, create, update, remove, revoke, overview } = await setup(t)
  db.exec(`DROP TRIGGER team_change_invite; DROP TRIGGER team_change_revoke;
    DROP TRIGGER team_change_create; DROP TRIGGER team_change_update; DROP TRIGGER team_change_delete;
    DROP TABLE team_changes;`)
  const a = await invite(), b = await invite()
  const active = await update(await create(a), b)
  await remove(await create(a))
  await revoke(b)
  const before = Date.now()
  db.exec(schema)
  const initial = await changes()
  assert.equal(initial.data.length, 3)
  assert.ok(initial.data.every((e) => e.kind === 'baseline' && e.at >= before && e.at <= Date.now()))
  assert.deepEqual(new Set(initial.data.filter((e) => e.memberId).map((e) => e.memberId)), new Set([a.id, b.id]))
  const row = initial.data.find((e) => e.resourceId)
  assert.equal(row.resourceId, active.id)
  assert.equal(row.version, active.version)
  assert.deepEqual(row.granted, [b.id])
  assert.deepEqual(row.removed, [])
  db.exec(schema)
  assert.deepEqual(await changes(), initial)
  await update(active, a)
  db.exec(schema)
  assert.equal((await overview()).changeCount, 4)
  assert.deepEqual((await changes('after=3')).data.map((e) => e.kind), ['update'])
  db.exec('DELETE FROM owner')
  assert.equal(db.prepare('SELECT count(*) n FROM team_changes').get().n, 0)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('change feed failure aborts all five mutations, preserving grants, versions and audit sequence', async (t) => {
  const { db, invite, create, update, remove, revoke, overview, changes } = await setup(t)
  const a = await invite(), r = await create(a)
  const before = await overview()
  const feed = await changes()
  db.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON team_changes BEGIN SELECT RAISE(ABORT,'audit unavailable'); END")
  for (const op of [invite, () => create(a), () => update(r), () => revoke(a), () => remove(r)]) {
    await assert.rejects(op(), /audit unavailable/)
    assert.deepEqual(await overview(), before)
    assert.deepEqual(await changes(), feed)
    assert.equal(db.prepare('SELECT count(*) n FROM team_versions').get().n, 1)
  }
  db.exec('DROP TRIGGER fail_audit')
  await revoke(a)
  assert.equal((await changes()).through, 3)
})

test('bounded cursor, half-open date filters, distinct owner and stale session fail closed', async (t) => {
  const { db, sql, user, invite, changes, events } = await setup(t)
  const add = db.prepare("INSERT INTO team_changes(owner_id,at,kind,member_id) VALUES(?,?,'invite',?)")
  for (let n = 1; n <= 205; n++) add.run(user.id, 1000 + n, randomUUID())
  const first = await changes()
  assert.equal(first.next, 100)
  assert.equal(first.through, 205)
  await invite()
  const second = await changes('after=100&through=205')
  assert.equal(second.next, 200)
  const third = await changes('after=200&through=205')
  assert.equal(third.next, null)
  assert.deepEqual(third.data.map((r) => r.seq), [201, 202, 203, 204, 205])
  assert.equal((await changes('after=205')).data.length, 1)
  assert.deepEqual((await changes('from=1030&until=1032')).data.map((r) => r.seq), [30, 31])
  assert.deepEqual((await changes('through=0')).data, [])
  assert.deepEqual((await changes('from=1&until=2')).data, [])
  assert.deepEqual(await events(), { orgId: user.id, data: [], through: 0, next: null })
  for (const q of ['after=-1', 'after=1&after=1', 'from=0&until=0', 'after=2&through=1',
    'through=207', 'after=207', 'through=01', 'memberId=x', 'from=9007199254740992']) {
    await assert.rejects(changes(q), status(400))
  }
  await assert.rejects(teamChanges(sql, { id: randomUUID() }, new URLSearchParams()), status(401))
  db.exec('DELETE FROM sessions')
  await assert.rejects(changes(), status(401))
  await assert.rejects(events(), status(401))
})

test('delivery pagination stays independent while both feeds receive writes', async (t) => {
  const { user, db, invite, create, changes, events, overview } = await setup(t)
  const person = await invite(), r = await create(person)
  const append = db.prepare('INSERT INTO team_events(owner_id,member_id,resource_id,version,at) VALUES(?,?,?,?,?)')
  for (let i = 1; i <= 102; i++) append.run(user.id, person.id, r.id, r.version, i)
  const first = await events()
  assert.equal(first.next, 100)
  assert.equal(first.through, 102)
  const snapshot = await overview()
  assert.equal(snapshot.eventThrough, 102)
  assert.equal(snapshot.changeThrough, 2)
  append.run(user.id, person.id, r.id, r.version, 103)
  await invite()
  const second = await events('through=102&after=100')
  assert.deepEqual(second.data.map((e) => e.seq), [101, 102])
  assert.equal(second.next, null)
  assert.deepEqual((await events('from=102&until=104')).data.map((e) => e.seq), [102, 103])
  assert.deepEqual((await changes('through=2')).data.map((e) => e.seq), [1, 2])
  assert.equal((await changes()).through, 3)
})
