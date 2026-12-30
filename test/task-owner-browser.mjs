// Browser and member clients share only a disposable in-memory loopback server.
// No local program is bound or executed. A synthetic claim tests cancellation.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { memberResources, memberTasks, parseMemberLink, requestMemberTask } from '../ui/team-client.js'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN })
const { server, env, db } = fixture()
server.listen(0,'127.0.0.1')
await once(server,'listening')
const origin='http://127.0.0.1:'+server.address().port
const owner=new Vault(origin,null)
const root='/v1/team/tasks'
const email='task-owner@example.invalid', password=crypto.randomUUID()
const action='check-queue', secret=crypto.randomUUID()
let stage='create synthetic users', release, errors=0, writes=0, reads=0
try {
  await owner.setup(email,password,env.SETUP)
  await owner.unlock(email,password)
  const team=await owner.team()
  const invite=async options=>parseMemberLink(new URL((await team.invite(options)).link).hash)
  const direct=await invite({label:'Direct reader'})
  const group=await invite({label:'Group reader'})
  const requester=await invite({label:'Operator',kind:'guest',sponsorId:direct.memberId,expiresAt:Date.now()+600000})
  const inactive=await invite({label:'Former operator'})
  await team.revoke(inactive.memberId)
  const fields=[['SYNTHETIC_FIELD',secret]]
  const prod=await team.put({vaultId:'orders',environment:'prod',memberIds:[direct.memberId],fields})
  const dev=await team.put({vaultId:'orders',environment:'dev',memberIds:[],fields})
  await team.overview({history:false})
  await team.putGroup({label:'Readers',memberIds:[group.memberId],resourceIds:[prod.id]})
  const snapshot=await team.overview({history:false})
  const current=snapshot.resources.find(row=>row.id===prod.id)
  const page=await browser.newPage({locale:'en-US',viewport:{width:390,height:820}})
  page.setDefaultTimeout(10000)
  page.on('pageerror',()=>errors++)
  page.on('request',request=>{
    const url=new URL(request.url())
    if (url.pathname.startsWith(root)) {
      if (request.method()==='GET') reads++
      else writes++
    }
    if (url.pathname.startsWith('/v1/team/resources/') ||
        /\/(claim|finish)$/.test(url.pathname) || request.postData()?.includes(secret)) errors++
  })
  await page.route(url=>/^https?:$/.test(url.protocol) && url.origin!==origin,route=>route.abort())
  await page.goto(origin)
  const tools=page.locator('#vaultTools')
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  const project=tools.locator('[name=resourceId]')
  const member=tools.locator('[name=memberId]')
  const open=async()=>{
    await page.click('#settings')
    await click('Team access')
    await tools.getByRole('button',{name:'One-time tasks'}).waitFor()
  }
  const review=async(name=action)=>{
    await project.selectOption(current.id)
    await member.selectOption(requester.memberId)
    await tools.locator('[name=action]').fill(name)
    await click('Review grant')
    await tools.getByRole('button',{name:'Confirm grant'}).waitFor()
    const text=await tools.innerText()
    assert.ok([current.id,current.version,requester.memberId,'orders / prod',name].every(x=>text.includes(x)))
    assert.ok(!text.includes(secret) && !text.includes('SYNTHETIC_FIELD'))
  }
  const grant=async()=>{
    await review()
    await click('Confirm grant')
    await tools.getByText('Task granted',{exact:true}).waitFor()
    await project.waitFor()
    const task=(await memberTasks(origin,requester)).find(row=>row.state==='ready')
    assert.ok(task && task.resourceId===current.id && task.version===current.version && task.action===action)
    assert.deepEqual(await memberResources(origin,requester),[])
    return task
  }

  stage='old server leaves the team view intact'
  await page.fill('#email',email)
  await page.fill('#pass',password)
  await page.click('#submit')
  await open()
  assert.equal(reads,0)
  await page.route(origin+root,route=>route.fulfill({status:404,json:{}}),{times:1})
  await click('One-time tasks')
  await tools.getByText(/does not support tasks/).waitFor()
  await click('Back to team')
  await tools.getByText(/orders \/ prod/).waitFor()
  await click('One-time tasks')
  await project.waitFor()
  stage='eligibility and project identity'
  await project.selectOption(dev.id)
  assert.equal(await member.locator('option').count(),4)
  await project.selectOption(current.id)
  assert.deepEqual(await member.locator('option').evaluateAll(nodes=>nodes.map(n=>n.value)),['',requester.memberId])
  await member.selectOption(requester.memberId)
  await tools.locator('[name=action]').fill('invalid action')
  await click('Review grant')
  assert.equal(await tools.locator('.ownerTaskSummary').count(),0)
  await page.locator('#message').filter({hasText:'Check the action name'}).waitFor()
  await review()
  assert.equal(await page.locator('#message').count(),1)
  await tools.getByRole('button',{name:'Confirm grant'}).evaluate(button=>button.click())
  assert.equal(writes,0)
  await click('One-time tasks')

  stage='request, approve boundary and cancellation'
  const first=await grant()
  assert.equal(writes,1)
  await requestMemberTask(origin,requester,first)
  stage='review sponsored tasks separately from reads'
  await click('Back to team')
  await tools.locator('.teamResource').filter({hasText:'Direct reader'}).getByRole('button',{name:'Review access'}).click()
  const activity=tools.locator('.taskReviewHistory')
  await activity.getByText(/Requests · 1/).waitFor()
  assert.equal(await activity.locator('.shelfRow').count(),2)
  assert.ok((await activity.innerText()).includes(first.id))
  assert.ok(!(await activity.innerText()).includes(secret))
  await activity.getByRole('button',{name:'One-time tasks'}).click()
  stage='cancel after reviewing the task'
  await project.waitFor()
  await click('Refresh tasks')
  await tools.getByText('Awaiting approval',{exact:true}).waitFor()
  await click('Cancel task')
  await click('Confirm cancellation')
  await tools.getByText('Task canceled',{exact:true}).waitFor()
  assert.ok((await memberTasks(origin,requester)).some(row=>row.id===first.id && row.state==='canceled'))
  assert.equal(writes,2)
  const second=await grant()
  await requestMemberTask(origin,requester,second)
  await owner.request(root+'/'+second.id+'/claim','POST',{protocol:'start-v1',attemptId:crypto.randomUUID()},{'if-match':second.version})
  await click('Refresh tasks')
  await tools.locator('.ownerTaskState').filter({hasText:'Claimed'}).waitFor()
  assert.equal(await tools.getByRole('button',{name:'Cancel task'}).count(),0)
  assert.equal(writes,3)
  assert.ok(await tools.evaluate(panel=>panel.scrollWidth <= panel.clientWidth+1))

  stage='lost write response is not replayed'
  await review('second-action')
  await page.route(origin+root,async route=>{
    const reply=await route.fetch()
    if (reply.status()!==200) errors++
    await route.abort('failed')
  },{times:1})
  await click('Confirm grant')
  await tools.getByText(/Result unconfirmed/).waitFor()
  assert.equal(await tools.getByRole('button',{name:'Confirm grant'}).count(),0)
  await click('Refresh tasks')
  await tools.getByText('second-action',{exact:true}).waitFor()
  assert.equal(writes,4)
  assert.equal((await memberTasks(origin,requester)).filter(r=>r.action==='second-action').length,1)

  stage='recheck revocation during review'
  await review('no-longer-eligible')
  await team.revoke(requester.memberId)
  await click('Confirm grant')
  await tools.getByText(/Access or task changed/).waitFor()
  assert.equal(writes,4)

  stage='pending read cannot refill a locked view'
  const held=new Promise(resolve=>{release=resolve})
  let ready
  const arrived=new Promise(resolve=>{ready=resolve})
  await page.route(origin+root,async route=>{
    const reply=await route.fetch()
    ready()
    await held
    await route.fulfill({response:reply})
  },{times:1})
  const response=page.waitForResponse(origin+root)
  await click('Refresh tasks')
  await Promise.race([arrived,response.then(()=>{throw Error()})])
  await page.evaluate(()=>window.dispatchEvent(new Event('keytomo:suspend')))
  await page.locator('#auth').waitFor()
  release()
  await (await response).finished()
  stage='cleared panel and status after lock'
  assert.equal(await page.locator('#message').count(),1)
  assert.equal(await tools.textContent(),'')
  const html=await page.content()
  assert.ok(![secret,requester.memberId,action].some(value=>html.includes(value)))
  stage='no unexpected reads, execution or page errors'
  assert.equal(errors,0)
  console.log('Owner tasks: scoped grants, member eligibility, cancellation, stale state and lost response passed')
} catch (error) {
  console.error('Owner task browser regression failed at',stage,
    error?.stack?.match(/task-owner-browser[.]mjs:(\d+)/)?.[1] || '-')
  process.exitCode=1
} finally {
  release?.()
  await browser.close()
  await owner.lock()
  server.close()
  db.close()
}
