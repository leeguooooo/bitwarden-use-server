import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './local.mjs'
import { Vault, endpoint } from '../ui/client.js'
import { identity, open, random, seal } from '../ui/crypto.js'
import { preview, migrate } from '../ui/tools.js'

const email = 'tester@example.org',
  pass = 'Example only - never use'
test('personal vault, first owner, session lifecycle and optimistic updates', async (t) => {
  const { env, server, db } = fixture()
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => {
    server.close()
    db.close()
  })
  const url = 'http://127.0.0.1:' + server.address().port
  const vault = new Vault(url)
  assert.equal((await vault.request('/v1/info')).registration, true)
  await assert.rejects(vault.list(), /登录/)
  await assert.rejects(vault.setup(email, pass, 'incorrect'), /初始化码/)
  await vault.setup(email, pass, env.SETUP)
  assert.equal((await vault.request('/v1/info')).registration, false)
  await assert.rejects(vault.setup(email, pass, env.SETUP), /变更/)
  await assert.rejects(vault.unlock(email, pass + 'X'), /登录/)
  await vault.unlock(email, pass)
  const before = {
    type: 1,
    name: 'My private entry',
    login: { username: 'hidden-user', password: 'hidden-pass', uris: [{ uri: 'https://secret.example' }] },
  }
  await assert.rejects(vault.request('/v1/items', 'POST', before), /不支持/)
  await vault.save(before)
  const row = db.prepare('SELECT body FROM entries').get()
  for (const s of ['private entry', 'hidden-user', 'hidden-pass', 'secret.example', pass])
    assert.ok(!row.body.includes(s))
  const [i] = await vault.list()
  assert.equal(i.login.password, before.login.password)
  await vault.save({ ...i, name: 'renamed' })
  await assert.rejects(vault.save(i), /变更/)
  await assert.rejects(vault.remove(i), /变更/)
  const fresh = (await vault.list())[0]
  const truncated = (i) => i.revisionDate.replace('.000Z', 'Z')
  assert.notEqual(truncated(fresh), truncated(i))
  const {
    data: [encrypted],
  } = await vault.request('/v1/items')
  const edit = (rev) =>
    vault.request('/api/ciphers/' + fresh.id, 'PUT', { ...encrypted, lastKnownRevisionDate: rev })
  await assert.rejects(edit(truncated(i)), /变更/)
  await edit(truncated(fresh))
  await vault.remove((await vault.list())[0])
  const json = {
    folders: [{ id: 'f', name: 'Work' }],
    items: [
      { ...before, folderId: 'f' },
      { type: 2, name: 'Private note', secureNote: { type: 0 }, notes: 'sample note' },
    ],
  }
  const plan = preview(json, [], { folderMode: 'field' })
  assert.equal(plan.items.length, 2)
  assert.equal(await migrate(vault, plan), 2)
  assert.equal(await migrate(vault, plan), 0)
  const all = await vault.list()
  assert.equal(all.find((i) => i.type === 1).fields[0].value, 'Work')
  await vault.lock()
  assert.equal(db.prepare('SELECT count(*) n FROM sessions').get().n, 0)
  await assert.rejects(vault.list(), /登录/)
  const { hash } = await identity(email, pass)
  const tok = (body) => vault.request('/identity/connect/token', 'POST', new URLSearchParams(body))
  const { refresh_token, access_token } = await tok({
    username: email,
    password: hash,
    grant_type: 'password',
  })
  const refresh = { grant_type: 'refresh_token', refresh_token }
  await tok(refresh)
  await assert.rejects(tok(refresh))
  assert.equal(
    (await fetch(url + '/api/sync', { headers: { authorization: 'Bearer ' + access_token } })).status,
    401,
  )
  env.AUTH_LIMIT = { limit: async () => ({ success: false }) }
  await assert.rejects(tok(refresh), /过多/)
})
test('EncString integrity, random IV, origin restrictions', async () => {
  const key = random(64),
    data = random(24)
  const first = await seal(key, data)
  assert.notEqual(await seal(key, data), first)
  assert.deepEqual(await open(key, first), data)
  await assert.rejects(open(key, first.slice(0, -4) + 'AA=='))
  await assert.rejects(open(random(64), first))
  for (const u of [
    'http://example.org',
    'https://user@example.org',
    'https://example.org/api',
    'javascript:alert(1)',
    'https://example.org#x',
  ])
    assert.throws(() => endpoint(u))
})
