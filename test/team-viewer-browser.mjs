// Browser-only contract test. No service, real vault, external assets or saved browser profile.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const origin = 'https://viewer.test'
const url = origin + '/team'
const token = '1'.repeat(64)
const secret = 'A'.repeat(43)
const hash = ['#v1', crypto.randomUUID(), crypto.randomUUID(), token, secret].join('.')
const leak = (text) => text.includes(token) || text.includes(secret)
const source = (path) => readFileSync(new URL('../ui/' + path, import.meta.url), 'utf8')

// Hold individual promises entirely in page memory so tests can reverse the
// normal completion order. The mock never stores the credentials.
const client = `
const state = window.fixture = { calls: [], mode: 'default' }
const rows = [
  { id: crypto.randomUUID(), version: crypto.randomUUID(), vaultId: 'demo', environment: 'dev' },
  { id: crypto.randomUUID(), version: crypto.randomUUID(), vaultId: 'demo', environment: 'test' },
]
export function parseMemberLink(hash) {
  if (hash !== ${JSON.stringify(hash)}) return null
  const [,orgId,memberId,token,secret] = hash.split('.')
  return Object.freeze({ orgId, memberId, token, secret })
}
async function wait(origin, credentials, action) {
  if (origin !== location.origin || location.hash || location.search || !credentials.secret) throw Error()
  state.calls.push(action)
  if (state.mode === 'slow') {
    state.mode = 'default'
    await new Promise(resolve => { state.release = resolve })
    state.released = true
  } else if (state.mode === 'fail') throw Error(credentials.token + credentials.secret)
}
export async function memberResources(origin, credentials) {
  await wait(origin, credentials, 'list')
  return state.mode === 'empty' ? [] : rows
}
export async function memberRead(origin, credentials, resource) {
  if (!rows.includes(resource)) throw Error()
  await wait(origin, credentials, resource.environment)
  if (state.mode === 'echo') return [['name',credentials.secret]]
  return [['Demo', 'synthetic-' + resource.environment], ['Markup', '<img src="/unexpected" />']]
}
`
const assets = new Map([
  ['/team', ['text/html', source('team.html')]],
  ['/team.css', ['text/css', source('team.css')]],
  ['/mark.svg', ['image/svg+xml', source('mark.svg')]],
  ['/team-viewer.js', ['text/javascript', source('team-viewer.js')]],
  ['/team-client.js', ['text/javascript', client]],
])
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN })
try {
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 360, height: 760 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(8000)
  const violations = []
  const assetsRead = []
  page.on('pageerror', () => violations.push('page error'))
  page.on('console', (event) => {
    if (leak(event.text()) || event.text().includes('synthetic-')) violations.push('console exposure')
  })
  await page.route('**/*', async (route) => {
    const request = route.request()
    const target = new URL(request.url())
    const asset = assets.get(target.pathname)
    if (!asset || request.method() !== 'GET' || target.origin !== origin || target.search ||
        leak(JSON.stringify(request.headers())) || request.postData()) {
      violations.push('unexpected request')
      await route.abort()
      return
    }
    assetsRead.push(target.pathname)
    await route.fulfill({
      status: 200, contentType: asset[0] + '; charset=utf-8', body: asset[1],
      headers: {
        'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'",
      },
    })
  })
  await page.clock.install()
  const hidden = async () => {
    assert.equal(await page.locator('dd, dt, .reveal').count(), 0)
    assert.ok(!/synthetic-|src="\/unexpected"/.test(await page.content()))
  }
  const secure = async () => {
    assert.ok(page.url() === url)
    assert.ok(!leak(await page.content()))
    assert.ok(await page.evaluate(() => !localStorage.length && !sessionStorage.length && !history.state))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  }
  const ready = async () => {
    await page.locator('#connect').waitFor()
    await secure()
  }
  const reopen = async () => {
    await page.evaluate((hash) => { location.hash = hash }, hash)
    await ready()
  }
  const openList = async () => {
    await page.click('#connect')
    await page.locator('#resources li').first().waitFor()
  }
  const view = (i) => page.locator('.summary button').nth(i).click()
  const mode = (value) => page.evaluate((m) => {
    fixture.mode = m
    fixture.release = null
    fixture.released = false
  }, value)
  const release = async () => {
    await page.evaluate(() => fixture.release())
    await page.waitForFunction(() => fixture.released)
  }
  const closed = async () => {
    await page.locator('#welcome').waitFor()
    assert.equal(await page.locator('#resources li').count(), 0)
    assert.equal(await page.locator('#connect').isVisible(), false)
    await hidden()
    await secure()
  }

  await page.goto(url + hash)
  await ready()
  assert.ok(!assetsRead.includes('/team-client.js'))
  await page.evaluate(() => document.getElementById('connect').click())
  assert.ok(!assetsRead.includes('/team-client.js'))
  for (const [lang, text] of [['zh-CN', '连接'], ['ja', '接続する'], ['en', 'Connect']]) {
    await page.click('#languages [lang="' + lang + '"]')
    assert.equal(await page.textContent('#connect'), text)
    await secure()
  }
  await openList()
  await hidden()
  await secure()
  await page.evaluate(() => document.querySelector('.summary button').click())
  assert.deepEqual(await page.evaluate(() => fixture.calls), ['list'])
  await view(0)
  await page.locator('dd').first().waitFor()
  assert.deepEqual(await page.evaluate(() => fixture.calls), ['list', 'dev'])
  assert.equal(await page.locator('dd').first().textContent(), 'synthetic-dev')
  assert.equal(await page.locator('dd img').count(), 0)
  await secure()
  await page.clock.fastForward(30001)
  await hidden()
  await mode('slow')
  await view(0)
  await view(1)
  await page.locator('dd').first().waitFor()
  await release()
  assert.deepEqual(await page.locator('dd').allTextContents(), ['synthetic-test', '<img src="/unexpected" />'])
  await page.keyboard.press('Escape')
  await hidden()
  await mode('echo')
  await view(0)
  await page.getByText('Item unavailable.', { exact: false }).waitFor()
  await hidden()
  await secure()
  await mode('fail')
  await view(0)
  await page.getByText('Item unavailable.', { exact: false }).waitFor()
  await hidden()
  await secure()
  await mode('slow')
  await view(1)
  await page.click('#disconnect')
  await release()
  await closed()
  await reopen()
  await mode('slow')
  await page.click('#connect')
  await page.waitForFunction(() => !!fixture.release)
  await page.click('#cancel')
  await release()
  await closed()

  await page.setViewportSize({ width: 1100, height: 840 })
  for (const event of ['blur', 'visibilitychange', 'pagehide']) {
    await reopen()
    await openList()
    await view(0)
    await page.locator('.reveal').waitFor()
    await page.evaluate((event) => {
      if (event === 'visibilitychange') {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true })
        document.dispatchEvent(new Event(event))
        delete document.hidden
      } else window.dispatchEvent(new Event(event))
    }, event)
    await closed()
  }
  await reopen()
  await mode('empty')
  await page.click('#connect')
  await page.getByText('No items are shared with you.').waitFor()
  await page.click('#disconnect')
  await reopen()
  await mode('fail')
  await page.click('#connect')
  await page.getByText('Could not connect').waitFor()
  await closed()
  await page.reload()
  await page.getByText('Link unavailable').waitFor()
  await closed()
  await page.evaluate(() => { location.hash = '#v1.bad' })
  await ready()
  await page.click('#connect')
  await page.getByText('Link unavailable').waitFor()
  await closed()
  assert.deepEqual(violations, [])
  console.log('Team viewer: trusted actions, transient display, stale response guards, locale and cleanup OK')
} finally {
  await browser.close()
}
