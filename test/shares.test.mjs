import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fixture } from './local.mjs'
import { digest } from '../worker/auth.js'
import { claimShare, sharesRoute } from '../worker/shares.js'
import { sealShare, openShare, parseShare } from '../ui/share.js'
import worker from '../worker/index.js'

const status = (code) => (error) => error === code
const sample = { ciphertext: Buffer.alloc(37, 251).toString('base64url'), ttlSeconds: 60, maxViews: 1 }

async function setup(t) {
  const { env, db } = fixture()
  t.after(() => db.close())
  const owner = { id: crypto.randomUUID(), stamp: crypto.randomUUID() }
  const token = crypto.randomUUID()
  const access = await digest(token)
  db.prepare('INSERT INTO owner VALUES(1,?,?,?,?,?,?,?,?,NULL)').run(
    owner.id, 'synthetic@example.invalid', 'opaque', 'opaque', 'opaque', 'opaque', owner.stamp, new Date().toISOString(),
  )
  db.prepare("INSERT INTO sessions VALUES (?, ?, unixepoch('now')+3600)").run(access, crypto.randomUUID())
  const sql = (text, ...args) => env.DB.prepare(text).bind(...args)
  sql.authorized = (text, ...args) => sql(text +
    " AND EXISTS (SELECT 1 FROM owner o JOIN sessions s ON s.access=? WHERE o.id=? AND o.stamp=? AND s.expires>unixepoch('now'))",
    ...args, access, owner.id, owner.stamp)
  sql.read = (text, ...args) => sql.authorized('SELECT * FROM (' + text + ') WHERE 1', ...args)
  const create = (input = sample) => sharesRoute(sql, owner, 'POST', null, input)
  const list = () => sharesRoute(sql, owner, 'GET')
  const revoke = (id) => sharesRoute(sql, owner, 'DELETE', id)
  const claim = (id) => claimShare(sql, id)
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM shares').get().n
  const request = (path, method, auth, body) => {
    const headers = new Headers()
    if (auth) headers.set('authorization', 'Bearer ' + token)
    if (body != null) headers.set('content-type', 'application/json')
    return worker.fetch(new Request('https://demo.invalid/v1/shares' + path, {
      method, headers, body: body == null ? undefined : JSON.stringify(body),
    }), env)
  }
  return { db, sql, create, list, revoke, claim, count, request }
}

test('fixed transport shape, canonical base64url and size limits, lifetime and view bounds', async (t) => {
  const { create, claim, count } = await setup(t)
  for (const invalid of [null, [], {}, { ...sample, label: 'not permitted' }, { ...sample, key: 'not permitted' },
    { ...sample, ownerId: 'other' }, { ...sample, expiresAt: 'unknown' }, { ...sample, id: 'chosen' }]) {
    await assert.rejects(create(invalid), status(400))
  }
  for (const ciphertext of ['', 123, 'not a payload', 'a'.repeat(41), 'a'.repeat(39), 'a'.repeat(42),
    'A'.repeat(38) + '=', 'A'.repeat(40) + ' ', 'A'.repeat(38), 'A'.repeat(87383)]) {
    await assert.rejects(create({ ...sample, ciphertext }), status(422))
  }
  for (const ttlSeconds of [0, 59, 60.1, '60', 604801]) {
    await assert.rejects(create({ ...sample, ttlSeconds }), status(422))
  }
  for (const maxViews of [0, -1, 11, '1', 1.5]) {
    await assert.rejects(create({ ...sample, maxViews }), status(422))
  }
  assert.equal(count(), 0)
  for (const bytes of [29, 65536]) {
    const ciphertext = Buffer.alloc(bytes, 255).toString('base64url')
    const { id } = await create({ ...sample, ciphertext, ttlSeconds: 604800 })
    assert.deepEqual(await claim(id), { ciphertext })
  }
})

