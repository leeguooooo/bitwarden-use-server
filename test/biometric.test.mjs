import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { supported, enable, disable, resume } from '../ui/biometric.js'

test('macOS touch access is only granted to the local main window', () => {
  const read = (path) => readFileSync(new URL('../src-tauri/' + path, import.meta.url), 'utf8')
  const config = JSON.parse(read('tauri.macos.conf.json'))
  assert.deepEqual(config.app.security.capabilities, [
    { identifier: 'macos-touch', windows: ['main'], local: true, permissions: ['allow-biometric', 'allow-agent', 'allow-agent-enable'] },
  ])
  assert.match(read('src/biometric.m'), /kSecAccessControlBiometryCurrentSet/)
  assert.match(read('src/biometric.m'), /kSecAttrAccessibleWhenUnlockedThisDeviceOnly/)
  assert.match(read('src/biometric.rs'), /super::local_document/)
})
test('Touch ID packet requires a native prompt, matching origin and account', async () => {
  const key = crypto.getRandomValues(new Uint8Array(64))
  const secret = crypto.getRandomValues(new Uint8Array(32))
  let calls = 0,
    cancelled = false,
    removed = false
  const origin = 'https://example.org',
    email = 'user@example.org'
  assert.equal(supported(), false)
  await assert.rejects(enable(origin, email, key))
  globalThis.__KEYTUFT_MAC__ = true
  globalThis.location = new URL(origin)
  globalThis.__TAURI_INTERNALS__ = {
    invoke: async (name, { action }) => {
      assert.equal(name, 'biometric')
      if (action === 'forget') {
        removed = true
        return []
      }
      if (action === 'unlock') calls++
      if (cancelled || removed) throw Error('cancelled')
      return [...secret]
    },
  }
  try {
    await assert.rejects(enable(origin, email, key))
    globalThis.location = new URL('tauri://localhost/index.html')
    const packet = await enable(origin, email, key)
    assert.deepEqual(Object.keys(packet), ['iv', 'data'])
    assert.equal(packet.iv.length, 12)
    assert.deepEqual(await resume(origin, email, packet), key)
    await assert.rejects(resume(origin, 'unknown@example.org', packet))
    await assert.rejects(resume('https://example.net', email, packet))
    cancelled = true
    await assert.rejects(resume(origin, email, packet))
    cancelled = false
    await disable()
    await assert.rejects(resume(origin, email, packet))
    assert.equal(calls, 5)
  } finally {
    delete globalThis.__KEYTUFT_MAC__
    delete globalThis.location
    delete globalThis.__TAURI_INTERNALS__
  }
})

test('only automatic suspension keeps the current online session eligible for Touch ID', async () => {
  const { fixture } = await import('./local.mjs')
  const { Vault } = await import('../ui/client.js')
  const { server, env, db } = fixture()
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const v = new Vault('http://127.0.0.1:' + server.address().port)
  const email = 'test@example.org',
    pass = crypto.randomUUID()
  const device = crypto.getRandomValues(new Uint8Array(32))
  globalThis.__KEYTUFT_MAC__ = true
  globalThis.location = new URL('tauri://localhost/index.html')
  globalThis.__TAURI_INTERNALS__ = {
    invoke: async (_, { action }) => (action === 'forget' ? [] : [...device]),
  }
  try {
    await v.setup(email, pass, env.SETUP)
    await v.unlock(email, pass)
    await v.enableTouch(email)
    v.suspend()
    await assert.rejects(v.list())
    await assert.rejects(v.resume('someone@example.org'))
    await v.resume(email)
    assert.deepEqual(await v.list(), [])
    v.suspend()
    await v.lock()
    await assert.rejects(v.resume(email))
    assert.equal(db.prepare('select count(*) n from sessions').get().n, 0)
  } finally {
    delete globalThis.__KEYTUFT_MAC__
    delete globalThis.__TAURI_INTERNALS__
    delete globalThis.location
    server.close()
    db.close()
  }
})
