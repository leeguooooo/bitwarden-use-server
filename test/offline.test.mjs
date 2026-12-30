import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { cacheId } from '../ui/offline.js'

const email = 'offline@example.test'
const pass = 'offline-fixture-only'
const item = {
  type: 1,
  name: 'Private entry',
  login: {
    username: 'unique-user',
    password: 'long-synthetic-password',
    uris: [{ uri: 'https://example.test' }],
  },
}
test('offline snapshots are opt-in, authenticated, account scoped and read-only', async (t) => {
  const { server, db, env } = fixture()
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const host = 'http://127.0.0.1:' + server.address().port
  const records = new Map()
  let full = false
  const store = {
    getItem: (id) => records.get(id) ?? null,
    setItem: (id, val) => {
      if (full) throw Error('quota')
      records.set(id, val)
    },
    removeItem: (id) => records.delete(id),
  }
  const v = new Vault(host, store)
  t.after(() => {
    server.close()
    db.close()
  })
  await v.setup(email, pass, env.SETUP)
  await v.unlock(email, pass)
  await v.save(item)
  const [row] = await v.list()
  assert.equal(records.size, 0)
  const when = await v.enableOffline()
  assert.equal(await v.hasOffline(email.toUpperCase()), true)
  assert.equal(await v.hasOffline('other@example.test'), false)
  const other = new Vault('https://other.example.test', store)
  assert.equal(await other.hasOffline(email), false)
  const id = await cacheId(host, email)
  const original = records.get(id)
  assert.equal(records.size, 1)
  for (const str of [
    pass,
    email,
    row.id,
    row.key,
    row.name,
    item.login.username,
    item.login.password,
    when,
    'access_token',
    'refresh_token',
  ])
    assert.ok(!(id + original).includes(str))
  await v.save({ ...row, name: 'changed' })
  full = true
  assert.equal((await v.list())[0].name, 'changed')
  assert.match(v.cacheError, /未更新/)
  assert.equal(records.get(id), original)
  full = false
  await v.list()
  assert.equal(v.cacheError, null)
  const latest = records.get(id)
  assert.notEqual(latest, original)
  await v.lock()
  await assert.rejects(v.unlock(email, pass + 'x'), /登录/)
  assert.equal(v.offline, false)
  await assert.rejects(v.list(), /登录/)
  const off = new Vault(host, store)
  const network = t.mock.method(globalThis, 'fetch', () => {
    throw Error('no network')
  })
  records.set(await cacheId(other.origin, email), latest)
  await assert.rejects(other.unlockOffline(email, pass), /无法离线解锁/)
  records.set(id, latest.slice(0, -8) + 'AAAAAA==')
  await assert.rejects(off.unlockOffline(email, pass), /无法离线解锁/)
  records.set(id, latest)
  await assert.rejects(off.unlockOffline(email, pass + 'x'), /无法离线解锁/)
  const pending = off.unlockOffline(email, pass)
  off.lock()
  await assert.rejects(pending)
  await off.unlockOffline(email, pass)
  assert.equal(off.offline, true)
  assert.ok(Date.parse(off.cachedAt))
  const [saved] = await off.list()
  assert.equal(saved.name, 'changed')
  assert.equal(saved.login.password, item.login.password)
  for (const fn of [() => off.request('/v1/items'), () => off.remove(saved), () => off.save(saved)])
    await assert.rejects(fn, /只读/)
  await off.disableOffline(email)
  assert.equal(off.offline, false)
  assert.equal(await off.hasOffline(email), false)
  await assert.rejects(off.unlockOffline(email, pass), /尚未启用/)
  assert.equal(network.mock.callCount(), 0)
})
