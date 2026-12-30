import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { cacheId } from '../ui/offline.js'

test('generated secrets remain local, scoped, authenticated and inaccessible after lock', async t => {
  const { server, db, env } = fixture()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.close(); db.close() })
  const origin = 'http://127.0.0.1:' + server.address().port
  const records = new Map()
  let full = false
  const store = {
    getItem: id => records.get(id) ?? null,
    setItem(id, value) { if (full) throw Error('full'); records.set(id, value) },
    removeItem: id => records.delete(id),
  }
  const v = new Vault(origin, store)
  const email = 'history@example.test', pass = 'history-fixture-only'
  await v.setup(email, pass, env.SETUP)
  await v.unlock(email, pass)
  assert.deepEqual(await v.generated('list'), [])
  assert.equal(records.size, 0)
  const value = 'local-only-' + crypto.randomUUID()
  const add = () => v.generated('add', {mode:'password', value})
  const [first] = await add()
  assert.deepEqual(Object.keys(first).sort(), ['at','id','mode'])
  assert.equal(records.size, 1)
  const [[id, cipher]] = records
  assert.ok(!JSON.stringify([...records]).includes(value))
  assert.ok(!id.includes(email))
  assert.notEqual(id, await cacheId(origin, email))
  const pending = v.generated('recover', first.id)
  const locking = v.lock()
  await assert.rejects(pending)
  await locking
  await assert.rejects(v.generated('list'))
  await v.unlock(email, pass)
  assert.equal(await v.generated('recover', first.id), value)
  records.set(id, cipher.slice(0,-8) + 'AAAAAA==')
  await assert.rejects(v.generated('list'))
  await assert.rejects(add())
  await v.generated('clear')
  assert.equal(records.size, 0)
  const write = add()
  const stop = v.lock()
  await assert.rejects(write)
  await stop
  assert.equal(records.size, 0)
  await v.unlock(email, pass)
  const firstWrite = add()
  await v.generated('clear')
  await assert.rejects(firstWrite)
  const now = Date.now()
  const clock = t.mock.method(Date, 'now', () => now - 86400000)
  const [expired] = await add()
  clock.mock.restore()
  await assert.rejects(v.generated('recover', expired.id))
  assert.equal(records.size, 0)
  full = true
  await assert.rejects(add())
  full = false
  const [oldest] = await add()
  for (let i = 0; i < 10; i++) await add()
  assert.equal((await v.generated('list')).length, 10)
  await assert.rejects(v.generated('recover', oldest.id))
  const stale = add()
  await v.generated('clear')
  await assert.rejects(stale)
  assert.equal(records.size, 0)
  await add()
  await v.changePassword(pass, 'changed-fixture-only-history')
  assert.equal(records.size, 0)
})
