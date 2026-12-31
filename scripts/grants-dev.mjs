// A KeyTomo agent to develop against: synthetic logins, no keychain, no Touch
// ID (every question to the owner is answered yes and printed). It lives in a
// folder of its own and never touches an installed KeyTomo. Needs Swift.
//
//   node scripts/grants-dev.mjs           keeps running and says how to use it
//   node scripts/grants-dev.mjs --check   plays a phone once, then ends
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { ask } from '../cli/grants.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const site = 'https://login.example.org', bank = 'https://www.paypal.com'
const item = '11111111-2222-4333-8444-555555555555', other = '99999999-2222-4333-8444-555555555555'
const home = mkdtempSync('/tmp/ktd-') // socket paths are short on macOS
const env = { ...process.env, HOME: home, CFFIXED_USER_HOME: home }
execFileSync('xcrun', ['swiftc', '-swift-version', '5', '-D', 'TESTING', 'macos/agent/Core.swift', 'macos/agent/main.swift', '-o', join(home, 'agent')], { cwd: root })
const agent = spawn(join(home, 'agent'), { env })
const end = () => { agent.kill(); rmSync(home, { recursive: true, force: true }) }
process.on('exit', end)
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit())
const check = process.argv.includes('--check')
await new Promise((ok, no) => {
  agent.stdout.on('data', d => { if (String(d).includes('ready')) ok(); else if (!check) process.stdout.write(d) })
  agent.on('exit', () => no(Error('the agent did not start')))
})
const to = name => (op, values = {}) => ask({ v: 1, op, ...values }, { path: join(home, 'Library/Application Support/KeyTomo', name) })
const app = to('app.sock'), chromeUse = to('browser.sock')
const vault = 'synthetic', login = { item, title: 'Example', username: 'tester@example.org' }
const accounts = [{ ...login, sites: [site], totp: false, passkey: false }, { ...login, item: other, title: 'Bank', sites: [bank], totp: false, passkey: false }]
// The app was open once, kept what a phone may allow, and is locked now.
await app('app_state', { state: 'ready', vault, accounts })
await app('offers', { vault, rule: 'all', complete: true, items: [{ ...login, sites: [site], password: 'synthetic-password' }] })
await app('app_state', { state: 'locked', vault })

const signIn = async (result, project = '') => {
  const requestId = randomUUID()
  const got = await chromeUse('fill', { requestId, task: randomUUID(), site, frame: site, item, project, caller: 'dev', fields: ['username', 'password'] })
  await chromeUse('outcome', { requestId, result })
  return got.values.password === 'synthetic-password'
}

if (check) {
  // Through the command line, as Shikigami does it.
  const keytomo = (...args) => {
    try { return JSON.parse(execFileSync(process.execPath, [join(root, 'cli/bwu.mjs'), 'grant', ...args, '--json'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })) }
    catch (e) { return { exit: e.status, said: e.stdout } }
  }
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const jwk = publicKey.export({ format: 'jwk' })
  const key = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64')
  const device = randomUUID(), letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const code = [...createHash('sha256').update('keytomo-phone-1\n' + key).digest().subarray(0, 12)].map(b => letters[b & 31]).join('').replace(/(.{4})(?=.)/g, '$1-')
  assert.equal(keytomo('pair', '--device', device, '--name', 'Dev phone', '--key', key).code, code)
  const answer = (request, choice, prefix = 'keytomo-answer-1') => keytomo('answer', request.requestId, '--choice', choice, '--device', device,
    '--signature', sign('sha256', [prefix, request.payload, choice, device].join('\n'), privateKey).toString('base64'))
  const asked = keytomo('request', '--site', site, '--item', item, '--project', 'shop', '--reason', 'try it')
  assert.deepEqual([asked.state, asked.kind, asked.phone], ['waiting', 'sign_in', true])
  assert.ok(answer(asked, 'always', 'shikigami sign-in 1').exit, 'another text must not count')
  assert.equal(answer(asked, 'always').state, 'allowed')
  assert.ok(answer(asked, 'always').exit, 'a signature counts once')
  assert.ok(await signIn('unknown', 'shop'))
  const retry = keytomo('request', '--site', site, '--item', item, '--project', 'shop')
  assert.equal(retry.kind, 'retry')
  assert.equal(answer(retry, 'retry').state, 'allowed')
  assert.ok(await signIn('signed_in', 'shop'))
  assert.equal(keytomo('request', '--site', site, '--item', item, '--project', 'shop').state, 'allowed')
  console.log('ok: paired, asked, allowed, held, tried again')
  process.exit()
}

console.log(`Ready. Use this KeyTomo with:

  export HOME=${home}
  node ${join(root, 'cli/bwu.mjs')} grant request --site ${site} --item ${item} --project shop --json

The app counts as locked, so only a paired phone can answer. Type here:
  in [project]     chrome-use signs in and it works
  hold [project]   it is not confirmed, so the next request is a retry
Ctrl-C ends it and deletes the folder.`)
for await (const line of createInterface({ input: process.stdin })) {
  const [word, project] = line.trim().split(/\s+/)
  if (word !== 'in' && word !== 'hold') continue
  try { await signIn(word === 'in' ? 'signed_in' : 'unknown', project); console.log('password handed over') } catch (e) { console.log(e.code, e.message) }
}
await new Promise(() => {})
