// One engine and one private loopback vault per invocation. Never record traces,
// screenshots, authentication responses or Playwright's value-bearing call log.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'

const engine = process.argv[2]
if (!['chromium', 'firefox', 'webkit'].includes(engine))
  throw Error('Usage: node test/cross-browser.mjs chromium|firefox|webkit')
const playwright = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const { server, db, env } = fixture()
const profile = await mkdtemp(join(tmpdir(), 'keytomo-web-'))
const email = 'browser@example.invalid'
const pass = crypto.randomUUID()
const title = 'Entry-' + crypto.randomUUID()
const username = 'User-' + crypto.randomUUID()
const secret = 'Secret-' + crypto.randomUUID()
const markers = [pass, title, username, secret]
let context, stage = 'start fixture', pageErrors = 0, exposed = false, offline = false, apiCalls = 0

async function disconnect() {
  if (!server.listening) return
  const stopped = once(server, 'close')
  server.close()
  server.closeAllConnections()
  await stopped
}

async function checkStorage(page, snapshot) {
  // Return a boolean only. Never include storage contents in a failed assertion.
  assert.ok(await page.evaluate(async ({ markers, snapshot }) => {
    const clean = text => markers.every(value => !text.includes(value))
    if (!clean(JSON.stringify([localStorage, sessionStorage, document.cookie]))) return false
    const keys = Object.keys(localStorage).filter(key => key.startsWith('bwu:offline:v1:'))
    if (keys.length !== Number(snapshot)) return false
    if (snapshot && !/^[A-Za-z0-9+/]{16}\.[A-Za-z0-9+/]+=*$/.test(localStorage.getItem(keys[0])))
      return false
    const shell = new Set()
    for (const key of await caches.keys()) {
      const cache = await caches.open(key)
      for (const request of await cache.keys()) {
        const url = new URL(request.url)
        if (url.origin !== location.origin || url.search || request.method !== 'GET' ||
            request.headers.has('authorization') || !/^\/(?:[\w-]+\.(?:css|svg|js))?$/.test(url.pathname))
          return false
        const response = await cache.match(request)
        if (!response?.ok || !clean(await response.text())) return false
        shell.add(url.pathname)
      }
    }
    return !snapshot || ['/', '/app.js', '/offline.js'].every(path => shell.has(path))
  }, { markers, snapshot }))
}

async function checkLocked(page) {
  await page.locator('#auth').waitFor()
  assert.ok(await page.evaluate(markers => {
    const visibleOrHidden = [document.documentElement.outerHTML,
      ...Array.from(document.querySelectorAll('input,textarea'), field => field.value)]
    return document.querySelector('#vault').hidden &&
      !document.querySelector('#rows').childElementCount &&
      !document.querySelector('#detail').childElementCount &&
      !document.querySelector('#pass').value &&
      markers.every(value => visibleOrHidden.every(text => !text.includes(value)))
  }, markers))
}

