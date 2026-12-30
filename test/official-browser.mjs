// BW_EXTENSION points to the extracted official bit-dist-chrome build.
// Set CHROME_BIN to Chrome for Testing and PLAYWRIGHT_MODULE to playwright-core/index.mjs.
import { createHash, X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import https from 'node:https'
import { fixture } from '../test/local.mjs'
import { Vault } from '../ui/client.js'
import assert from 'node:assert/strict'
const tmp = mkdtempSync('/tmp/bwu-tls-')
execFileSync(
  'openssl',
  [
    'req',
    '-x509',
    '-nodes',
    '-newkey',
    'rsa:2048',
    '-days',
    '1',
    '-subj',
    '/CN=127.0.0.1',
    '-addext',
    'subjectAltName=IP:127.0.0.1',
    '-keyout',
    tmp + '/key',
    '-out',
    tmp + '/cert',
  ],
  { stdio: 'ignore' },
)
const cert = readFileSync(tmp + '/cert'),
  key = readFileSync(tmp + '/key')
rmSync(tmp, { recursive: true })
const pin = createHash('sha256')
  .update(new X509Certificate(cert).publicKey.export({ format: 'der', type: 'spki' }))
  .digest('base64')
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const dir = realpathSync(process.env.BW_EXTENSION)
const id = createHash('sha256')
  .update(dir)
  .digest('hex')
  .slice(0, 32)
  .replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)))
// Use headed Chrome for Testing. HeadlessChrome 160 stalled during extension startup.
const context = await chromium.launchPersistentContext('', {
  executablePath: process.env.CHROME_BIN,
  headless: false,
  locale: 'en-US',
  args: [
    '--window-position=-2050,-2050',
    '--window-size=680,800',
    '--disable-gpu',
    '--renderer-process-limit=2',
    '--ignore-certificate-errors-spki-list=' + pin,
    '--disable-extensions-except=' + dir,
    '--load-extension=' + dir,
    '--no-first-run',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ],
})
const { server, env, db } = fixture()
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const tls = https.createServer({ key, cert }, server.listeners('request')[0])
await new Promise((resolve) => tls.listen(0, '127.0.0.1', resolve))
const origin = 'https://127.0.0.1:' + tls.address().port
const signal = process.env.WS_MODULE && (await (await import('./local-signalr.mjs')).bridge(tls, env, origin))
const v = new Vault('http://127.0.0.1:' + server.address().port)
const email = 'test@example.org',
  pass = 'fixture-' + crypto.randomUUID()
try {
  await v.setup(email, pass, env.SETUP)
  await v.unlock(email, pass)
  await v.save({
    type: 1,
    name: 'Local sample',
    login: { username: 'demo', password: 'synthetic', uris: [{ uri: 'https://example.test' }] },
  })

  const tab = context.pages()[0] || (await context.newPage())
  context.setDefaultTimeout(25000)
  // Wait until the extension has finished its first-install setup.
  if (context.pages().length === 1) await context.waitForEvent('page', { timeout: 12000 }).catch(() => {})
  tab.setDefaultTimeout(45000)
  if (!context.serviceWorkers().length) await context.waitForEvent('serviceworker')
  await tab.goto('chrome-extension://' + id + '/popup/index.html?uilocation=popout')
  const click = async (text) => {
    const locator = typeof text === 'string' ? tab.getByText(text, { exact: true }) : tab.getByText(text)
    if (process.env.TRACE) console.log('click', String(text))
    try {
      await locator.first().click({ timeout: 20000 })
    } catch (e) {
      console.error(
        'UI state',
        tab.url().split('?')[0],
        (await tab.locator('body').innerText()).slice(0, 100),
      )
      throw e
    }
  }
  await tab.bringToFront()
  const start = tab.getByText(/^\s*(登录|Log in)\s*$/i).first()
  await start.waitFor()
  await start.click()
  try {
    await tab.locator('#email').waitFor({ timeout: 3000 })
  } catch {
    await start.click()
  }
  await click('bitwarden.com')
  await click(/^\s*(自托管|Self-hosted)\s*$/i)
  await tab.fill('#self_hosted_env_settings_form_input_base_url', origin)
  await click(/^\s*(保存|Save)\s*$/i)
  await tab.locator('#self_hosted_env_settings_form_input_base_url').waitFor({ state: 'hidden' })
  await tab.fill('#email', email)
  await click(/^\s*(继续|Continue)\s*$/i)
  await tab.fill('#masterPassword', pass)
  await tab.press('#masterPassword', 'Enter')
  if (signal) {
    await tab.getByText('Local sample', { exact: true }).first().waitFor()
    console.log(
      'connected protocols',
      signal.getWebSockets().map((s) => s.data.protocol),
    )
    await v.save({ type: 1, name: 'Live change', login: { username: 'sync', password: 'synthetic' } })
    await tab.getByText('Live change', { exact: true }).first().waitFor({ timeout: 18000 })
    console.log('Official browser received a live update')
  }
  await click('Local sample')
  await click(/^\s*(编辑|Edit)\s*$/i)
  assert.equal(await tab.inputValue('input[formcontrolname="password"]'), 'synthetic')
  const username = tab.locator('input[formcontrolname="username"]')
  assert.equal(await username.inputValue(), 'demo')
  await username.fill('demo-updated')
  const saved = context.waitForEvent(
    'response',
    (r) => r.request().method() === 'PUT' && r.url().startsWith(origin + '/api/ciphers/'),
  )
  await click(/^\s*(保存|Save)\s*$/i)
  assert.equal((await saved).status(), 200)
  const item = (await v.list()).find((i) => i.name === 'Local sample')
  assert.equal(item.login.username, 'demo-updated')
  assert.equal(item.login.password, 'synthetic')
  assert.equal(item.login.uris[0]?.uri, 'https://example.test')
  console.log('Official Chrome extension login, sync, password decryption, edit and URI round-trip OK')
} finally {
  await context.close()
  await v.lock()
  tls.close()
  server.close()
  db.close()
}