test('one-shot claim is atomic, returns only opaque data and physically erases the exhausted row', async (t) => {
  const { create, list, claim, count, db } = await setup(t)
  const created = await create()
  assert.match(created.id, /^[a-f0-9]{64}$/)
  assert.equal(Date.parse(created.expiresAt) - Date.parse(created.createdAt), 60000)
  assert.deepEqual(Object.keys(created).sort(), ['createdAt', 'expiresAt', 'id', 'maxViews', 'remainingViews'])
  db.exec(readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8'))
  assert.deepEqual(await list(), { data: [created] })
  const responses = await Promise.allSettled(Array.from({ length: 8 }, () => claim(created.id)))
  assert.deepEqual(responses.filter((r) => r.status === 'fulfilled').map((r) => r.value), [
    { ciphertext: sample.ciphertext },
  ])
  assert.equal(responses.filter((r) => r.reason === 404).length, 7)
  assert.equal(count(), 0)
  assert.deepEqual(await list(), { data: [] })
})

test('expired, revoked, consumed, missing and malformed claims all produce 404', async (t) => {
  const { db, create, list, claim, revoke, count } = await setup(t)
  const multi = await create({ ...sample, maxViews: 10 })
  await claim(multi.id)
  assert.deepEqual((await list()).data, [{ ...multi, remainingViews: 9 }])
  assert.deepEqual(await revoke(multi.id), { revoked: true })
  const expired = await create()
  db.exec("UPDATE shares SET expires_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')")
  await assert.rejects(claim(expired.id), status(404))
  assert.equal(count(), 1)
  assert.deepEqual(await list(), { data: [] })
  assert.equal(count(), 0)
  const single = await create()
  await claim(single.id)
  for (const id of [multi.id, expired.id, single.id, '0'.repeat(64), 'bad', null]) {
    await assert.rejects(claim(id), status(404))
  }
})

test('parallel create attempts cannot exceed owner capacity, expiration frees space', async (t) => {
  const { create, count, db } = await setup(t)
  const all = await Promise.allSettled(Array.from({ length: 54 }, () => create()))
  assert.equal(all.filter((r) => r.reason === 429).length, 4)
  assert.equal(new Set(all.filter((r) => r.value).map((r) => r.value.id)).size, 50)
  assert.equal(count(), 50)
  db.exec("UPDATE shares SET expires_at='2000-01-01T00:00:00.000Z'")
  await create()
  assert.equal(count(), 1)
})

test('owner isolation, session revocation at insert time, owner deletion and cascade', async (t) => {
  const { db, sql, create, claim, count, revoke } = await setup(t)
  const { id } = await create()
  await assert.rejects(sharesRoute(sql, { id: 'other' }, 'DELETE', id), status(401))
  const authorized = sql.authorized
  sql.authorized = (text, ...args) => {
    if (text.startsWith('INSERT INTO shares')) db.exec('DELETE FROM sessions')
    return authorized(text, ...args)
  }
  await assert.rejects(create(), status(401))
  await assert.rejects(revoke(id), status(401))
  assert.equal(count(), 1)
  db.exec('DELETE FROM owner')
  assert.equal(count(), 0)
  await assert.rejects(claim(id), status(404))
})

test('failure during last-view deletion rolls back spending the view', async (t) => {
  const { create, claim, list, db } = await setup(t)
  const item = await create()
  db.exec("CREATE TRIGGER fail_claim BEFORE DELETE ON shares BEGIN SELECT RAISE(ABORT,'rollback'); END")
  await assert.rejects(claim(item.id), /rollback/)
  assert.deepEqual((await list()).data, [item])
  db.exec('DROP TRIGGER fail_claim')
  assert.deepEqual(await claim(item.id), { ciphertext: sample.ciphertext })
})

test('HTTP envelope round trip with client-held fragment, owner authorization and no-store responses', async (t) => {
  const { request, db } = await setup(t)
  const origin = 'https://demo.invalid'
  const fields = [['demo-field', 'synthetic-value']]
  const { ciphertext, secret } = await sealShare(origin, fields)
  const input = { ...sample, ciphertext }
  assert.equal((await request('', 'GET', false)).status, 401)
  assert.equal((await request('', 'POST', false, input)).status, 401)
  assert.equal((await request('', 'POST', true, { ...input, secret })).status, 400)
  assert.equal((await request('', 'POST', true, { ...input, ciphertext: 'A'.repeat(90000) })).status, 413)
  const created = await request('', 'POST', true, input)
  assert.equal(created.status, 200)
  assert.equal(created.headers.get('cache-control'), 'no-store')
  const info = await created.json()
  assert.deepEqual(parseShare('#v1.' + info.id + '.' + secret), { id: info.id, secret })
  const list = await request('', 'GET', true)
  assert.equal(list.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await list.json(), { data: [info] })
  const stored = JSON.stringify(db.prepare('SELECT * FROM shares').all())
  for (const value of [secret, ...fields[0]]) assert.ok(!stored.includes(value))
  const path = '/' + info.id + '/claim'
  assert.equal((await request(path, 'GET', false)).status, 404)
  assert.equal((await request(path, 'POST', false, {})).status, 404)
  assert.equal((await request(path + '?extra=1', 'POST', false)).status, 404)
  const reply = await request(path, 'POST', false)
  assert.equal(reply.status, 200)
  assert.equal(reply.headers.get('cache-control'), 'no-store')
  const payload = await reply.json()
  assert.deepEqual(payload, { ciphertext })
  assert.deepEqual(await openShare(origin, secret, payload.ciphertext), fields)
  await assert.rejects(openShare('https://other.invalid', secret, payload.ciphertext))
  const unavailable = await request(path, 'POST', false)
  assert.equal(unavailable.status, 404)
  assert.equal(unavailable.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await unavailable.json(), { error: 404 })
})

test('HTTP revoke prevents all subsequent claims and returns the same error as unknown or expired', async (t) => {
  const { request, create, db } = await setup(t)
  const first = await create()
  const second = await create()
  assert.equal((await request('/' + first.id, 'DELETE', false)).status, 401)
  assert.equal((await request('/' + first.id, 'DELETE', true)).status, 200)
  db.exec("UPDATE shares SET expires_at='2000-01-01T00:00:00.000Z'")
  for (const id of [first.id, second.id, '0'.repeat(64)]) {
    const reply = await request('/' + id + '/claim', 'POST', false)
    assert.equal(reply.status, 404)
    assert.deepEqual(await reply.json(), { error: 404 })
    assert.equal(reply.headers.get('cache-control'), 'no-store')
  }
})
