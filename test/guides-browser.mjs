// Synthetic vault only; restrict all browser HTTP requests to loopback.
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {fixture} from './local.mjs'
import {messages} from '../ui/messages.js'
import {Vault} from '../ui/client.js'

const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN})
const {db,server,env}=fixture()
server.listen(0,'127.0.0.1')
await once(server,'listening')
const host='http://127.0.0.1:'+server.address().port
const owner=new Vault(host,null)
const pass=crypto.randomUUID(), email='guide@example.invalid'
let stage='setup', outside=0
try {
  await owner.setup(email,pass,env.SETUP)
  await owner.unlock(email,pass)
  const password='aB21'.repeat(4), marker=crypto.randomUUID()
  await owner.save({name:'Guide fixture',type:1,login:{
    username:marker,password,uris:[{uri:'https://github.com/login?next='+marker}]}})
  await owner.save({name:'Unrelated',type:1,passwordHistory:[{password,lastUsedDate:new Date(0).toISOString()}],login:{password:crypto.randomUUID(),uris:[{uri:'https://github.com.example.invalid'}]}})
  for (const locale of ['en-US','zh-CN','ja-JP']) {
    stage=locale
    const context=await browser.newContext({locale,viewport:{width:375,height:790}})
    // A private clipboard double avoids replacing another application's clipboard.
    await context.addInitScript(()=>{
      let contents=''
      Object.defineProperty(navigator,'clipboard',{value:{
        readText:async()=>contents,writeText:async value=>{contents=value},
      }})
    })
    const page=await context.newPage()
    page.setDefaultTimeout(8000)
    await page.route(url=>/^https?:$/.test(url.protocol) && url.origin!==host,route=>{
      outside++
      return route.abort()
    })
    await page.goto(host)
    await page.fill('#email',email)
    await page.fill('#pass',pass)
    await page.click('#submit')
    await page.waitForSelector('.row')
    await page.click('#settings')
    await page.click('#guides')
    assert.equal(await page.locator('.guideLine').count(),2)
    assert.equal(await page.locator('#guideRows h3').count(),1)
    const content=await page.textContent('#guideDialog')
    assert.ok(![password,marker,'Unrelated'].some(value=>content.includes(value)))
    assert.ok(await page.locator('#guideDialog').evaluate(e=>e.scrollWidth<=e.clientWidth))
    const link=page.locator('.guideLine button').first()
    await page.evaluate(()=>navigator.clipboard.writeText('unchanged'))
    await link.evaluate(button=>button.click())
    assert.ok(await page.evaluate(async()=>await navigator.clipboard.readText()==='unchanged'))
    await link.click()
    await page.waitForFunction(async()=>await navigator.clipboard.readText()==='https://docs.github.com/en/authentication/authenticating-with-a-passkey/managing-your-passkeys')
    await page.click('#guideRows section > button')
    await page.waitForSelector('#detail h2:has-text("Guide fixture")')
    stage=locale+' review'
    const detail=await page.innerText('#detail')
    const lang=['zh-CN','en-US','ja-JP'].indexOf(locale)
    for (const key of ['patternWarning','historicalWarning']) assert.ok(detail.includes(messages[key][lang]))
    assert.ok(!detail.includes(password))
    assert.equal(await page.textContent('[data-filter="alerts"] .badge'),'1')
    await page.click('#lock')
    assert.equal(await page.textContent('#detail'),'')
    assert.equal(await page.textContent('#guideRows'),'')
    await context.close()
  }
  assert.equal(outside,0)
  console.log('Three locales, local password alerts, guide selection, trusted copy and no external HTTP requests verified')
} catch {
  console.error('Local guide regression failed at',stage)
  process.exitCode=1
} finally {
  await browser.close()
  await owner.lock()
  server.close()
  db.close()
}
