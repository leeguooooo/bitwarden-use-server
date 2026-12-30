import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fixture } from './local.mjs'
import { digest } from '../worker/auth.js'
import { ownerTeam, memberTeam } from '../worker/teams.js'
import { seal } from '../ui/crypto.js'

const status = (code) => (error) => error === code
const memberPath = '/v1/team/members'
const resourcePath = '/v1/team/resources'
const receivePath = '/v1/member/resources/'

async function setup(t) {
  const { db, env } = fixture()
  t.after(() => db.close())
  const user = { id: randomUUID(), stamp: randomUUID() }
  const access = await digest(randomUUID())
  db.prepare('INSERT INTO owner VALUES(1,?,?,?,?,?,?,?,?,NULL)').run(
    user.id, 'synthetic@example.invalid', 'x', 'x', 'x', 'x', user.stamp, new Date().toISOString(),
  )
  db.prepare("INSERT INTO sessions VALUES (?, ?, unixepoch('now')+3600)").run(access, randomUUID())
  const sql = (text, ...args) => env.DB.prepare(text).bind(...args)
  sql.authorized = (text, ...args) => sql(text +
    " AND EXISTS (SELECT 1 FROM owner o JOIN sessions s ON s.access=? WHERE o.id=? AND o.stamp=? AND s.expires>unixepoch('now'))",
    ...args, access, user.id, user.stamp)
  sql.read = (text, ...args) => sql.authorized('SELECT * FROM (' + text + ') WHERE 1', ...args)
  const owner = (...args) => ownerTeam(sql, user, ...args)
  const overview = () => owner('GET', '/v1/team')
  const key = randomBytes(64)
  async function invite(sponsorId = null) {
    const token = randomBytes(32).toString('hex')
    const record = {
      id: randomUUID(), kind: sponsorId ? 'guest' : 'employee', sponsorId,
      expiresAt: sponsorId ? Date.now() + 60000 : null, tokenHash: await digest(token),
      wrapped: await seal(key, new TextEncoder().encode('example')),
    }
    assert.deepEqual(await owner('POST', memberPath, record), { ok: true })
    return { record, id: record.id, token }
  }
  const resource = async (...subjects) => ({
    id: randomUUID(), version: randomUUID(), vaultId: 'ops', environment: 'production',
    ownerWrapped: await seal(key, randomBytes(64)),
    envelopes: subjects.map((m) => ({ memberId: m.id, ciphertext: randomBytes(72).toString('base64url') })),
  })
  const list = (m) => memberTeam(sql, m.token, 'GET', '/v1/member')
  const claim = (m, r, executor = sql) => memberTeam(executor, m.token, 'POST', receivePath + r.id, r.version)
  const revoke = (m) => owner('DELETE', memberPath + '/' + m.id)
  const put = (before, after) => owner('PUT', resourcePath + '/' + before.id, after, before.version)
  const remove = (r) => owner('DELETE', resourcePath + '/' + r.id, null, r.version)
  return { db, sql, user, owner, overview, invite, revoke, resource, put, remove, list, claim }
}

