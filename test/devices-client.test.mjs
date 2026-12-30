import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'

test('device list and scoped remote sign-out through owner API', async t => {
  const { server, env, db } = fixture()
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const origin = 'http://127.0.0.1:' + server.address().port
  const current = new Vault(origin), other = new Vault(origin)
  t.after(async () => { await current.lock(); await other.lock(); server.close(); db.close() })
  const email = 'tester@example.org', pass = crypto.randomUUID()
  await current.setup(email, pass, env.SETUP)
  await current.unlock(email, pass)
  await other.unlock(email, pass)
  const rows = await current.sessions()
  assert.equal(rows.length, 2)
  const target = rows.find(r => !r.current)
  assert.equal((await other.sessions()).find(r => r.current).id, target.id)
  await assert.rejects(current.revokeSession(rows.find(r => r.current).id))
  await assert.rejects(current.revokeSession('../logout'))
  await current.revokeSession(target.id)
  await assert.rejects(other.list(), e => e.code === 'SESSION_ENDED')
  assert.equal((await current.sessions()).length, 1)
  assert.deepEqual(await current.list(), [])
})
