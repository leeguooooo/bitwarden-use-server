// An isolated personal vault, synthetic affiliations and inert machine records.
// Only metadata and revocation go through the owner page. Nothing is executed.
import { strict as assert } from 'node:assert'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'

const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN})
const {server,db,env}=fixture()
server.listen(0,'127.0.0.1')
await once(server,'listening')
const origin='http://127.0.0.1:'+server.address().port
const owner=new Vault(origin,null)
const email='schedules@example.invalid', password=randomUUID()
const path='/v1/team/machines'
let stage='synthetic seed', release
try {
  await owner.setup(email,password,env.SETUP)
  await owner.unlock(email,password)
  const team=await owner.team()
  const sponsor=await team.invite({label:'Demo sponsor'})
  const guest=await team.invite({
    label:'Demo guest',kind:'guest',sponsorId:sponsor.id,expiresAt:Date.now()+600000,
  })
  const secret=randomUUID()
  const resource=await team.put({
    vaultId:'catalogue',environment:'staging',memberIds:[],fields:[['SAMPLE_FIELD',secret]],
  })
  const {orgId}=await team.overview({history:false})
  const now=Date.now()
  const opaque=randomBytes(48).toString('base64url')
  function grant(action,member,limit) {
    const id=randomUUID()
    db.prepare(`INSERT INTO team_machines(id,owner_id,member_id,resource_id,version,vault_id,
      environment,action,created_at,expires_at,run_limit,token_hash,envelope)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,orgId,member.id,resource.id,resource.version,
      resource.vaultId,resource.environment,action,now-300000,now+600000,limit,
      randomBytes(32).toString('base64url'),opaque)
    return id
  }
  const active=grant('sync-inventory',sponsor,4), unknown=grant('send-digest',guest,5)
  const insert=db.prepare(`INSERT INTO team_machine_runs
    (id,machine_id,claimed_at,started_at,finished_at,result) VALUES(?,?,?,?,?,?)`)
  const lateId=randomUUID()
  insert.run(randomUUID(),unknown,now-230000,now-229000,now-227000,'succeeded')
  insert.run(randomUUID(),unknown,now-180000,null,now-179000,'stopped')
  insert.run(lateId,unknown,now-120000,now-119000,null,null)
  const page=await browser.newPage({locale:'en-US',viewport:{width:390,height:820}})
  page.setDefaultTimeout(10000)
  const tools=page.locator('#vaultTools')
  const click=name=>tools.getByRole('button',{name,exact:true}).click()
  const card=name=>tools.locator('.machineCard').filter({hasText:name})
  const within=(name,action)=>card(name).getByRole('button',{name:action,exact:true}).click()
  const urlFor=(id,op)=>origin+path+'/'+id+'/'+op
  const marker=randomUUID()
  const clean=async()=>{
    const html=await page.content()
    for (const value of [secret,opaque,'SAMPLE_FIELD',marker]) assert.ok(!html.includes(value))
    assert.ok(await tools.evaluate(panel=>panel.scrollWidth<=panel.clientWidth+1))
  }
  let reads=0,writes=0,errors=0
  page.on('pageerror',()=>errors++)
  page.on('request',req=>{
    const url=new URL(req.url())
    if (url.pathname.startsWith('/v1/team/resources/') || url.pathname.startsWith('/v1/machine/')) errors++
    if (!url.pathname.startsWith(path)) return
    if (url.search || req.postDataBuffer()?.length) errors++
    if (req.method()==='GET') reads++
    else if (req.method()==='POST' && req.headers()['if-match']===resource.version &&
        [urlFor(active,'revoke'),urlFor(unknown,'revoke')].includes(req.url())) writes++
    else errors++
  })
  await page.route(url=>/^https?:$/.test(url.protocol) && url.origin!==origin,route=>route.abort())
  await page.goto(origin)
  await page.fill('#email',email)
  await page.fill('#pass',password)
  await page.click('#submit')
  await page.click('#settings')
  await page.getByRole('button',{name:'Team access',exact:true}).click()

  stage='user activation and legacy service'
  await tools.getByRole('button',{name:'Scheduled tasks'}).evaluate(b=>b.click())
  assert.equal(reads,0)
  await page.route(origin+path,r=>r.fulfill({status:404,json:{}}),{times:1})
  await click('Scheduled tasks')
  await tools.getByText(/Scheduled tasks are unavailable/).waitFor()
  await click('Back to team')
  await tools.getByText(/catalogue \/ staging/).waitFor()
  await click('Scheduled tasks')
  stage='metadata, affiliations and budget'
  const digest=card('send-digest')
  await digest.waitFor()
  const summary=await digest.innerText()
  assert.ok(['Outcome unknown','Demo guest','Demo sponsor','Runs remaining · 2 / 5',
    'catalogue / staging',guest.id,sponsor.id,unknown].every(value=>summary.includes(value)))
  assert.ok((await tools.innerText()).includes('machine rotate'))
  assert.equal(await tools.locator('input,textarea,select').count(),0)
  assert.equal(reads,2)
  await clean()

  stage='explicit history and untrusted reply'
  await within('send-digest','Run history')
  await tools.getByText(/Outcome unknown/).waitFor()
  assert.equal(await tools.locator('.machineCard').count(),3)
  assert.ok((await tools.innerText()).includes(lateId))
  assert.ok((await tools.innerText()).includes('Not started'))
  await clean()
  await page.route(urlFor(unknown,'runs'),route=>route.fulfill({
    json:{orgId,id:active,runs:[{id:marker,output:marker}]},
  }),{times:1})
  await click('Refresh history')
  await tools.getByText(/Cannot verify this list/).waitFor()
  assert.equal(await tools.locator('.machineCard').count(),0)
  await clean()
  await click('Scheduled tasks')
  await digest.waitFor()
  await page.route(origin+path,async route=>{
    const data=await (await route.fetch()).json()
    data.grants[0].envelope=marker
    await route.fulfill({json:data})
  },{times:1})
  await click('Refresh grants')
  await tools.getByText(/Cannot verify this list/).waitFor()
  assert.equal(await tools.locator('.machineCard').count(),0)
  await clean()
  await click('Refresh grants')

  stage='explicit cancellation and confirmed revocation'
  await within('send-digest','Revoke grant')
  await tools.getByRole('button',{name:'Confirm revocation'}).evaluate(b=>b.click())
  assert.equal(writes,0)
  await click('Scheduled tasks')
  await within('send-digest','Revoke grant')
  await click('Confirm revocation')
  await digest.getByText('Revoked',{exact:true}).waitFor()
  assert.equal(await digest.getByRole('button',{name:'Revoke grant'}).count(),0)
  assert.equal(writes,1)
  const retired=id=>db.prepare('SELECT count(*) n FROM team_machines WHERE id=? AND revoked_at IS NOT NULL AND envelope IS NULL').get(id).n===1
  assert.ok(retired(unknown) && !retired(active))

  stage='lost response does not replay'
  await within('sync-inventory','Revoke grant')
  await page.route(urlFor(active,'revoke'),async route=>{
    if ((await route.fetch()).status()!==200) errors++
    await route.abort('failed')
  },{times:1})
  await click('Confirm revocation')
  await tools.getByText(/Revocation unconfirmed/).waitFor()
  assert.equal(await tools.getByRole('button',{name:'Confirm revocation'}).count(),0)
  await click('Refresh grants')
  await card('sync-inventory').getByText('Revoked',{exact:true}).waitFor()
  assert.equal(writes,2)
  assert.ok(retired(active))

  stage='lock while history is in flight'
  const held=new Promise(resolve=>{release=resolve})
  let ready
  const arrived=new Promise(resolve=>{ready=resolve})
  await page.route(urlFor(unknown,'runs'),async route=>{
    const reply=await route.fetch()
    ready()
    await held
    await route.fulfill({response:reply})
  },{times:1})
  const response=page.waitForResponse(urlFor(unknown,'runs'))
  await within('send-digest','Run history')
  await Promise.race([arrived,response.then(()=>{throw Error()})])
  await page.evaluate(()=>window.dispatchEvent(new Event('keytomo:suspend')))
  await page.locator('#auth').waitFor()
  release()
  await (await response).finished()
  assert.equal(await tools.textContent(),'')
  const html=await page.content()
  assert.ok([unknown,active,guest.id,sponsor.id,lateId,'send-digest'].every(value=>!html.includes(value)))
  assert.equal(errors,0)
  console.log('Scheduled grants: metadata, revocation, lost reply, history and lock passed')
} catch {
  console.error('Scheduled grants failed at',stage)
  process.exitCode=1
} finally {
  release?.()
  await browser.close()
  await owner.lock()
  server.close()
  db.close()
}
