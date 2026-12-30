import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fixture } from './local.mjs'
import { digest, register } from '../worker/auth.js'
import { devicesRoute } from '../worker/devices.js'
import worker from '../worker/index.js'

const status = (code) => (error) => error === code
async function rejectedGrant(response) {
  assert.equal(response.status, 400)
  assert.equal((await response.json()).error, 'invalid_grant')
}
const schema = readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8')
async function setup(t) {
  const { env, db } = fixture()
  t.after(() => db.close())
  const email = 'synthetic@example.invalid'
  const password = Buffer.alloc(32, 7).toString('base64')
  const envelope = '2.' + Buffer.alloc(16).toString('base64') + '|' +
    Buffer.alloc(80).toString('base64') + '|' + password
  await register((sql, ...params) => env.DB.prepare(sql).bind(...params), env.PEPPER, {
    email, kdf: 0, kdfIterations: 600000, masterPasswordHash: password,
    key: envelope, keys: { encryptedPrivateKey: envelope, publicKey: 'opaque' },
  }, env.SETUP, env.SETUP)
  const owner = db.prepare('SELECT id,stamp FROM owner').get()
  const request = (path, token, method = 'GET', body) => {
    const headers = new Headers({ 'cf-connecting-ip': '192.0.2.42', 'user-agent': 'synthetic-agent' })
    if (token) headers.set('authorization', 'Bearer ' + token)
    return worker.fetch(new Request('https://demo.invalid' + path, { method, headers, body }), env)
  }
  const grant = (fields) =>
    request('/identity/connect/token', null, 'POST', new URLSearchParams(fields))
  async function login() {
    const response = await grant({ grant_type: 'password', username: email, password })
    assert.equal(response.status, 200)
    return response.json()
  }
  const refresh = (auth) => grant({ grant_type: 'refresh_token', refresh_token: auth.refresh_token })
  async function actor(auth) {
    const access = await digest(auth.access_token)
    const sql = {
      authorized: (text, ...args) => env.DB.prepare(text +
        " AND EXISTS (SELECT 1 FROM owner o JOIN sessions s ON s.access=? WHERE o.id=? AND o.stamp=? AND s.expires>unixepoch('now'))")
        .bind(...args, access, owner.id, owner.stamp),
      read: (text, ...args) => sql.authorized('SELECT * FROM (' + text + ') WHERE 1', ...args),
    }
    return {
      sql,
      invoke: (m, id, user = owner) => devicesRoute(sql, user, access, m, id),
      list: async () => (await devicesRoute(sql, owner, access, 'GET')).data,
    }
  }
  return { login, refresh, actor, request, db, owner }
}

test('only independent public IDs and session times are returned; callers identify themselves', async (t) => {
  const { login, actor, db } = await setup(t)
  const a = await login(), b = await login()
  const caller = await actor(a)
  const rows = await caller.list()
  const other = await (await actor(b)).list()
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.map((r) => r.current), [true, false])
  assert.equal(rows[0].id, other[1].id)
  assert.equal(rows[1].id, other[0].id)
  assert.notEqual(rows[0].id, rows[1].id)
  const text = JSON.stringify(rows)
  for (const r of rows) {
    assert.deepEqual(Object.keys(r).sort(),
      ['accessExpiresAt', 'current', 'id', 'refreshExpiresAt', 'refreshedAt', 'signedInAt'])
    assert.match(r.id, /^[a-f0-9]{32}$/)
    assert.equal(new Date(r.signedInAt).toISOString(), r.signedInAt)
    assert.equal(r.refreshedAt, null)
    assert.equal(Date.parse(r.refreshExpiresAt) - Date.parse(r.accessExpiresAt), 604800000)
  }
  const privateRows = db.prepare('SELECT s.access,s.refresh,c.channel FROM sessions s JOIN session_channels c ON s.access=c.access').all()
  for (const value of ['192.0.2.42', 'synthetic-agent', 'synthetic@example.invalid', a.access_token, b.access_token,
    a.refresh_token, b.refresh_token, ...privateRows.flatMap((r) => Object.values(r))]) {
    assert.ok(!text.includes(value))
  }
  await assert.rejects(caller.invoke('DELETE', rows[0].id), status(409))
  await assert.rejects(caller.invoke('DELETE', rows[1].id, { id: 'other' }), status(401))
  await assert.rejects(caller.invoke('GET', null, { id: 'other' }), status(401))
  await assert.rejects(caller.invoke('DELETE', 'invalid'), status(404))
  await assert.rejects(caller.invoke('POST'), status(405))
  assert.deepEqual(await caller.list(), rows)
})

