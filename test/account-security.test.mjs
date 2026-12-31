import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { identity } from '../ui/crypto.js'
import { totp } from '../ui/totp.js'
import { login } from '../worker/auth.js'

const pass = 'test-vault-' + crypto.randomUUID(),
  email = 'alice@example.org'
async function vaults(t) {
  const { db, server, env } = fixture()
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const url = 'http://127.0.0.1:' + server.address().port
  const map = new Map()
  const storage = {
    setItem: (k, v) => map.set(k, v),
    getItem: (k) => map.get(k),
    removeItem: (k) => map.delete(k),
  }
  const v = new Vault(url, storage),
    other = new Vault(url)
  t.after(() => {
    server.close()
    db.close()
  })
  await v.setup(email, pass, env.SETUP)
  await v.unlock(email, pass)
  return { v, other, db, env, url }
}

test('password change only rewraps the user key, drops local snapshot, revokes all sessions', async (t) => {
  const { v, db, other, env, url } = await vaults(t)
  const next = 'new-test-' + crypto.randomUUID()
  await v.save({ type: 1, name: 'Demo', login: { username: 'alice', password: 'synthetic' } })
  await v.enableOffline()
  await other.unlock(email, pass)
  assert.ok(await v.hasOffline(email))
  assert.equal((await v.security()).sessions, 2)
  const owner = db.prepare('SELECT * FROM owner').get()
  const encrypted = db.prepare('SELECT body FROM entries').get().body
  await assert.rejects(v.changePassword(pass, 'short'))
  await assert.rejects(v.changePassword(pass, pass))
  await assert.rejects(v.changePassword('bad password', next))
  await v.changePassword(pass, next)
  assert.equal(db.prepare('SELECT count(*) n FROM sessions').get().n, 0)
  assert.ok(!(await v.hasOffline(email)))
  await assert.rejects(other.list())
  await assert.rejects(v.unlock(email, pass))
  const { hash } = await identity(email, pass)
  // A delayed login prepared with the previous security stamp cannot issue a new token.
  const dbQuery = (query, ...args) => env.DB.prepare(query).bind(...args)
  await assert.rejects(
    login(
      dbQuery,
      env.PEPPER,
      owner,
      new URLSearchParams({ grant_type: 'password', username: email, password: hash }),
      url,
    ),
    (e) => e === 401,
  )
  await other.unlock(email, next)
  assert.equal((await other.list())[0].login.password, 'synthetic')
  assert.equal(db.prepare('SELECT body FROM entries').get().body, encrypted)
  const updated = db.prepare('SELECT * FROM owner').get()
  assert.notEqual(updated.wrapped, owner.wrapped)
  assert.equal(updated.private_key, owner.private_key)
  await v.unlock(email, next)
  await assert.rejects(v.revokeSessions('wrong'))
  await v.revokeSessions(next)
  await assert.rejects(other.list())
  await assert.rejects(v.security())
})

test('MFA requires an active authenticator and rejects reuse, including simultaneous redemption', async (t) => {
  const { v, other, db, env, url } = await vaults(t)
  const enrollment = await v.beginTotp()
  assert.equal(enrollment.recoveryCodes.length, 8)
  assert.equal(enrollment.secret.length, 32)
  const fixed = Date.now()
  t.mock.method(Date, 'now', () => fixed)
  const initial = (await totp(enrollment.uri)).code
  await assert.rejects(v.enableTotp(pass, enrollment, 'bogus'))
  assert.equal((await v.security()).twoFactorEnabled, false)
  await other.unlock(email, pass)
  await v.enableTotp(pass, enrollment, initial)
  const stored = db.prepare('SELECT * FROM mfa').get()
  assert.ok(!stored.seed.includes(enrollment.secret))
  assert.ok(!stored.recovery.includes(enrollment.recoveryCodes[0]))
  await assert.rejects(other.list())
  await assert.rejects(v.unlock(email, pass), (e) => e.code === 'MFA_REQUIRED')
  assert.equal(db.prepare('SELECT count(*) n FROM login_denials').get().n,0)
  await assert.rejects(v.unlock(email, pass, initial))
  assert.equal(db.prepare('SELECT sum(second_factor) n FROM login_denials').get().n,1)
  const { hash } = await identity(email, pass)
  async function grant(params) {
    return fetch(url + '/identity/connect/token', {
      method: 'POST',
      body: new URLSearchParams({ username: email, password: hash, grant_type: 'password', ...params }),
    })
  }
  const challenge = await (await grant({})).json()
  assert.equal(db.prepare('SELECT sum(second_factor) n FROM login_denials').get().n,1)
  assert.deepEqual(challenge.TwoFactorProviders, ['0'])
  assert.equal(challenge.error_description, 'Two factor required.')
  assert.deepEqual(challenge.TwoFactorProviders2, { 0: null })
  const noDisclosure = await (await grant({ password: 'wrong' })).json()
  assert.ok(!noDisclosure.TwoFactorProviders)
  t.mock.method(Date, 'now', () => fixed + 30000)
  const code = (await totp(enrollment.uri)).code
  const results = await Promise.all([
    grant({ twoFactorProvider: '0', twoFactorToken: code }),
    grant({ twoFactorProvider: '0', twoFactorToken: code }),
  ])
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 400])
  const recovery = enrollment.recoveryCodes[0]
  const attempts = await Promise.allSettled([
    v.unlock(email, pass, recovery),
    other.unlock(email, pass, recovery),
  ])
  assert.equal(attempts.filter((i) => i.status === 'fulfilled').length, 1)
  const recovered = attempts[0].status === 'fulfilled' ? v : other
  assert.equal((await recovered.request('/api/accounts/profile')).twoFactorEnabled, true)
  assert.equal((await recovered.security()).recoveryCodesRemaining, 7)
  await assert.rejects(recovered.revokeSessions(pass))
  await recovered.disableTotp(pass)
  assert.equal(db.prepare('SELECT count(*) n FROM mfa').get().n, 0)
  assert.equal(db.prepare('SELECT count(*) n FROM recovery_sessions').get().n, 0)
  await v.unlock(email, pass)
  assert.equal((await v.security()).twoFactorEnabled, false)
  env.AUTH_LIMIT = { limit: async () => ({ success: false }) }
  await assert.rejects(v.enableTotp(pass, enrollment, code), /过多/)
})

