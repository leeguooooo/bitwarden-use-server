import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { cacheId } from '../ui/offline.js'
import { identity } from '../ui/crypto.js'
import { totp } from '../ui/totp.js'
import worker from '../worker/index.js'

const email = 'owner@example.org'
const pass = crypto.randomUUID()
const sample = { type: 1, name: 'Example', login: { username: 'user', password: 'synthetic' } }
const tables = [
  'owner',
  'sessions',
  'session_channels',
  'recovery_sessions',
  'mfa',
  'mfa_window',
  'files',
  'file_tickets',
  'folders',
  'entries',
]

async function setup(t) {
  const { server, env, db } = fixture()
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => {
    server.close()
    db.close()
  })
  const url = 'http://127.0.0.1:' + server.address().port
  const map = new Map()
  const storage = {
    getItem: (k) => map.get(k),
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  }
  const v = new Vault(url, storage)
  await v.setup(email, pass, env.SETUP)
  await v.unlock(email, pass)
  const { hash } = await identity(email, pass)
  const grant = (fields) => v.request('/identity/connect/token', 'POST', new URLSearchParams(fields))
  const login = () => grant({ grant_type: 'password', username: email, password: hash })
  return { v, storage, map, url, env, db, hash, grant, login }
}

function assertEmpty(db) {
  for (const table of tables) assert.equal(db.prepare('SELECT count(*) n FROM ' + table).get().n, 0, table)
}

test('deletion requires current owner, explicit confirmation and fresh credentials; old D1 upgrades safely', async (t) => {
  const { v, url, db, env, map, storage, hash, grant, login } = await setup(t)
  const { access_token, refresh_token } = await login()
  const originPeer = await cacheId('https://other.example.org', email)
  const emailPeer = await cacheId(url, 'other@example.org')
  map.set(originPeer, 'A')
  map.set(emailPeer, 'B')
  const folder = await v.storage().createFolder('Folder')
  const item = await v.save({ ...sample, folderId: folder.id })
  await v.storage().upload(item, new File(['temporary'], 'Example.txt'))
  const [record] = await v.list()
  const attachment = '/api/ciphers/' + item.id + '/attachment/'
  const ticket = await v.request(attachment + record.attachments[0].id)
  const raw = await v.request('/api/ciphers/' + item.id)
  const [file] = raw.attachments
  await v.request(attachment + 'v2', 'POST', {
    fileName: file.fileName,
    key: file.key,
    fileSize: Number(file.size),
  })
  assert.equal(db.prepare('SELECT count(*) n FROM files').get().n, 2)
  await v.enableOffline()
  const schema = readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8')
  db.exec(schema)
  db.exec(schema)
  assert.equal((await v.security()).canDeleteAccount, true)
  const body = { currentHash: hash, confirmation: 'DELETE' }
  const offline = new Vault(url, storage)
  await offline.unlockOffline(email, pass)
  await assert.rejects(offline.deleteAccount(pass, 'DELETE'), /登录/)
  await offline.lock()
  const anonymous = new Vault(url)
  await assert.rejects(anonymous.request('/v1/security/delete', 'POST', body), /请重新登录/)
  await assert.rejects(v.deleteAccount(pass, 'delete'), /DELETE/)
  await assert.rejects(v.request('/v1/security/delete', 'POST', { currentHash: hash }))
  await assert.rejects(v.request('/v1/security/delete', 'POST', { ...body, confirmation: true }))
  await assert.rejects(v.deleteAccount('incorrect', 'DELETE'))
  assert.equal((await v.list())[0].id, item.id)
  assert.ok(await v.hasOffline(email))
  assert.deepEqual(await v.deleteAccount(pass, 'DELETE'), { deleted: true, locked: true })
  assertEmpty(db)
  assert.deepEqual(
    [...map],
    [
      [originPeer, 'A'],
      [emailPeer, 'B'],
    ],
  )
  await assert.rejects(v.beginTotp())
  await assert.rejects(v.unlockOffline(email, pass))
  assert.equal((await fetch(ticket.url)).status, 404)
  assert.equal(
    (await fetch(url + '/api/sync', { headers: { authorization: 'Bearer ' + access_token } })).status,
    401,
  )
  await assert.rejects(grant({ grant_type: 'refresh_token', refresh_token }))
  await assert.rejects(login())
  assert.equal((await v.request('/v1/info')).registration, true)
  await assert.rejects(v.setup(email, pass, 'wrong'))
  await v.setup(email, pass, env.SETUP)
  await v.unlock(email, pass)
  assert.deepEqual(await v.list(), [])
  assert.deepEqual(await v.storage().folders(), [])
})

