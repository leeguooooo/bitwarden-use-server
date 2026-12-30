// Use a disposable Chrome for Testing profile. No existing browser data.
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import assert from 'node:assert/strict'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const dir = realpathSync('dist/extension')
const id = createHash('sha256')
  .update(dir)
  .digest('hex')
  .slice(0, 32)
  .replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)))
const context = await chromium.launchPersistentContext('', {
  executablePath: process.env.CHROME_BIN,
  headless: false,
  args: ['--headless=new', '--disable-extensions-except=' + dir, '--load-extension=' + dir, '--no-first-run'],
})
const { server, env, db } = fixture()
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const host = 'http://127.0.0.1:' + server.address().port
const v = new Vault(host)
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
  const tab = await context.newPage()
  tab.setDefaultTimeout(6000)
  tab.on('pageerror', (error) => console.error(error.message))
  await tab.goto('chrome-extension://' + id + '/index.html')
  assert.equal(await tab.evaluate(() => chrome.runtime.getManifest().manifest_version), 3)
  await tab.fill('#server', host)
  await tab.fill('#email', email)
  await tab.fill('#pass', pass)
  await tab.click('#submit')
  await tab.click('.row')
  assert.equal(await tab.textContent('#detail h2'), 'Local sample')
  assert.equal(await tab.locator('#detail button.primary').count(), 0)
  await tab.click('#lock')
  assert.equal(await tab.textContent('#detail'), '')
  console.log('MV3 installed in fresh Chromium profile, logged in, read sample, locked')
} finally {
  await context.close()
  await v.lock()
  server.close()
  db.close()
}
