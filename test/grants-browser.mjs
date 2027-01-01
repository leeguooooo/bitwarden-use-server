// The Mac app's sign-in access screens against the real agent (its test build):
// synthetic vault, no keychain, no Touch ID. Needs macOS with Swift.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { ask } from '../cli/grants.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const home = mkdtempSync('/tmp/ktb-')
execFileSync('xcrun', ['swiftc', '-swift-version', '5', '-D', 'TESTING', 'macos/agent/Core.swift', 'macos/agent/main.swift', '-o', join(home, 'agent')], { cwd: new URL('../', import.meta.url) })
const agent = spawn(join(home, 'agent'), { env: { HOME: home, CFFIXED_USER_HOME: home } })
let prompts = ''
await new Promise(ok => agent.stdout.on('data', d => { prompts += d; if (prompts.includes('ready')) ok() }))
const to = name => message => ask({ v: 1, ...message }, { path: join(home, 'Library/Application Support/KeyTomo', name) })
const anyone = to('agent.sock'), chromeUse = to('browser.sock')
// The app keeps one connection; closing it means the vault is gone.
const { connect } = await import('node:net')
const line = connect(join(home, 'Library/Application Support/KeyTomo/app.sock'))
let queue = Promise.resolve()
const app = message => queue = queue.then(() => new Promise(ok => {
  let text = ''
  const more = d => { text += d; if (text.includes('\n')) { line.off('data', more); ok(text.trim()) } }
  line.on('data', more)
  line.write(message + '\n')
}))