test('target refresh keeps its public ID; deleting that ID invalidates old and rotated access and refresh', async (t) => {
  const { login, refresh, actor, request, db } = await setup(t)
  const a = await login(), b = await login()
  const caller = await actor(a)
  const [, target] = await caller.list()
  const rotated = await (await refresh(b)).json()
  const [current] = await (await actor(rotated)).list()
  assert.equal(current.id, target.id)
  assert.equal(current.signedInAt, target.signedInAt)
  assert.equal(new Date(current.refreshedAt).toISOString(), current.refreshedAt)
  assert.deepEqual(await caller.invoke('DELETE', target.id), { revoked: true })
  await assert.rejects(caller.invoke('DELETE', target.id), status(404))
  for (const credentials of [b, rotated]) {
    assert.equal((await request('/v1/security', credentials.access_token)).status, 401)
    await rejectedGrant(await refresh(credentials))
  }
  assert.equal((await request('/v1/security', a.access_token)).status, 200)
  for (const table of ['sessions', 'session_channels', 'session_devices']) {
    assert.equal(db.prepare('SELECT COUNT(*) n FROM ' + table).get().n, 1)
  }
})

test('refreshable sessions are listed after access expiry; stale callers cannot delete another session', async (t) => {
  const { login, refresh, actor, db } = await setup(t)
  const a = await login(), b = await login(), c = await login()
  const caller = await actor(a), stale = await actor(b)
  db.prepare("UPDATE sessions SET expires=unixepoch('now')-60 WHERE access=?").run(await digest(b.access_token))
  db.prepare("UPDATE sessions SET expires=unixepoch('now')-604800 WHERE access=?").run(await digest(c.access_token))
  const rows = await caller.list()
  assert.equal(rows.length, 2)
  assert.ok(Date.parse(rows[1].accessExpiresAt) < Date.now())
  await assert.rejects(stale.invoke('DELETE', rows[0].id), status(401))
  await assert.rejects(stale.list(), status(401))
  assert.deepEqual(await caller.invoke('DELETE', rows[1].id), { revoked: true })
  await rejectedGrant(await refresh(b))
  await rejectedGrant(await refresh(c))
})

test('old database backfill never fabricates sign-in times, migration is stable and security reset removes mappings', async (t) => {
  const { login, actor, db } = await setup(t)
  const a = await login()
  const caller = await actor(a)
  db.exec('DROP TRIGGER device_registered; DROP TRIGGER device_refreshed; DROP TABLE session_devices')
  db.exec(schema)
  const rows = await caller.list()
  assert.equal(rows[0].signedInAt, null)
  assert.equal(rows[0].refreshedAt, null)
  db.exec(schema)
  assert.deepEqual(await caller.list(), rows)
  db.exec("UPDATE owner SET stamp='changed'")
  assert.equal(db.prepare('SELECT COUNT(*) n FROM session_devices').get().n, 0)
  await assert.rejects(caller.list(), status(401))
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('worker enforces the route contract, rejects anonymous access, and blocks revocation of self', async (t) => {
  const { login, request } = await setup(t)
  const a = await login(), b = await login()
  const path = '/v1/devices'
  assert.equal((await request(path)).status, 401)
  assert.equal((await request(path + '?member=other', a.access_token)).status, 400)
  const response = await request(path, a.access_token)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const { data: [me, other] } = await response.json()
  assert.equal((await request(path + '/' + me.id, a.access_token, 'DELETE')).status, 409)
  const target = path + '/' + other.id
  assert.equal((await request(target, a.access_token, 'DELETE', '{}')).status, 400)
  assert.equal((await request(target, a.access_token, 'POST')).status, 405)
  assert.equal((await request(path, other.id)).status, 401)
  assert.equal((await request(target, a.access_token, 'DELETE', '')).status, 200)
  assert.equal((await request(target, a.access_token, 'DELETE')).status, 404)
  assert.equal((await request(path, b.access_token)).status, 401)
  assert.deepEqual((await (await request(path, a.access_token)).json()).data, [me])
})

test('refresh immediately before delete follows target but denies a rotated caller', async (t) => {
  const { login, request, refresh, actor } = await setup(t)
  const a = await login(), b = await login()
  const caller = await actor(a)
  const [, target] = await caller.list()
  const original = caller.sql.authorized
  let rotatedCaller
  caller.sql.authorized = (sql, ...args) => {
    const stmt = original(sql, ...args)
    if (!sql.startsWith('DELETE')) return stmt
    return { async run() {
      rotatedCaller = await (await refresh(a)).json()
      return stmt.run()
    } }
  }
  await assert.rejects(caller.invoke('DELETE', target.id), status(401))
  assert.equal((await request('/v1/security', b.access_token)).status, 200)
  const retry = await actor(rotatedCaller)
  const authorized = retry.sql.authorized
  let rotatedTarget
  retry.sql.authorized = (sql, ...args) => {
    const stmt = authorized(sql, ...args)
    if (!sql.startsWith('DELETE')) return stmt
    return { async run() {
      rotatedTarget = await (await refresh(b)).json()
      return stmt.run()
    } }
  }
  assert.deepEqual(await retry.invoke('DELETE', target.id), { revoked: true })
  assert.equal((await request('/v1/security', rotatedTarget.access_token)).status, 401)
  await rejectedGrant(await refresh(rotatedTarget))
})
