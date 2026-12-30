import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'

test('owner session required, preview opt-in, no account data or personal changes', async t => {
  const { server, db, env } = fixture()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.close(); db.close() })
  const origin = 'http://127.0.0.1:' + server.address().port
  const path = '/v1/team/preview'
  const owner = new Vault(origin)
  const email = 'synthetic-owner@example.org'
  const password = crypto.randomUUID()
  await owner.setup(email, password, env.SETUP)
  await owner.unlock(email, password)
  await assert.rejects(owner.request(path))
  env.KEYTOMO_TEAM_PREVIEW = 'demo'
  const response = await fetch(origin + path)
  assert.equal(response.status, 401)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  await assert.rejects(owner.request(path + '?member=other'))
  await assert.rejects(owner.request(path, 'POST', {}))
  const report = await owner.request(path)
  assert.equal(report.synthetic, true)
  assert.equal(report.preview, true)
  assert.equal(report.members.length, 2)
  assert.equal(JSON.stringify(report).includes(email), false)
  assert.deepEqual(await owner.list(), [])
  await owner.lock()
  await assert.rejects(owner.request(path))
})