const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN })
const { server, env, db } = fixture()
await new Promise(ok => server.listen(0, '127.0.0.1', ok))
const host = 'http://127.0.0.1:' + server.address().port
const email = 'grants-browser@example.org', pass = crypto.randomUUID(), secret = 'synthetic-' + crypto.randomUUID()
const v = new Vault(host)
const site = 'https://login.example.org'
try {
  await v.setup(email, pass, env.SETUP)
  await v.unlock(email, pass)
  await v.save({ type: 1, name: 'Example', login: { username: 'tester@example.org', password: secret, uris: [{ uri: site + '/start', match: null }] } })
  await v.save({ type: 1, name: 'Bank', login: { username: 'tester@example.org', password: secret, uris: [{ uri: 'https://www.paypal.com', match: null }] } })
  const item = (await v.list()).find(row => row.name === 'Example').id
  const page = await browser.newPage({ locale: process.env.GRANTS_LOCALE || 'en-US', viewport: { width: 900, height: 900 } })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.exposeFunction('agentLine', app)
  await page.addInitScript(() => {
    globalThis.__KEYTUFT_MAC__ = true
    globalThis.__TAURI_INTERNALS__ = { invoke: async (name, { message } = {}) => name === 'agent' ? globalThis.agentLine(message) : Promise.reject(Error(name)) }
  })
  // Only the address check differs from the app: this page is not tauri://.
  await page.route('**/biometric.js', async route => {
    const body = await (await route.fetch()).text()
    const changed = body.replace("['tauri://localhost/', 'tauri://localhost/index.html'].includes(location.href)", 'true')
    assert.notEqual(changed, body)
    await route.fulfill({ body: changed, contentType: 'text/javascript' })
  })
  await page.goto(host)
  await page.fill('#email', email)
  await page.fill('#pass', pass)
  await page.click('#submit')
  await page.waitForSelector('.storageAction')
  const shot = async name => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') }) }
  const until = async test => { for (let i = 0; i < 100; i++) { if (await test()) return; await new Promise(ok => setTimeout(ok, 100)) } assert.fail('timed out: ' + test) }
  await until(async () => (await anyone({ op: 'status' })).state === 'ready')

  // Asked for by a session, allowed on the Mac.
  const first = await anyone({ op: 'request', site, item, project: 'shop', reason: 'read <b>the invoice</b>' })
  await page.waitForSelector('#confirm[open]')
  // The vault locks by itself meanwhile: no answer, so it is asked again.
  await page.evaluate(() => dispatchEvent(new Event('keytomo:suspend')))
  await page.waitForSelector('#confirm[open]', { state: 'detached' })
  await until(async () => (await anyone({ op: 'status' })).state === 'locked')
  await new Promise(ok => setTimeout(ok, 500))
  await assert.rejects(anyone({ op: 'wait', requestId: first.requestId, timeout: 0 }), e => e.code === 'waiting')
  await page.fill('#pass', pass)
  await page.click('#submit')
  await page.waitForSelector('#confirm[open]')
  const words = await page.textContent('#explain')
  for (const part of [site, 'tester@example.org', 'shop', '<b>the invoice</b>']) assert.ok(words.includes(part), part)
  assert.equal(await page.locator('#explain b').count(), 0)
  assert.equal(await page.locator('#grantTerm option').count(), 3)
  await page.selectOption('#grantTerm', 'always')
  await shot('ask')
  await page.click('#yes')
  await until(async () => (await anyone({ op: 'list' })).grants.length === 1)
  const { grant } = await anyone({ op: 'wait', requestId: first.requestId, timeout: 1 })
  const fill = (values = {}) => chromeUse({ op: 'fill', requestId: crypto.randomUUID(), task: crypto.randomUUID(), site, frame: site, item, project: 'shop', fields: ['username', 'password'], ...values })
  const requestId = crypto.randomUUID()
  assert.equal((await fill({ requestId })).values.password, secret)

  // Not confirmed: on hold, and the Mac can say try again.
  await chromeUse({ op: 'outcome', requestId, result: 'unknown' })
  await anyone({ op: 'request', site, item, project: 'shop' })
  await page.waitForSelector('#confirm[open]')
  assert.equal(await page.isVisible('#grantTermLabel'), false)
  await shot('retry')
  await page.click('#yes')
  await until(async () => (await anyone({ op: 'list' })).grants[0].held === null)

  // A phone, and every login but the bank ready for it.
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' }), jwk = pair.publicKey.export({ format: 'jwk' })
  const key = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64'), device = crypto.randomUUID()
  await anyone({ op: 'pair', device, name: 'Test phone', key })
  await page.evaluate(() => document.querySelector('#grants').click())
  await page.waitForSelector('#grantDialog[open]')
  await page.waitForSelector('#grantPhone:not([hidden])')
  assert.match(await page.textContent('#grantDevices'), /Test phone/)
  await page.selectOption('#grantRule', 'chosen')
  assert.equal(await page.locator('#grantPick input').count(), 2)
  await page.selectOption('#grantRule', 'all')
  assert.equal(await page.isVisible('#grantPick'), false)
  await shot('phone')
  await page.click('#grantRuleSave')
  await until(async () => /banks|银行|銀行/.test(prompts))
  await until(() => page.isHidden('#grantRuleSave'))
  assert.equal(await page.inputValue('#grantRule'), 'all')
  await page.locator('#grantRows button').first().click()
  await until(async () => (await anyone({ op: 'list' })).grants.find(row => row.id === grant).state === 'revoked')
  await page.click('#grantClose')

  // Answered on the phone while the vault is open: no window, no prompt.
  const before = prompts.length
  const asked = await anyone({ op: 'request', site, item, project: 'blog' })
  await page.waitForSelector('#confirm[open]')
  const signature = sign('sha256', Buffer.from(['keytomo-answer-1', asked.payload, 'today', device].join('\n')), pair.privateKey).toString('base64')
  assert.equal((await anyone({ op: 'answer', requestId: asked.requestId, choice: 'today', device, signature })).state, 'allowed')
  assert.ok(!prompts.slice(before).includes('CONFIRM'))
  // The question on the Mac closes by itself once it was answered elsewhere.
  await page.waitForSelector('#confirm[open]', { state: 'detached' })
  assert.equal((await fill({ project: 'blog' })).values.password, secret)

  // A payment site: only once, and only from the open vault.
  const bankItem = (await v.list()).find(row => row.name === 'Bank').id
  await anyone({ op: 'request', site: 'https://www.paypal.com', item: bankItem })
  await page.waitForSelector('#confirm[open]')
  assert.equal(await page.locator('#grantTerm option').count(), 1)
  await page.click('#no')
  assert.deepEqual(errors, [])
  console.log('Sign-in access: ask, retry, phone, rule and revoke OK')
} finally {
  await browser.close()
  await v.lock()
  line.destroy()
  agent.kill()
  server.close()
  db.close()
  rmSync(home, { recursive: true, force: true })
}