test('MFA deletion requires its own unused authenticator code even on a recovery session', async (t) => {
  const { v, db, hash } = await setup(t)
  let clock = Date.now()
  t.mock.method(Date, 'now', () => clock)
  const seed = await v.beginTotp()
  const initial = (await totp(seed.uri)).code
  await v.enableTotp(pass, seed, initial)
  await v.unlock(email, pass, seed.recoveryCodes[0])
  for (const code of ['', initial, seed.recoveryCodes[1]]) {
    await assert.rejects(
      v.request('/v1/security/delete', 'POST', { currentHash: hash, confirmation: 'DELETE', code }),
      /验证/,
    )
  }
  assert.equal((await v.security()).recoveryCodesRemaining, 7)
  clock += 30000
  const code = (await totp(seed.uri)).code
  db.exec("CREATE TRIGGER fail_factor_cleanup BEFORE DELETE ON mfa BEGIN SELECT RAISE(ABORT,'rollback'); END")
  await assert.rejects(v.deleteAccount(pass, 'DELETE', code), /500/)
  assert.equal((await v.security()).twoFactorEnabled, true)
  db.exec('DROP TRIGGER fail_factor_cleanup')
  await v.deleteAccount(pass, 'DELETE', code)
  assertEmpty(db)
})

test('rollback protects the account and all dependants when a cleanup statement fails', async (t) => {
  const { v, db, storage } = await setup(t)
  const folder = await v.storage().createFolder('Keep me')
  await v.save({ ...sample, folderId: folder.id })
  await v.enableOffline()
  db.exec(
    "CREATE TRIGGER fail_cleanup BEFORE DELETE ON session_channels BEGIN SELECT RAISE(ABORT,'rollback'); END",
  )
  await assert.rejects(v.deleteAccount(pass, 'DELETE'), /500/)
  assert.equal((await v.list())[0].folderId, folder.id)
  assert.equal((await v.storage().folders())[0].name, 'Keep me')
  assert.ok(await v.hasOffline(email))
  db.exec('DROP TRIGGER fail_cleanup')
  storage.removeItem = () => {
    throw Error('storage unavailable')
  }
  assert.deepEqual(await v.deleteAccount(pass, 'DELETE'), {
    deleted: true,
    locked: true,
    clearOfflineManually: true,
  })
  await assert.rejects(v.beginTotp())
  assertEmpty(db)
})

// Pause the synthetic request after authentication, before parsing its body.
// A delayed request must not mutate the newly created singleton account.
async function pauseWrite(env, url, access, path, data) {
  const ready = Promise.withResolvers()
  const release = Promise.withResolvers()
  const body = new ReadableStream(
    {
      async pull(controller) {
        ready.resolve()
        await release.promise
        controller.enqueue(new TextEncoder().encode(JSON.stringify(data)))
        controller.close()
      },
    },
    { highWaterMark: 0 },
  )
  const request = new Request(url + path, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + access },
    body,
    duplex: 'half',
  })
  const response = worker.fetch(request, env)
  await Promise.race([
    ready.promise,
    response.then(() => assert.fail('Request finished before the body was read')),
  ])
  return () => {
    release.resolve()
    return response
  }
}

test('writes authenticated before deletion cannot carry old data into a replacement vault', async (t) => {
  const { v, db, env, url, login, hash } = await setup(t)
  const { access_token } = await login()
  const row = await v.save(sample)
  const creates = [
    ['/v1/items', row],
    ['/api/folders', { name: row.name }],
    ['/api/accounts/key-management/user-key-id', { userKeyId: 'a'.repeat(32) }],
    ['/v1/security/delete', { currentHash: hash, confirmation: 'DELETE' }],
    ['/v1/security/reset-access', { currentHash: hash, confirmation: 'RESET' }],
  ]
  const deferred = []
  for (const [path, payload] of creates)
    deferred.push(await pauseWrite(env, url, access_token, path, payload))
  await v.deleteAccount(pass, 'DELETE')
  const fresh = new Vault(url)
  await fresh.setup(email, pass, env.SETUP)
  await fresh.unlock(email, pass)
  const next = await fresh.save({ ...sample, name: 'Replacement' })
  for (const send of deferred) assert.equal((await send()).status, 409)
  assert.equal(db.prepare('SELECT key_id FROM owner').get().key_id, null)
  assert.deepEqual(await fresh.storage().folders(), [])
  assert.deepEqual(
    (await fresh.list()).map((item) => item.id),
    [next.id],
  )
})