test('owner grants and member reads are isolated, audit survives resource deletion and schema reapplication', async (t) => {
  const { db, user, owner, overview, invite, resource, remove, list, claim } = await setup(t)
  const a = await invite(), b = await invite(a.id), outsider = await invite()
  const r = await resource(a, b)
  assert.deepEqual(await owner('POST', resourcePath, r), { ok: true })
  db.exec(readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8'))
  const { id, version, vaultId, environment } = r
  const item = { id, version, vaultId, environment }
  assert.deepEqual(await list(a), { orgId: user.id, memberId: a.id, resources: [item] })
  assert.deepEqual((await list(outsider)).resources, [])
  await assert.rejects(claim(outsider, r), status(404))
  const before = await overview()
  assert.deepEqual(before.resources, [{ ...item, memberIds: [a.id, b.id] }])
  assert.deepEqual(before.events, [])
  assert.equal(before.members.length, 3)
  assert.ok(!JSON.stringify(before).includes(a.record.tokenHash))
  assert.ok(!JSON.stringify(before).includes(r.ownerWrapped))
  assert.deepEqual(await owner('GET', resourcePath + '/' + id), {
    ...item, memberIds: [a.id, b.id], ownerWrapped: r.ownerWrapped,
  })
  for (const [index, member] of [a, b].entries()) {
    assert.deepEqual(await claim(member, r), { ...item, ciphertext: r.envelopes[index].ciphertext })
    assert.ok(!JSON.stringify(db.prepare('SELECT * FROM team_members').all()).includes(member.token))
  }
  await remove(r)
  const final = await overview()
  assert.deepEqual(final.resources, [])
  assert.equal(final.events.length, 2)
  for (const m of [a, b]) {
    const event = final.events.find((e) => e.memberId === m.id)
    assert.deepEqual(event, { memberId: m.id, resourceId: id, version, at: event.at })
    assert.ok(Number.isSafeInteger(event.at))
    await assert.rejects(claim(m, r), status(404))
  }
  await assert.rejects(owner('POST', resourcePath, { ...r, version: randomUUID() }), status(409))
  await assert.rejects(owner('POST', resourcePath, { ...r, id: randomUUID() }), status(409))
  db.exec('DELETE FROM owner')
  for (const table of ['team_members', 'team_resources', 'team_versions', 'team_events']) {
    assert.equal(db.prepare('SELECT count(*) n FROM ' + table).get().n, 0)
  }
})

test('revocation, sponsor status and expiry gate member reads and new grants', async (t) => {
  const { db, invite, resource, owner, list, revoke, claim, overview } = await setup(t)
  const sponsor = await invite(), guest = await invite(sponsor.id)
  const r = await resource(guest)
  await owner('POST', resourcePath, r)
  assert.equal((await list(guest)).resources.length, 1)
  db.prepare('UPDATE team_members SET expires_at=0 WHERE id=?').run(guest.id)
  await assert.rejects(claim(guest, r), status(401))
  db.prepare('UPDATE team_members SET expires_at=? WHERE id=?').run(Date.now() + 60000, guest.id)
  db.prepare('UPDATE team_members SET expires_at=0 WHERE id=?').run(sponsor.id)
  await assert.rejects(list(guest), status(401))
  db.prepare('UPDATE team_members SET expires_at=NULL WHERE id=?').run(sponsor.id)
  await revoke(sponsor)
  await assert.rejects(list(sponsor), status(401))
  await assert.rejects(list(guest), status(401))
  await assert.rejects(claim(guest, r), status(401))
  await assert.rejects(owner('POST', resourcePath, await resource(guest)), status(409))
  await assert.rejects(owner('POST', memberPath, sponsor.record), status(409))
  await assert.rejects(owner('POST', memberPath, { ...sponsor.record, id: randomUUID() }), status(409))
  assert.deepEqual((await overview()).events, [])
})

test('one owner update wins, stale versions are blocked and old grants are removed', async (t) => {
  const { invite, resource, owner, put, remove, claim, list } = await setup(t)
  const a = await invite(), b = await invite()
  const r = await resource(a)
  await owner('POST', resourcePath, r)
  const replacement = { ...await resource(b), id: r.id }
  await assert.rejects(owner('PUT', resourcePath + '/' + r.id, replacement), status(428))
  const updates = await Promise.allSettled([
    put(r, replacement), put(r, { ...replacement, version: randomUUID() }),
  ])
  assert.equal(updates.filter((res) => res.reason === 409).length, 1)
  assert.equal(updates.filter((res) => res.status === 'fulfilled').length, 1)
  const latest = (await list(b)).resources[0]
  await assert.rejects(remove(r), status(409))
  await assert.rejects(put(latest, r), status(409))
  await assert.rejects(claim(a, r), status(404))
  assert.equal((await claim(b, latest)).ciphertext, replacement.envelopes[0].ciphertext)
  await put(latest, { ...r, version: randomUUID(), envelopes: [] })
  assert.deepEqual((await list(b)).resources, [])
})

test('a racing version, sponsor revocation or failed audit cannot release a payload', async (t) => {
  const { db, sql, invite, resource, owner, put, revoke, claim, overview } = await setup(t)
  const employee = await invite(), guest = await invite(employee.id)
  const r = await resource(guest)
  await owner('POST', resourcePath, r)
  const next = { ...await resource(guest), id: r.id }
  const interleave = (act) => (text, ...args) => {
    const statement = sql(text, ...args)
    if (!text.startsWith('INSERT INTO team_events')) return statement
    return { async first() {
      await act()
      return statement.first()
    } }
  }
  await assert.rejects(claim(guest, r, interleave(() => put(r, next))), status(404))
  db.exec("CREATE TRIGGER fail_receipt BEFORE INSERT ON team_events BEGIN SELECT RAISE(ABORT,'audit failed'); END")
  await assert.rejects(claim(guest, next), /audit failed/)
  db.exec('DROP TRIGGER fail_receipt')
  await assert.rejects(claim(guest, next, interleave(() => revoke(employee))), status(404))
  assert.deepEqual((await overview()).events, [])
})

test('cannot invent a sponsor, send keys or snapshots, use unknown permissions or cross account boundaries', async (t) => {
  const { sql, invite, resource, owner, list, overview } = await setup(t)
  const employee = await invite(), guest = await invite(employee.id)
  const r = await resource(guest)
  const member = { ...guest.record, id: randomUUID(), tokenHash: await digest('unused synthetic token') }
  for (const update of [{ sponsorId: randomUUID() }, { sponsorId: guest.id }]) {
    await assert.rejects(owner('POST', memberPath, { ...member, ...update }), status(409))
  }
  for (const update of [{ wrapped: 'opaque' }, { tokenHash: 'invalid' }, { expiresAt: null },
    { expiresAt: 1 }, { kind: 'admin' }, { sponsorId: member.id }]) {
    await assert.rejects(owner('POST', memberPath, { ...member, ...update }), status(422))
  }
  await assert.rejects(owner('POST', memberPath, { ...member, token: 'bad' }), status(400))
  for (const update of [{ ownerWrapped: 'invalid' }, { environment: '*' }, { vaultId: 'vault/*' },
    { envelopes: [...r.envelopes, ...r.envelopes] }, { envelopes: [{ memberId: guest.id, ciphertext: 'short' }] }]) {
    await assert.rejects(owner('POST', resourcePath, { ...r, ...update }), status(422))
  }
  await assert.rejects(owner('POST', resourcePath, { ...r, snapshot: {} }), status(400))
  await assert.rejects(owner('POST', resourcePath, { ...r, envelopes: [{ ...r.envelopes[0], key: 'invalid' }] }), status(400))
  await assert.rejects(owner('POST', resourcePath, {
    ...r, envelopes: [{ ...r.envelopes[0], memberId: randomUUID() }],
  }), status(409))
  await assert.rejects(ownerTeam(sql, { id: randomUUID() }, 'GET', '/v1/team'), status(401))
  for (const token of ['', 'X'.repeat(64), '0'.repeat(64), employee.record.tokenHash]) {
    await assert.rejects(list({ token }), status(401))
  }
  await assert.rejects(memberTeam(sql, guest.token, 'GET', '/v1/team'), status(404))
  await assert.rejects(memberTeam(sql, guest.token, 'GET', '/api/sync'), status(404))
  assert.deepEqual((await overview()).resources, [])
})

test('fresh owner authorization and membership are required at the instant a grant is written', async (t) => {
  const { sql, db, invite, resource, owner, overview, revoke } = await setup(t)
  const m = await invite()
  const r = await resource(m)
  const authorized = sql.authorized
  let effect = () => revoke(m)
  sql.authorized = (text, ...args) => {
    const statement = authorized(text, ...args)
    if (!text.startsWith('INSERT INTO team_resources')) return statement
    return { async run() {
      await effect()
      return statement.run()
    } }
  }
  await assert.rejects(owner('POST', resourcePath, r), status(409))
  assert.deepEqual((await overview()).resources, [])
  effect = () => db.exec('DELETE FROM sessions')
  await assert.rejects(owner('POST', resourcePath, { ...r, envelopes: [] }), status(409))
  assert.equal(db.prepare('SELECT count(*) n FROM team_resources').get().n, 0)
  await assert.rejects(overview(), status(401))
})
