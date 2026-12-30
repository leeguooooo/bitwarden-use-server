// Route all browser traffic to synthetic responses. Exercise the actual client
// and DOM, including transient credentials, without an account or live service.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const origin = 'https://tasks.invalid'
const uuid = () => crypto.randomUUID()
const orgId = uuid(), memberId = uuid(), token = '1'.repeat(64), secret = 'A'.repeat(43)
const link = ['#v1',orgId,memberId,token,secret].join('.')
const marker = 'not-for-display'
const assets = new Map([
  ['/team','text/html'], ['/team.css','text/css'], ['/mark.svg','image/svg+xml'],
  ['/team-client.js','text/javascript'], ['/team-viewer.js','text/javascript'], ['/crypto.js','text/javascript'],
])
function sample(overrides = {}) {
  return {
    id:uuid(), memberId, resourceId:uuid(), version:uuid(), vaultId:'delivery', environment:'testing',
    action:'prepare-report', state:'ready', createdAt:Date.now(), expiresAt:Date.now()+3600000,
    requestedAt:null, claimedAt:null, finishedAt:null, ...overrides,
  }
}
let task = sample(), resources = [], mode = 'normal', lists = 0, posts = 0, violations = 0
let release, held, stage = 'bootstrap'
const browser = await chromium.launch({executablePath:process.env.CHROME_BIN})
try {
  const page = await browser.newPage({locale:'en-US',viewport:{width:350,height:750},serviceWorkers:'block'})
  page.setDefaultTimeout(8000)
  page.on('pageerror',()=>violations++)
  const leak = text => [token,secret,marker].some(value=>text.includes(value))
  page.on('console',msg=>{ if (leak(msg.text())) violations++ })
  await page.route('**/*',async route=>{
    const req=route.request()
    const url=new URL(req.url())
    const deny=()=>{violations++; return route.abort()}
    if (url.origin!==origin || url.search || url.hash || leak(req.url()) || req.postData()) return deny()
    if (assets.has(url.pathname)) {
      if (req.method()!=='GET' || leak(JSON.stringify(req.headers()))) return deny()
      const file=url.pathname==='/team' ? 'team.html' : url.pathname.slice(1)
      return route.fulfill({status:200,body:readFileSync(new URL('../ui/'+file,import.meta.url)),
        contentType:assets.get(url.pathname)+'; charset=utf-8',headers:{'referrer-policy':'no-referrer'}})
    }
    if (req.headers().authorization!=='Team '+token || req.headers().cookie || req.headers().referer) return deny()
    if (req.method()==='GET' && url.pathname==='/v1/member')
      return route.fulfill({json:{orgId,memberId,resources}})
    if (req.method()==='GET' && url.pathname==='/v1/member/tasks') {
      lists++
      const entry=task
      if (mode==='old') return route.fulfill({status:404,json:{}})
      if (mode==='revoked') return route.fulfill({status:401,json:{}})
      if (mode==='slow') await new Promise(resolve=>{release=resolve;held()})
      const tasks=mode==='empty' ? [] : mode==='duplicate' ? [entry,entry] : [entry]
      return route.fulfill({json:{orgId,memberId,tasks}})
    }
    if (req.method()!=='POST' || url.pathname!=='/v1/member/tasks/'+task.id+'/request' ||
        req.headers()['if-match']!==task.version || req.postDataBuffer()?.length) return deny()
    posts++
    if (mode==='lost') return route.abort('failed')
    if (mode==='conflict') return route.fulfill({status:409,json:{}})
    if (mode==='revoked') return route.fulfill({status:401,json:{}})
    if (mode==='slowPost') await new Promise(resolve=>{release=resolve;held()})
    return route.fulfill({json:{ok:true}})
  })
  await page.clock.install()
  const reconnect=async()=>{
    await page.evaluate(hash=>{location.hash=hash},link)
    await page.click('#connect')
    await page.locator('#loadTasks').waitFor()
  }
  const safe=async()=>{
    assert.equal(page.url(),origin+'/team')
    assert.ok(!leak(await page.content()))
    assert.ok(await page.evaluate(()=>!localStorage.length && !sessionStorage.length && !history.state))
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  }
  const refresh=async()=>{
    await page.click('#loadTasks')
    await page.locator('#loadTasks:enabled').waitFor()
  }
  const confirm=async()=>{
    await page.click('#tasks button')
    await page.locator('#taskConfirm[open]').waitFor()
    assert.ok((await page.innerText('#taskSummary')).includes(task.action))
    assert.ok(await page.evaluate(()=>document.activeElement.id==='taskCancel'))
  }
  const status=async text=>page.locator('#taskStatus').filter({hasText:text}).waitFor()
  const closed=async()=>{
    await page.locator('#welcome').waitFor()
    assert.equal(await page.textContent('#taskSummary'),'')
    assert.equal(await page.locator('#tasks li,#resources li,#taskConfirm[open]').count(),0)
    await safe()
  }
  await page.goto(origin+'/team'+link)
  await page.click('#connect')
  await page.locator('#loadTasks').waitFor()
  await page.evaluate(()=>document.getElementById('loadTasks').click())
  assert.equal(lists,0)
  stage='manual loading, language, confirmation, cancel'
  await refresh()
  for (const [lang,label] of [['zh-CN','核对申请'],['ja','申請内容を確認'],['en','Review request']]) {
    await page.click('#languages [lang="'+lang+'"]')
    assert.equal(await page.innerText('#tasks button'),label)
    await safe()
  }
  assert.equal(lists,1)
  await page.evaluate(()=>document.querySelector('#tasks button').click())
  assert.ok(!await page.isVisible('#taskConfirm'))
  await confirm()
  await page.evaluate(()=>document.getElementById('taskSubmit').click())
  await page.click('#taskCancel')
  await confirm()
  await page.keyboard.press('Escape')
  assert.equal(posts,0)
  assert.ok(await page.isVisible('#access'))
  await confirm()
  await page.click('#taskSubmit')
  await status('Request submitted')
  assert.equal(posts,1)
  assert.equal(lists,1)
  assert.equal(await page.textContent('#taskSummary'),'')
  task={...task,state:'requested',requestedAt:Date.now()}
  await refresh()
  assert.match(await page.innerText('#tasks'),/Awaiting approval/)
  assert.equal(await page.locator('#tasks button').count(),0)

  stage='lost response, stale version, no replay'
  mode='lost'
  task=sample()
  await refresh()
  await confirm()
  await page.click('#taskSubmit')
  await status('unconfirmed')
  mode='normal'
  await refresh()
  assert.equal(await page.locator('#tasks button').count(),0)
  assert.equal(posts,2)
  task=sample()
  mode='conflict'
  await refresh()
  await confirm()
  await page.click('#taskSubmit')
  await status('changed')
  assert.equal(posts,3)

  stage='expiry, malformed rows, old server'
  mode='normal'
  task=sample({expiresAt:Date.now()+10000})
  await refresh()
  await confirm()
  await page.clock.fastForward(15000)
  assert.equal(await page.textContent('#taskSummary'),'')
  assert.ok(!await page.isVisible('#taskConfirm'))
  assert.equal(await page.innerText('#tasks'),'Expired')
  for (const bad of [{output:marker},{memberId:uuid()},{action:'not allowed'},{action:'A'},
    {vaultId:token},{version:'bad'},{requestedAt:Date.now()},{state:'unexpected'}]) {
    task=sample(bad)
    await refresh()
    await status('Could not check')
    assert.equal(await page.locator('#tasks li').count(),0)
    await safe()
  }
  mode='duplicate'
  task=sample()
  await refresh()
  await status('Could not check')
  mode='empty'
  await refresh()
  await status('No tasks')
  mode='old'
  await refresh()
  await status('unavailable')
  assert.ok(await page.isVisible('#access'))

  stage='ignore delayed replies after disconnect and revoke'
  for (const slow of ['slow','slowPost']) {
    release=null
    mode=slow
    const arrived=new Promise(resolve=>{held=resolve})
    if (slow==='slowPost') {
      await refresh()
      await confirm()
    }
    const response=page.waitForResponse(res=>res.url().includes('/v1/member/tasks'))
    await page.click(slow==='slowPost' ? '#taskSubmit' : '#loadTasks')
    await Promise.race([arrived,response.then(()=>{throw Error('missing barrier')})])
    await page.click('#disconnect')
    await closed()
    assert.equal(typeof release,'function')
    release()
    await (await response).finished()
    await closed()
    mode='normal'
    task=sample()
    await reconnect()
  }
  mode='revoked'
  await page.click('#loadTasks')
  await closed()
  assert.equal(posts,4)
  assert.equal(violations,0)
  console.log('Member tasks: exact request, explicit consent, expiry, lost replies, disconnect and revocation passed')
} catch {
  console.error('Member task browser check failed at',stage)
  process.exitCode=1
} finally {
  release?.()
  await browser.close()
}
