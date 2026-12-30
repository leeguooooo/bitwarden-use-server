import test from 'node:test'
import assert from 'node:assert/strict'
import { updateLoginPassword } from '../ui/tools.js'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'

test('editing a password does not retain it by default or truncate existing history', () => {
  const sample = { login: { password: 'first' }, passwordHistory: [{ password: 'existing' }] }
  updateLoginPassword(sample, 'first', true)
  assert.equal(sample.login.passwordRevisionDate, undefined)
  updateLoginPassword(sample, 'second', false)
  assert.deepEqual(sample.passwordHistory, [{ password: 'existing' }])
  updateLoginPassword(sample, 'third', true, new Date(0))
  assert.equal(sample.login.passwordRevisionDate, new Date(0).toISOString())
  assert.deepEqual(sample.passwordHistory.map(x => x.password), ['second', 'existing'])
})

test('password history travels as ciphertext and survives relogin', async t => {
  const { db, server, env } = fixture()
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const v = new Vault('http://127.0.0.1:' + server.address().port)
  t.after(async () => { await v.lock(); server.close(); db.close() })
  const email = 'sample@example.org', pass = crypto.randomUUID()
  await v.setup(email, pass, env.SETUP)
  await v.unlock(email, pass)
  await v.save({ name: 'example', type: 1, login: { password: 'synthetic-previous' } })
  const [item] = await v.list()
  updateLoginPassword(item, 'synthetic-current', true)
  await v.save(item)
  assert.doesNotMatch(db.prepare('select body from entries').get().body, /synthetic-/)
  await v.lock()
  await v.unlock(email, pass)
  const [loaded] = await v.list()
  assert.equal(loaded.passwordHistory[0].password, 'synthetic-previous')
  assert.equal(loaded.login.password, 'synthetic-current')
})
