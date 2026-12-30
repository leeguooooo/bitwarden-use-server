// Loopback UI, real in-memory security route, no external delivery receiver.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const browser = await chromium.launch({executablePath:process.env.CHROME_BIN})
const {server,db,env} = fixture()
env.KEYTOMO_RECOVERY_PREVIEW = '1'
server.listen(0,'127.0.0.1')
await once(server,'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const owner = new Vault(origin,null)
const email = 'alerts@example.invalid', password = crypto.randomUUID()
const id = () => crypto.randomUUID().replaceAll('-','')
const event = (kind,delivery) => ({id:id(),kind,delivery,at:Date.now()})
let stage = 'fixture', errors = 0

async function createPage(popup = false) {
  const page = await browser.newPage({locale:'en-US', viewport:{width:popup ? 396 : 1120,height:740}})
  page.setDefaultTimeout(10000)
  page.on('pageerror',()=>errors++)
  await page.route(url => url.origin !== origin && /^https?:$/.test(url.protocol), route => route.abort())
  if (popup) {
    const source = readFileSync(new URL('../ui/app.js',import.meta.url),'utf8')
    const body = source.replace(/^const extension = .+$/m,
      line => line.replaceAll('location.protocol', "'chrome-extension:'"))
    assert.ok(source !== body)
    await page.route(origin+'/app.js',route => route.fulfill({contentType:'text/javascript',body}))
  }
  await page.addInitScript(popup => {
    if (popup) {
      window.chrome ??= {}
      window.chrome.tabs = {query:async()=>[]}
    }
    // Trigger just the app's existing session timer without a minute-long sleep.
    const schedule = window.setTimeout.bind(window)
    window.setTimeout = (callback, delay, ...args) => {
      if (delay === 60000 && callback.name === 'check') window.runSessionCheck = callback
      return schedule(callback,delay,...args)
    }
    const send = window.fetch.bind(window)
    window.securityReads = 0
    window.fetch = async (input,init) => {
      if (new URL(input,location.href).pathname !== '/v1/security') return send(input,init)
      window.securityReads++
      const response = await send(input,init)
      if (!window.overrideAlerts && !window.holdResponse) return response
      const data = await response.json()
      if (window.overrideAlerts) data.recoveryAlerts = window.overrideAlerts
      if (window.holdResponse) {
        window.holdResponse = false
        await new Promise(resolve => { window.releaseSecurity = resolve })
      }
      return Response.json(data)
    }
  },popup)
  await page.goto(origin)
  return page
}
async function login(page, offline = false) {
  await page.fill('#email',email)
  await page.fill('#pass',password)
  await page.click(offline ? '#offline' : '#submit')
  await page.locator('#rows .row').waitFor()
}
async function lock(page) {
  await page.click('#lock')
  await page.locator('#auth').waitFor()
  assert.ok(await page.isHidden('#recoveryNotice'))
  assert.equal(await page.textContent('#recoveryLatest'),'')
  assert.equal(await page.locator('#recoveryEvents').count(),0)
}
async function poll(page) {
  await page.evaluate(()=>window.runSessionCheck())
}
async function release(page) {
  await page.evaluate(async()=>{
    window.releaseSecurity()
    await new Promise(resolve => requestAnimationFrame(()=>requestAnimationFrame(resolve)))
  })
}
try {
  await owner.setup(email,password,env.SETUP)
  await owner.unlock(email,password)
  await owner.save({type:2,name:'Test note',notes:crypto.randomUUID(),secureNote:{type:0}})
  const ownerId = db.prepare('SELECT id FROM owner').get().id
  const insert = db.prepare('INSERT INTO recovery_alerts(event_id,owner_id,kind,occurred_at) VALUES(?,?,?,?)')
  const add = kind => insert.run(id(),ownerId,kind,Date.now())
  add('enabled')
  const page = await createPage()
  stage = 'slow login poll must not block unlock or overwrite a fresh result'
  await page.evaluate(()=>{window.holdResponse = true})
  await login(page)
  await page.waitForFunction(()=>!!window.releaseSecurity)
  add('replaced')
  await poll(page)
  await page.locator('#recoveryLatest').filter({hasText:'Recovery file replaced'}).waitFor()
  await release(page)
  assert.match(await page.innerText('#recoveryLatest'),/Recovery file replaced/)
  await page.click('#recoveryReview')
  const list = page.locator('#recoveryEvents li')
  await list.first().waitFor()
  assert.equal(await list.count(),2)
  assert.match(await page.innerText('#recoveryEvents'),/without receipts across all records \(2\)/)
  assert.match(await list.first().innerText(),/Delivery not configured/)
  assert.match(await list.last().innerText(),/Recovery file enabled/)
  assert.match(await page.innerText('#recoveryEvents'),/Revoke all links and sessions/)
  await page.keyboard.press('Escape')

  stage = 'all event and delivery labels, no server copy'
  const samples = [
    event('recovered','delivered'), event('authorized','pending'), event('invalidated','failed'),
    event('revoked','unconfigured'), event('enabled','unconfigured'), event('replaced','delivered'),
  ]
  const marker = 'unexpected-' + crypto.randomUUID()
  await page.evaluate(rows=>{window.overrideAlerts = rows},samples.map(row=>({...row,message:marker})))
  await poll(page)
  await page.locator('#recoveryLatest').filter({hasText:'Vault recovered'}).waitFor()
  await page.click('#settings')
  await page.getByRole('button',{name:'Account security',exact:true}).click()
  await list.first().waitFor()
  assert.equal(await list.count(),6)
  const text = await page.innerText('#recoveryEvents')
  for (const label of ['Vault recovery authorized','Recovery file invalidated','Recovery file revoked',
    'Delivered','Delivery pending','Delivery failed','Delivery not configured','does not confirm you read it'])
    assert.ok(text.includes(label))
  assert.ok(!text.includes(marker) && samples.every(row=>!text.includes(row.id)))
  await page.keyboard.press('Escape')

  stage = 'malformed event and delayed response after locking'
  await page.evaluate(rows=>{window.overrideAlerts = rows},[{...samples[0],kind:marker}])
  await poll(page)
  await page.locator('#recoveryLatest').filter({hasText:'Could not verify'}).waitFor()
  assert.ok(!(await page.content()).includes(marker))
  await page.evaluate(()=>{window.overrideAlerts=null;window.releaseSecurity=null;window.holdResponse=true})
  await poll(page)
  await page.waitForFunction(()=>!!window.releaseSecurity)
  await lock(page)
  await release(page)
  assert.equal(await page.textContent('#recoveryLatest'),'')

  stage = 'optional field absent, offline no security requests'
  env.KEYTOMO_RECOVERY_PREVIEW = '0'
  await login(page)
  await page.click('#settings')
  await page.click('#cache')
  await page.locator('#message').filter({hasText:'Encrypted read-only snapshot saved.'}).waitFor()
  assert.ok(await page.isHidden('#recoveryNotice'))
  await lock(page)
  const reads = await page.evaluate(()=>window.securityReads)
  await page.context().setOffline(true)
  await login(page,true)
  await poll(page) // callback retained from the previous online session
  assert.equal(await page.evaluate(()=>window.securityReads),reads)
  assert.ok(await page.isHidden('#recoveryNotice'))
  await page.close()

  stage = 'popup rejects alternate loopback spelling, accepts exact host'
  env.KEYTOMO_RECOVERY_PREVIEW = '1'
  const popup = await createPage(true)
  await popup.fill('#server',origin.replace('127.0.0.1','127.1'))
  await login(popup)
  await poll(popup)
  assert.equal(await popup.evaluate(()=>window.securityReads),0)
  await lock(popup)
  await popup.fill('#server',origin)
  await login(popup)
  await popup.locator('#recoveryLatest').filter({hasText:'Recovery file replaced'}).waitFor()
  assert.ok(await popup.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await lock(popup)
  assert.equal(errors,0)
  console.log('Recovery alerts: loopback Web and popup fixture, timing, delivery, malformed, offline and lock passed')
} catch {
  console.error('Recovery alert regression failed at',stage)
  process.exitCode = 1
} finally {
  await browser.close()
  await owner.lock()
  server.close()
  db.close()
}
