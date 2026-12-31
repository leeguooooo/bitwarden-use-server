import {fixture} from './local.mjs'
import {Vault} from '../ui/client.js'
import {once} from 'node:events'
import assert from 'node:assert/strict'
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN})
const {server,env,db}=fixture()
server.listen(0,'127.0.0.1')
await once(server,'listening')
const origin='http://127.0.0.1:'+server.address().port
const v=new Vault(origin,null),pass=crypto.randomUUID(),email='synthetic@example.invalid'
try {
  await v.setup(email,pass,env.SETUP)
  await v.unlock(email,pass)
  const receipt=await v.save({name:'Work site',favorite:true,type:1,
    login:{username:'Demo',password:crypto.randomUUID(),uris:[{uri:'https://example.test/'}]},
    fields:[{type:0,name:'KeyTomo Tag',value:'Work Areas/東京'}]})
  await v.storage().upload(receipt,new File(['fixture'],'quarterly report.pdf'))
  await v.save({name:'Other site',type:1,login:{username:'Demo',password:crypto.randomUUID(),
    uris:[{uri:'https://other.example.test/'}]}})
  await v.save({name:'Note',type:2,secureNote:{type:0},notes:'nonsearchable'})
  for(const [locale,width,heading] of [['zh-CN',320,'筛选与排序'],['en-US',1024,'Filter and sort'],['ja-JP',390,'絞り込みと並べ替え']]) {
    const page=await browser.newPage({locale,viewport:{width,height:600}})
    page.setDefaultTimeout(6000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.name))
    await page.goto(origin)
    await page.fill('#email',email)
    await page.fill('#pass',pass)
    await page.click('#submit')
    await page.waitForSelector('.row')
    const count=()=>page.locator('#rows .row').count()
    assert.equal(await count(),3)
    const field=name=>page.locator('#searchForm [name="'+name+'"]')
    await page.fill('#query','user:Demo -type:note')
    await page.click('#searchOptions')
    assert.equal(await page.textContent('#searchHeading'),heading)
    assert.equal(await field('user').inputValue(),'Demo')
    assert.equal(await field('rest').inputValue(),'-type:note')
    await page.locator('#searchPanel').evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
    assert.ok(await page.locator('#searchPanel').evaluate(el=>el.scrollWidth<=el.clientWidth+1 &&
      (innerWidth>520 || Math.abs(el.getBoundingClientRect().width-innerWidth)<2)))
    await field('site').fill('https://example.test/')
    assert.ok(await page.isDisabled('#applySearch'))
    await field('site').fill('example.test')
    await field('file').fill('quarterly report')
    await field('tag').selectOption('Work Areas')
    await field('favorite').check()
    await field('after').fill('2026-01-02')
    await field('before').fill('2026-01-01')
    assert.ok(await page.isDisabled('#applySearch'))
    await field('before').fill('2099-01-01')
    await field('after').fill('2000-01-01')
    await field('sort').selectOption('recent')
    await field('rest').focus()
    for (let step=0;step<14;step++) {
      await page.keyboard.press('Tab')
      assert.ok(await page.evaluate(()=>{
        const active=document.activeElement
        const rect=active.getBoundingClientRect()
        const top=document.querySelector('.searchTop').getBoundingClientRect().bottom
        const bottom=document.querySelector('.searchActions').getBoundingClientRect().top
        return active.closest('.searchFields') && rect.top>=top-1 && rect.bottom<=bottom+1
      }),locale+' keyboard focus '+step)
    }
    assert.match(await page.innerText('#searchTotal'),/^1\D/)
    await page.click('#applySearch')
    assert.equal(await count(),1)
    assert.equal(await page.locator('.row').getAttribute('data-id'),receipt.id)
    const original=await page.inputValue('#query')
    await page.click('#searchOptions')
    assert.equal(await field('file').inputValue(),'quarterly report')
    await page.click('#resetSearch')
    await page.click('#closeSearch')
    assert.equal(await page.inputValue('#query'),original)
    await page.click('#searchOptions')
    await page.click('#resetSearch')
    await page.click('#applySearch')
    assert.equal(await count(),3)
    await page.fill('#query','is:untagged')
    assert.equal(await count(),2)
    await page.click('#searchOptions')
    await field('title').fill('session-only-search')
    await page.evaluate(()=>document.querySelector('#lock').click())
    await page.waitForSelector('#searchPanel',{state:'hidden'})
    assert.equal(await field('title').inputValue(),'')
    assert.equal(await page.inputValue('#query'),'')
    assert.equal(await page.locator('#searchOptions.filtered').count(),0)
    assert.equal(await field('tag').locator('option').count(),0)
    assert.ok(!await page.evaluate(()=>JSON.stringify(localStorage).includes('session-only-search')))
    assert.deepEqual(errors,[])
    console.log('Search preview, selection, cancel and lock OK',locale,width)
    await page.close()
  }
} finally {
  await v.lock()
  server.close()
  db.close()
  await browser.close()
}