test('MFA challenge survives password changes and recovery permission expires', async (t) => {
  const { v, other } = await vaults(t)
  let time = Date.now()
  t.mock.method(Date, 'now', () => time)
  const enrollment = await v.beginTotp()
  const current = async () => (await totp(enrollment.uri)).code
  await v.enableTotp(pass, enrollment, await current())
  time += 30000
  await v.unlock(email, pass, await current())
  const next = pass + '-next'
  await assert.rejects(v.changePassword(pass, next))
  time += 30000
  await v.changePassword(pass, next, await current())
  await assert.rejects(other.unlock(email, next), (e) => e.code === 'MFA_REQUIRED')
  await v.unlock(email, next, enrollment.recoveryCodes[3])
  time += 301000
  await assert.rejects(v.disableTotp(next))
  await v.disableTotp(next, await current())
  await v.unlock(email, next)
  assert.equal((await v.security()).twoFactorEnabled, false)
  const events=await v.sessionEvents()
  const changes=events.data.filter(e=>['mfa_on','credentials','mfa_off'].includes(e.kind))
  assert.deepEqual(changes.map(e=>e.kind),['mfa_off','credentials','mfa_on'])
  assert.ok(changes.every(e=>e.sessionId===null && !e.current))
  const text=JSON.stringify(events)
  for(const value of [email,pass,next,enrollment.secret,...enrollment.recoveryCodes]) assert.ok(!text.includes(value))
})

test('account-level second-factor limits reset without resetting the replay counter', async (t) => {
  const { v, url } = await vaults(t)
  let time = Date.now()
  t.mock.method(Date, 'now', () => time)
  const enrollment = await v.beginTotp()
  const initial = (await totp(enrollment.uri)).code
  await v.enableTotp(pass, enrollment, initial)
  const { hash } = await identity(email, pass)
  const grant = (code) =>
    fetch(url + '/identity/connect/token', {
      method: 'POST',
      body: new URLSearchParams({
        username: email,
        password: hash,
        grant_type: 'password',
        twoFactorToken: code,
        twoFactorProvider: '0',
      }),
    })
  for (let i = 0; i < 10; i++) assert.equal((await grant(initial)).status, 400)
  assert.equal((await grant(initial)).status, 429)
  time += 61000
  assert.equal((await grant((await totp(enrollment.uri)).code)).status, 200)
})

test('proof rejection keeps a valid session but revoked requests clear local keys', async (t) => {
  const { v, other, db } = await vaults(t)
  let ended = 0
  other.onSessionEnded = () => ended++
  await other.unlock(email, pass)
  await assert.rejects(other.revokeSessions('incorrect'))
  assert.equal(ended, 0)
  assert.equal((await other.security()).sessions, 2)
  const now = Math.floor(Date.now() / 1000)
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run('old-access', 'old-refresh', now - 120)
  assert.equal((await v.security()).sessions, 3)
  await v.revokeSessions(pass)
  await assert.rejects(other.security(), (err) => err.code === 'SESSION_ENDED')
  assert.equal(ended, 1)
  await assert.rejects(other.beginTotp())
  await assert.rejects(other.list())
  assert.equal(ended, 1)
})
