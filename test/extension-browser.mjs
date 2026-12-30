// Ephemeral Chromium, only synthetic HTML intercepted locally.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fillForm } from '../ui/extension.js'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN })
try {
  const page = await browser.newPage()
  const url = 'https://example.test/login'
  await page.route('**/*', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Test</title>' }),
  )
  await page.goto(url)
  const inject = async (html) => {
    await page.setContent(html)
    return page.evaluate(`(${fillForm.toString()})('${url}','alice','synthetic')`)
  }
  const inputs = '<input autocomplete=username><input type=password>'
  assert.ok(await inject('<form method=post>' + inputs + '</form>'))
  assert.equal(await page.locator('input').first().inputValue(), 'alice')
  assert.equal(await page.locator('input').last().inputValue(), 'synthetic')
  for (const html of [
    '<form method=get>' + inputs + '</form>',
    '<form method=post action="https://elsewhere.test">' + inputs + '</form>',
    '<form method=post>' + inputs + '<button formaction="https://elsewhere.test">Send</button></form>',
    '<form method=post>' + inputs + '<input type=password></form>',
    '<input type=password autocomplete=new-password>',
    '<div style="opacity:0">' + inputs + '</div>',
    '<form method=post><input oninput="this.form.action=\'https://elsewhere.test\'"><input type=password></form>',
  ]) {
    assert.equal(await inject(html), false, html)
    assert.equal(await page.locator('[type=password]').first().inputValue(), '')
  }
  console.log('Chromium synthetic form checks passed')
  // Exercise the popup with Chrome APIs stubbed, independently of a user profile.
  const popup = await browser.newPage({ locale:'zh-CN',viewport: { width: 400, height: 590 } })
  popup.setDefaultTimeout(2500)
  popup.on('pageerror', (e) => console.error(e.message))
  const manifest = JSON.parse(readFileSync('dist/extension/manifest.json', 'utf8'))
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting'])
  assert.equal(manifest.host_permissions, undefined)
  await popup.route('**/*', (r) => {
    const file = new URL(r.request().url()).pathname.slice(1)
    if (!/^[a-z0-9-]+\.(js|html|css|svg)$/.test(file)) return r.abort()
    let body = readFileSync('dist/extension/' + file, 'utf8')
    if (file === 'app.js') body = body.replace(/location\.protocol\s*===\s*['"]chrome-extension:['"]/, 'true')
    if (file === 'client.js')
      body = `export class Vault {
      origin='https://vault.test'
      async unlock(){}
      async list(){
        return ['alice','bob'].map(name=>({id:name,type:1,name:'Account',login:{
          username:name,password:'fake-'+name,uris:[{uri:'https://example.test/'}]}}))
      }
      lock(){}
    }`
    const contentType = { js: 'text/javascript', html: 'text/html', css: 'text/css', svg: 'image/svg+xml' }[
      file.split('.')[1]
    ]
    return r.fulfill({
      body,
      contentType,
      headers: { 'content-security-policy': manifest.content_security_policy.extension_pages },
    })
  })
  await popup.addInitScript((url) => {
    const tab = { id: 8, url }
    window.close = () => {}
    window.calls = []
    window.chrome ??= {}
    window.chrome.tabs = { query: async () => [tab] }
    window.chrome.scripting = {
      executeScript: async (req) => {
        window.calls.push(req.args || [])
        return [{ frameId: 0, documentId: 'd1', result: req.args ? true : url }]
      },
    }
  }, url)
  await popup.goto('https://popup.test/index.html')
  await popup.fill('#server', 'https://vault.test')
  await popup.fill('#email', 'test@example.test')
  await popup.fill('#pass', 'synthetic')
  await popup.click('#submit')
  await popup.waitForSelector('.row,#message:not([hidden])')
  assert.equal(await popup.locator('#message').textContent(), '')
  await popup.locator('.row').filter({ hasText: 'bob' }).click()
  await popup.evaluate(() => document.querySelector('#detail button.primary').click())
  assert.deepEqual(await popup.evaluate(() => window.calls), [])
  await popup.click('#detail button.primary')
  await popup.waitForFunction(() => window.calls.length === 2)
  assert.deepEqual(await popup.evaluate(() => window.calls), [[], [url, 'bob', 'fake-bob']])
  await popup.click('#settings')
  await popup.click('#pinProfile')
  await popup.waitForFunction(() => document.querySelector('#profileSelect').options.length === 2)
  await popup.click('#dismiss')
  await popup.click('#lock')
  await popup.fill('#server','https://other.test')
  await popup.fill('#email','another@example.org')
  await popup.fill('#pass','must-not-cross-profiles')
  await popup.selectOption('#profileSelect','0')
  assert.equal(await popup.inputValue('#pass'),'')
  assert.equal(await popup.inputValue('#server'),'https://vault.test')
  assert.equal(await popup.inputValue('#email'),'test@example.test')
  assert.equal(await popup.textContent('#detail'),'')
  assert.equal(await popup.textContent('#rows'),'')
  console.log('Mock popup selected account, explicit click and profile switch passed')
} finally {
  await browser.close()
}
