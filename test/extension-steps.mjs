// This test drives an installed extension on intercepted synthetic sites.
// Refuse interactive desktops and any existing browser profile.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { totp } from '../ui/totp.js'

// The keyboard path must never send keystrokes outside a hosted Linux VM.
// The headless path uses only the test browser launched here via its private pipe.
const headless=process.argv[2]==='--headless-action'
assert.equal(process.argv.length,headless?3:2)
if (!headless) {
  assert.equal(process.env.GITHUB_ACTIONS,'true')
  assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted')
  assert.equal(process.platform,'linux')
  assert.ok(process.env.DISPLAY && process.env.CHROME_BIN.startsWith(process.env.RUNNER_TEMP + '/'))
}
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE)
const dir=realpathSync('dist/extension')
const id=createHash('sha256').update(dir).digest('hex').slice(0,32)
  .replace(/./g, c=>String.fromCharCode(97+parseInt(c,16)))
const origin='https://login.example.test'
const context=await chromium.launchPersistentContext('',{
  executablePath:headless?chromium.executablePath():process.env.CHROME_BIN,headless:false,locale:'en-US',
  args:[...(headless?['--headless=new','--enable-unsafe-extension-debugging']:[]),
    '--disable-extensions-except='+dir,'--load-extension='+dir,'--disable-gpu','--no-first-run',
    '--host-resolver-rules=MAP * ~NOTFOUND','--window-size=1000,720'],
})
const seed='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
const synthetic={type:1,login:{username:'test-user',password:'example-only',totp:seed,uris:[{uri:origin,match:1}]}}
try {
  console.log('Installed extension browser',context.browser().version())
  const extension=await context.newPage()
  extension.setDefaultTimeout(6000)
  await extension.goto('chrome-extension://'+id+'/index.html')
  assert.deepEqual(await extension.evaluate(()=>chrome.runtime.getManifest().permissions),['activeTab','scripting'])
  const target=await context.newPage()
  await target.route('**/*',route=>{
    const parsed=new URL(route.request().url())
    const controls={
      '/user':'<input type=email autocomplete=username>',
      '/password':'<input type=password autocomplete=current-password>',
      '/checkout':'<input autocomplete="billing cc-number"><input autocomplete="cc-csc"><input autocomplete="shipping address-line1"><select autocomplete="billing cc-exp-month"><option value="">Month</option><option value="02">2</option></select>',
      '/otp':'<input type=tel maxlength=6 autocomplete=one-time-code>',
    }
    if (parsed.origin!==origin||!Object.hasOwn(controls,parsed.pathname)||route.request().method()!=='GET')
      return route.abort()
    return route.fulfill({contentType:'text/html',body:'<!doctype html><title>KeyTomo Step Fixture</title><form method=post>'+controls[parsed.pathname]+'</form>'})
  })
  await target.goto(origin+'/user')
  await target.bringToFront()
  const currentTab=()=>extension.evaluate(async()=> {
    const [tab]=await chrome.tabs.query({currentWindow:true,active:true})
    return {id:tab.id,url:tab.url}
  })
  const deniedBeforeGrant=await currentTab()
  assert.equal(deniedBeforeGrant.url,undefined,'activeTab must not be granted before invoking the action')
  const fill=async(mode,tab)=>extension.evaluate(async ({mode,tab,synthetic})=>{
    const {fillLogin}=await import('./extension.js')
    await fillLogin(chrome,tab,synthetic,()=>true,mode)
  },{mode,tab,synthetic})
  await assert.rejects(fill('username',{...deniedBeforeGrant,url:origin+'/user'}))
  assert.equal(await target.inputValue('input'),'')
  if (headless) {
    const session=await context.newCDPSession(target)
    const {targetInfo}=await session.send('Target.getTargetInfo')
    assert.equal(targetInfo.url,origin+'/user')
    assert.equal(targetInfo.type,'page')
    const browser=await context.browser().newBrowserCDPSession()
    const {targetInfos}=await browser.send('Target.getTargets',{filter:[{type:'tab'}]})
    const tabs=targetInfos.filter(info=>info.type==='tab' && info.url===targetInfo.url &&
      info.browserContextId===targetInfo.browserContextId)
    assert.equal(tabs.length,1)
    await browser.send('Extensions.triggerAction',{id,targetId:tabs[0].targetId})
    await extension.waitForFunction(async expected=>
      (await chrome.tabs.query({currentWindow:true,active:true}))[0]?.url===expected,origin+'/user')
    await browser.detach()
    await session.detach()
  } else {
    const key=(...args)=>execFileSync('xdotool',args,{encoding:'utf8',timeout:5000}).trim()
    const windowId=key('search','--onlyvisible','--name','KeyTomo Step Fixture').split('\n').at(-1)
    assert.match(windowId,/^\d+$/)
    key('windowfocus','--sync',windowId)
    key('key','--clearmodifiers','alt+shift+u')
    await extension.waitForFunction(async()=> (await chrome.runtime.getContexts({contextTypes:['POPUP']})).length===1)
    assert.equal((await currentTab()).url,origin+'/user')
    key('key','Escape')
    await extension.waitForFunction(async()=> (await chrome.runtime.getContexts({contextTypes:['POPUP']})).length===0)
  }
  // The action granted temporary access. Exercise the installed module in
  // the extension's own tab, with the real scripting API and a fresh tab lookup.
  const start=await currentTab()
  await fill('username',start)
  assert.equal(await target.inputValue('input'),'test-user')
  await target.goto(origin+'/password')
  await assert.rejects(fill('login',start))
  assert.equal(await target.inputValue('input'),'')
  await fill('login',await currentTab())
  assert.ok((await target.inputValue('input'))===synthetic.login.password)
  await target.goto(origin+'/otp')
  const expiring=await totp(seed)
  if (expiring.expires-Date.now()<3500) await new Promise(r=>setTimeout(r,3600))
  const expected=await totp(seed)
  await fill('otp',await currentTab())
  assert.ok((await target.inputValue('input'))===expected.code)
  if (headless || process.env.TEST_PERSONAL_FILL==='1') {
    await target.goto(origin+'/checkout')
    const prepare=async (item,key)=>extension.evaluateHandle(async ({item,key,tab})=>{
      const {preparePersonalFill}=await import('./extension.js')
      return preparePersonalFill(chrome,tab,item,key,()=>true)
    },{item,key,tab:await currentTab()})
    const card={type:3,card:{number:'synthetic-number',code:'excluded'}}
    const stale=await prepare(card,'number')
    await target.reload()
    await assert.rejects(stale.evaluate(permit=>permit.confirm()))
    const values=()=>target.locator('input').evaluateAll(inputs=>inputs.map(i=>i.value))
    assert.deepEqual(await values(),['','',''])
    const changed=await prepare(card,'number')
    await target.locator('input').first().evaluate(input=>input.setAttribute('autocomplete','shipping cc-number'))
    await assert.rejects(changed.evaluate(permit=>permit.confirm()))
    assert.deepEqual(await values(),['','',''])
    await target.locator('input').first().evaluate(input=>input.setAttribute('autocomplete','billing cc-number'))
    const number=await prepare(card,'number')
    assert.equal(await number.evaluate(permit=>permit.scope),'billing')
    await number.evaluate(permit=>permit.confirm())
    await assert.rejects(number.evaluate(permit=>permit.confirm()))
    assert.deepEqual(await values(),['synthetic-number','',''])
    const address=await prepare({type:4,identity:{address1:'sample-address',passportNumber:'excluded'}},'address1')
    assert.equal(await address.evaluate(permit=>permit.scope),'shipping')
    await address.evaluate(permit=>permit.confirm())
    assert.deepEqual(await values(),['synthetic-number','','sample-address'])
    const month=await prepare({type:3,card:{expMonth:'2'}},'expMonth')
    assert.equal(await month.evaluate(permit=>permit.scope),'billing')
    await month.evaluate(permit=>permit.confirm())
    assert.equal(await target.inputValue('select'),'02')
    await assert.rejects(month.evaluate(permit=>permit.confirm()))
    console.log('Installed extension filled only the approved expiry month dropdown')
    console.log('One-time permission and billing-to-shipping change rejection passed')
    console.log('Installed extension rejected a same-URL document replacement and isolated billing and shipping inputs')
  }
  await target.route('https://second.example.test/**',route=>route.fulfill({
    contentType:'text/html',body:'<form method=post><input autocomplete=username></form>'}))
  await target.goto('https://second.example.test/')
  assert.equal((await currentTab()).url,undefined)
  await assert.rejects(fill('username',start))
  assert.equal(await target.inputValue('input'),'')
  console.log(headless?'Headless extension action':'Keyboard shortcut',
    'activeTab grant and cross-origin retirement, three isolated inputs and stale URL rejection passed')
} finally { await context.close() }