async function readEntry(page) {
  await page.locator('#rows .row').click()
  await page.locator('#detail .masked').waitFor()
  const body = await page.locator('#detail').innerText()
  assert.ok(body.includes(title) && body.includes(username) && !body.includes(secret))
  await page.getByRole('button', { name: 'Show Password', exact: true }).click()
  assert.ok((await page.locator('#detail').innerText()).includes(secret))
}

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  await new Vault(origin).setup(email, pass, env.SETUP)

  // A disposable persistent profile allows service workers outside private mode.
  stage = 'launch isolated profile'
  context = await playwright[engine].launchPersistentContext(profile, {
    headless: true, locale: 'en-US', viewport: { width: 1160, height: 800 },
  })
  context.setDefaultTimeout(20_000)
  await context.route(url => /^https?:$/.test(url.protocol) && url.origin !== origin, route => route.abort())
  context.on('request', request => {
    const url = new URL(request.url())
    if (offline && /^\/(?:api|identity|v1)\//.test(url.pathname) && url.pathname !== '/v1/info') apiCalls++
    if (markers.some(value => url.href.includes(value) || request.postData()?.includes(value))) exposed = true
  })
  context.on('console', message => {
    if (markers.some(value => message.text().includes(value))) exposed = true
  })
  const online = context.pages()[0] || await context.newPage()
  online.on('pageerror', () => pageErrors++)
  stage = 'online login'
  await online.goto(origin)
  await online.fill('#email', email)
  await online.fill('#pass', pass)
  await online.click('#submit')
  await online.locator('#add').waitFor()
  await checkStorage(online, false)

  stage = 'save and read encrypted login'
  await online.click('#add')
  await online.fill('#name', title)
  await online.fill('#user', username)
  await online.fill('#secret', secret)
  await online.fill('#uri', 'https://login.example.invalid/')
  await online.click('#edit .primary')
  await readEntry(online)
  const rows = db.prepare('SELECT body FROM entries').all()
  assert.equal(rows.length, 1)
  assert.ok(markers.every(value => !rows[0].body.includes(value)))

  stage = 'enable encrypted snapshot and wait for shell activation'
  await online.click('#settings')
  await online.click('#cache')
  await online.locator('#message').filter({ hasText: 'Encrypted read-only snapshot saved.' }).waitFor()
  await online.waitForFunction(() => navigator.serviceWorker?.controller?.state === 'activated')
  await checkStorage(online, true)

  stage = 'online lock'
  const logout = online.waitForResponse(response =>
    new URL(response.url()).pathname === '/v1/logout' && response.request().method() === 'POST')
  await online.click('#lock')
  await checkLocked(online)
  assert.ok((await logout).ok())

  // Close the origin, not just its API routes. A fresh tab must load the shell
  // without help from page memory, the prior DOM or a running fallback server.
  stage = 'open a fresh page with the origin stopped'
  await disconnect()
  offline = true
  stage = 'browser network emulation'
  if (process.env.MODE === 'loopback') {
    assert.notEqual(process.getuid(), 0)
    assert.deepEqual(Object.keys(networkInterfaces()), ['lo'])
    assert.equal(server.listening, false)
    console.log('Only loopback is available; the origin has been shut down')
  } else if (process.env.MODE === 'origin-stopped') {
    // macOS test runners cannot use Linux network namespaces. Confirm the
    // loopback service itself is gone, without browser network emulation.
    assert.equal(server.listening, false)
    await assert.rejects(fetch(origin, {signal:AbortSignal.timeout(3000)}),
      error => error?.cause?.code === 'ECONNREFUSED')
    console.log('Origin refused connections; browser emulation is off')
  } else {
    if (process.env.MODE && process.env.MODE !== 'offline') throw Error('Unknown offline test mode')
    await context.setOffline(true)
  }
  stage = 'create fresh tab'
  const cold = await context.newPage()
  cold.on('pageerror', () => pageErrors++)
  stage = 'close previous tab'
  await online.close()
  stage = 'navigate to stopped origin'
  const navigation = await cold.goto(origin)
  assert.ok(navigation?.ok())
  stage = 'wait for offline sign-in'
  await cold.locator('#offline').waitFor()
  stage = 'verify initial locked state'
  await checkLocked(cold)

  stage = 'reject incorrect offline password'
  await cold.fill('#pass', crypto.randomUUID())
  await cold.click('#offline')
  await cold.locator('#message').waitFor()
  await checkLocked(cold)

  stage = 'decrypt offline and enforce read-only view'
  await cold.fill('#pass', pass)
  await cold.click('#offline')
  await cold.locator('#network').filter({ hasText: 'Read-only' }).waitFor()
  await readEntry(cold)
  for (const selector of ['#add', '#refresh', '#import', '#restore', '#organizeTags', '#detail .editBtn'])
    assert.ok(await cold.isHidden(selector))
  await checkStorage(cold, true)

  stage = 'lock while the password is revealed'
  await cold.click('#lock')
  await checkLocked(cold)
  await checkStorage(cold, true)

  stage = 'save encrypted local draft with the origin stopped'
  const draft = 'draft-' + crypto.randomUUID()
  markers.push(draft)
  await cold.fill('#pass', pass)
  await cold.click('#offline')
  await cold.click('.draftEdit')
  await cold.fill('#notes',draft)
  await cold.click('#edit .primary')
  await cold.locator('#network').filter({hasText:'local drafts'}).waitFor()
  await checkStorage(cold,true)
  await cold.click('#lock')
  await checkLocked(cold)
  await cold.reload()
  stage = 'reopen local draft without mutating the snapshot'
  await cold.fill('#pass', pass)
  await cold.click('#offline')
  await cold.click('.draftEdit')
  assert.ok((await cold.inputValue('#notes'))===draft)
  await cold.click('#cancel')
  await cold.click('#settings')
  await cold.click('#draftReview')
  assert.ok(!(await cold.locator('#draftRows').textContent()).includes(draft))
  await cold.getByRole('button',{name:'Show draft values'}).click()
  await cold.waitForFunction(value=>document.querySelector('#draftRows pre')?.textContent.includes(value),draft)
  await cold.click('#draftClose')
  await cold.waitForFunction(()=>!document.querySelector('#draftRows').childElementCount)
  await cold.click('#settings')
  await cold.click('#draftReview')
  await cold.getByRole('button',{name:'Discard local draft'}).click()
  await cold.click('#yes')
  await cold.waitForFunction(()=>!Object.keys(localStorage).some(key=>key.startsWith('kt:drafts:')))
  await checkStorage(cold,true)
  stage = 'remove offline snapshot and verify lock'
  await cold.click('#settings')
  await cold.click('#cache')
  await checkLocked(cold)
  await checkStorage(cold, false)
  await cold.reload()
  await cold.locator('#submit').filter({ hasText: 'Unlock' }).waitFor()
  assert.ok(await cold.isHidden('#mode'))
  assert.ok(await cold.isHidden('#offline'))
  await checkLocked(cold)
  stage = 'check uncaught errors, plaintext markers and offline API attempts'
  assert.equal(pageErrors, 0)
  assert.equal(apiCalls, 0)
  assert.equal(exposed, false)
  console.log(engine, 'online login, encrypted save, offline reopen, wrong password, lock and removal passed')
} catch (error) {
  const reason = ['TimeoutError','AssertionError'].includes(error?.name) ? error.name
    : ['Internet connection appears to be offline','Could not connect','Load failed','Connection refused',
       'ERR_INTERNET_DISCONNECTED','NetworkError','NS_ERROR_OFFLINE','Target page','not supported',
       'WebKit encountered an internal error','Service Worker','cancelled','interrupted']
      .find(label => error?.message?.toLowerCase().includes(label.toLowerCase())) || 'other'
  const site = error?.stack?.match(/cross-browser[.]mjs:(\d+)/)?.[1] || '-'
  console.error(engine, 'failed at', stage, reason, 'line', site)
  process.exitCode = 1
} finally {
  try {
    await context?.close()
  } finally {
    await disconnect()
    db.close()
    await rm(profile, { recursive: true, force: true })
  }
}
