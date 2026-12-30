import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import assert from 'node:assert/strict'

const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN})
const {server,env,db}=fixture()
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const host='http://127.0.0.1:'+server.address().port
const email='share-browser@example.org', pass=crypto.randomUUID()
const v=new Vault(host)
try {
  await v.setup(email,pass,env.SETUP)
  await v.unlock(email,pass)
  await v.save({type:1,name:'Example',login:{username:'<img src=x onerror=bad()>',password:'unselected-fixture-pass'}})
  const owner=await browser.newPage({locale:'en-US'})
  owner.setDefaultTimeout(10000)
  await owner.goto(host)
  await owner.fill('#email',email)
  await owner.fill('#pass',pass)
  await owner.click('#submit')
  await owner.click('.storageAction')
  await owner.getByRole('button',{name:'Create share link',exact:true}).click()
  assert.equal(await owner.locator('.shareChoice input:checked').count(),0)
  await owner.locator('.shareChoice').filter({hasText:'Username'}).locator('input').check()
  await owner.click('#vaultTools form .primary')
  const url=await owner.inputValue('#vaultTools input[readonly]')
  const parsed=new URL(url)
  assert.equal(parsed.origin,host)
  assert.match(parsed.hash,/^#v1\.[a-f0-9]{64}\.[a-zA-Z0-9_-]{43}$/)
  const recipient=await browser.newPage({locale:'en-US'})
  recipient.setDefaultTimeout(10000)
  let claims=0
  const leaks=[]
  recipient.on('request',req=>{
    if (req.url().includes('/claim')) claims++
    if (req.url().includes(parsed.hash.slice(-43)) || req.headers().authorization ||
        (req.postData() || '').includes(parsed.hash.slice(-43))) leaks.push(true)
  })
  await recipient.goto(url)
  await recipient.waitForSelector('#claim')
  assert.equal(new URL(recipient.url()).hash,'')
  assert.equal(claims,0)
  assert.equal((await v.request('/v1/shares')).data[0].remainingViews,1)
  await recipient.click('#claim')
  await recipient.waitForSelector('dd')
  assert.equal(await recipient.textContent('dd'),'<img src=x onerror=bad()>')
  assert.equal(await recipient.locator('dl img').count(),0)
  assert.ok(!(await recipient.textContent('body')).includes('unselected-fixture-pass'))
  assert.equal(claims,1)
  assert.deepEqual(leaks,[])
  await recipient.click('#clear')
  assert.equal(await recipient.textContent('dl'),'')
  await recipient.goto(url)
  await recipient.click('#claim')
  await recipient.getByText('This link is invalid, expired or unavailable.').waitFor()
  assert.equal(await recipient.locator('dd').count(),0)
  console.log('Share UI: selected fields, one use, no automatic claim, clear and denied replay')
} finally {
  await browser.close()
  await v.lock()
  server.close()
  db.close()
}
