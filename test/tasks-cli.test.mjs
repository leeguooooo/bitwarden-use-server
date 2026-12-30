// Only synthetic data, a stand-in for Vault and an injected, inert approver.
// Never load a policy, launch an executable or contact a server in these tests.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { CliError, translator } from '../cli/language.mjs'
import { taskCommand, validTaskArgs } from '../cli/tasks.mjs'

const id = randomUUID()
const memberId = randomUUID()
const sponsorId = randomUUID()
const resourceId = randomUUID()
const version = randomUUID()
const orgId = randomUUID()
const action = 'release-check'
const vaultId = 'demo-project'
const environment = 'test'
const root = '/v1/team/tasks'
const now = Date.UTC(2026,11,1)
const hidden = 'untrusted-private-content'
const principal = {origin:'https://tasks.invalid',email:'example@tasks.invalid'}
const home = '/not-a-real-profile'
const grant = ['grant',resourceId,memberId,action,'10']

function task(state='requested') {
  const claimed = ['claimed','succeeded','failed','unknown'].includes(state)
  return {
    id, memberId, resourceId, version, vaultId, environment, action, state,
    createdAt:now-10000, expiresAt:now+10000, requestedAt:state==='ready'?null:now-9000,
    claimedAt:claimed?now-8000:null, finishedAt:['succeeded','failed','canceled'].includes(state)?now-7000:null,
  }
}

function fixture(t) {
  const out=[], err=[], prompts=[], requests=[], approvals=[], reads=[]
  const state = {
    now, response:{ok:true}, tasks:[task()], answer:null,
    snapshot:{
      orgId,
      members:[
        {id:memberId,kind:'employee',sponsorId:null,active:true,expiresAt:null,label:hidden},
        {id:sponsorId,kind:'employee',sponsorId:null,active:true,expiresAt:null,label:hidden},
      ],
      resources:[{id:resourceId,version,vaultId,environment,memberIds:[],fields:[[hidden,hidden]],resourceId:hidden}],
      groups:[],
    },
  }
  const api = {
    overview:async options=>{reads.push(options);return state.snapshot},
    read:async()=>assert.fail('no value access'),
  }
  const vault = {
    team:async()=>api,
    request:async (path,method,body,headers)=>{
      requests.push({path,method,body,headers})
      if (method==='GET') return state.page ?? {orgId,tasks:state.tasks}
      if (state.response instanceof Error) throw state.response
      return state.response
    },
  }
  const ask=async(prompt,masked)=>{
    prompts.push(prompt)
    assert.equal(masked,true)
    return typeof state.answer==='function'?state.answer():state.answer
  }
  const approveTask=async(...args)=>{
    approvals.push(args)
    if (state.runnerError) throw state.runnerError
    return state.runnerResult
  }
  t.mock.method(Date,'now',()=>state.now)
  t.mock.method(console,'log',(...args)=>out.push(args.join(' ')))
  t.mock.method(console,'error',(...args)=>err.push(args.join(' ')))
  async function run(args,lang='en') {
    const context={home,principal:{...principal,unused:hidden},ask,t:translator(lang),lang,approveTask}
    try {
      await taskCommand(args,vault,context)
    } catch (error) {
      assert.ok(error instanceof CliError)
      assert.ok(!error.message.includes(hidden))
      throw error
    }
  }
  t.after(()=>{
    const log=[...out,...err,...prompts].join('\n')
    for (const text of [hidden,principal.email,home,'#v1.','\x1b'])
      assert.ok(!log.includes(text),'unexpected sensitive data in terminal output')
  })
  return {state,out,err,prompts,requests,approvals,reads,vault,ask,run}
}

test('strict CLI syntax accepts only task verbs, lowercase UUIDs, action IDs and whole minutes', async t=>{
  const {run,requests,approvals,prompts,reads}=fixture(t)
  for (const args of [['list'],['approve',id],['cancel',id],grant,[...grant.slice(0,3),'a'.repeat(48),'60']])
    assert.equal(validTaskArgs(args),true)
  for (const args of [
    [],['list','all'],['approve'],['approve',id,'--','/program'],['cancel',id,'--yes'],
    ['approve','A'.repeat(8)+id.slice(8)], ['cancel','../'+id], ['request',id],
    ['grant',resourceId,hidden,action,'1'], ['grant',resourceId,memberId,action,'1','--args'],
    ...['','0','-1','+1','61','1.0','1e1','01','1m',' 1',1].map(value=>[...grant.slice(0,4),value]),
    ...['/tmp/program','foo args','a.b','--flag','A','a'.repeat(49),'x\n','$(code)','a;code','a/b']
      .map(value=>[...grant.slice(0,3),value,'1']),
  ]) {
    assert.equal(validTaskArgs(args),false)
    await assert.rejects(run(args),/Invalid arguments/)
  }
  for (const calls of [requests,approvals,prompts,reads]) assert.deepEqual(calls,[])
})

test('whole task list is checked first and shows policy identifiers, states and UTC times in all languages', async t=>{
  const {state,run,requests,out,prompts,reads}=fixture(t)
  state.tasks=['ready','requested','claimed','succeeded','failed','canceled','expired','invalid','unknown']
    .map((s,i)=>({...task(s),id:i?randomUUID():id}))
  for (const lang of ['en','zh','ja']) {
    out.length=0
    const tr=translator(lang)
    await run(['list'],lang)
    assert.equal(out.length,9)
    for (const value of [orgId,id,memberId,resourceId,version,vaultId,environment,action,tr('taskReady')])
      assert.ok(out[0].includes(value))
    assert.ok(out[8].includes(tr('taskUncertain')))
    for (const key of ['createdAt','expiresAt','requestedAt','claimedAt','finishedAt'])
      assert.ok(out[3].includes(new Date(state.tasks[3][key]).toISOString()))
    assert.ok(!out[0].includes('null'))
  }
  state.tasks=[]
  await run(['list'])
  assert.equal(out.at(-1),translator('en')('taskEmpty'))
  assert.ok(requests.every(i=>i.method==='GET' && i.path===root))
  assert.deepEqual(prompts,[])
  assert.deepEqual(reads,[])
})

test('malformed lists and script-like metadata suppress the entire result and prevent approval',async t=>{
  const {state,run,approvals,out,err}=fixture(t)
  const other={...task(),id:randomUUID()}
  const malformed=[
    null, {id:other.id}, task(),
    ...[
      {state:'constructor'}, {state:'__proto__'}, {state:hidden}, {version:'bad'}, {memberId:42},
      {resourceId:'not-a-uuid'},{id:'bad'}, {vaultId:'bad/field'}, {environment:'a\x1b[31m'},
      {action:'/program'}, {action:'cmd args'}, {argv:[hidden]}, {value:hidden},
      {createdAt:'123'}, {expiresAt:0}, {requestedAt:null}, {claimedAt:now}, {finishedAt:NaN},
      {expiresAt:now+3600001}, {state:'unknown'}, {state:'claimed'}, {state:'failed'}, {state:'canceled'},
    ].map(change=>({...other,...change})),
  ]
  for (const bad of malformed) {
    state.tasks=[task(),bad]
    await assert.rejects(run(['list']),/complete task list/)
    await assert.rejects(run(['approve',id]),/complete task list/)
  }
  state.tasks=Array.from({length:201},()=>({...task(),id:randomUUID()}))
  await assert.rejects(run(['list']),/complete task list/)
  state.page={orgId:'untrusted-private-content',tasks:[]}
  await assert.rejects(run(['list']),/complete task list/)
  assert.deepEqual(out,[])
  assert.deepEqual(err,[])
  assert.deepEqual(approvals,[])
})

test('grant requires explicit authorization and sends a single current-version request with a fresh ID', async t=>{
  const {state,run,requests,out,err,prompts,reads}=fixture(t)
  state.answer='yes'
  await assert.rejects(run(grant),/Canceled/)
  assert.equal(requests.length,0)
  state.answer='grant'
  for (const minutes of [1,60]) {
    await run([...grant.slice(0,4),String(minutes)])
    const {body,path,method,headers}=requests.at(-1)
    assert.equal(path,root)
    assert.equal(method,'POST')
    assert.equal(headers,undefined)
    assert.match(body.id,/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
    assert.deepEqual(body,{id:body.id,memberId,resourceId,version,action,expiresAt:now+minutes*60000})
    assert.ok(out.at(-1).includes(body.id))
    assert.ok(err.some(line=>line.includes(body.id)))
    assert.ok(err.some(line=>line.includes(orgId) && line.includes(resourceId) && line.includes(memberId)))
  }
  assert.notEqual(requests[0].body.id,requests[1].body.id)
  assert.equal(requests.length,2)
  assert.equal(prompts.length,3)
  assert.deepEqual(reads,Array(3).fill({history:false}))
})

test('grant checks guest sponsor, expiry, duplicate identities and all read paths before asking',async t=>{
  const {state,run,requests,prompts}=fixture(t)
  const original=state.snapshot
  for (const patch of [
    s=>s.members[0].active=false,
    s=>s.members[0].expiresAt=now,
    s=>s.members.push(s.members[0]),
    s=>s.resources.push(s.resources[0]),
    s=>s.resources[0].memberIds=[memberId],
    s=>s.resources[0].directIds=[memberId],
    s=>s.resources[0].version='bad',
    s=>s.groups.push({memberIds:[memberId],resourceIds:[resourceId]}),
    s=>s.members[0].kind='guest',
    s=>Object.assign(s.members[0],{kind:'guest',sponsorId:memberId,expiresAt:now+1000}),
    s=>{Object.assign(s.members[0],{kind:'guest',sponsorId,expiresAt:now+1000});s.members[1].active=false},
    s=>{Object.assign(s.members[0],{kind:'guest',sponsorId,expiresAt:now+1000});s.members[1].expiresAt=now},
  ]) {
    state.snapshot=structuredClone(original)
    patch(state.snapshot)
    await assert.rejects(run(grant),/Cannot grant/)
  }
  assert.equal(prompts.length,0)
  state.snapshot=structuredClone(original)
  Object.assign(state.snapshot.members[0],{kind:'guest',sponsorId,expiresAt:now+60000})
  state.answer=()=>{state.now+=60000;return 'grant'}
  await assert.rejects(run(grant),/Cannot grant/)
  assert.equal(requests.length,0)
  state.now=now
  state.answer='grant'
  await run(grant)
  assert.equal(requests.length,1)
})

test('cancel is version-bound, bodyless and restricted to live ready or requested tasks', async t=>{
  const {state,run,requests,prompts,out}=fixture(t)
  state.answer='grant'
  await assert.rejects(run(['cancel',id]),/Canceled/)
  state.answer='cancel'
  for (const s of ['ready','requested']) {
    state.tasks=[task(s)]
    await run(['cancel',id])
    assert.deepEqual(requests.at(-1),{method:'POST',path:root+'/'+id+'/cancel',body:undefined,
      headers:{'if-match':version}})
  }
  for (const s of ['claimed','succeeded','failed','canceled','expired','invalid','unknown']) {
    state.tasks=[task(s)]
    await assert.rejects(run(['cancel',id]),/not authorized/)
  }
  state.tasks=[task()]
  state.answer=()=>{state.now+=10001;return 'cancel'}
  await assert.rejects(run(['cancel',id]),/not authorized/)
  assert.equal(requests.filter(r=>r.method==='POST').length,2)
  assert.equal(prompts.length,4)
  assert.equal(out.length,2)
})

test('approve delegates only a live requested task with organization, language and expected principal',async t=>{
  const {state,run,vault,ask,approvals,requests,out}=fixture(t)
  for (const s of ['ready','claimed','succeeded','failed','canceled','expired','invalid','unknown']) {
    state.tasks=[task(s)]
    await assert.rejects(run(['approve',id]),/not authorized/)
  }
  state.tasks=[task()]
  await assert.rejects(run(['approve',randomUUID()]),/not authorized/)
  state.now=now+10000
  await assert.rejects(run(['approve',id]),/not authorized/)
  assert.equal(approvals.length,0)
  state.now=now
  await run(['approve',id],'ja')
  assert.equal(approvals.length,1)
  const [dir,account,client,request,ctx]=approvals[0]
  assert.equal(dir,home)
  assert.deepEqual(account,principal)
  assert.equal(client,vault)
  assert.deepEqual(request,{...task(),orgId})
  assert.equal(ctx.ask,ask)
  assert.equal(ctx.lang,'ja')
  assert.equal(ctx.t('taskDenied'),translator('ja')('taskDenied'))
  assert.deepEqual(out,[translator('ja')('taskApproved',id)])
  assert.ok(requests.every(row=>row.method==='GET'))
})

test('failed or unconfirmed writes and runner results are never retried, printed or promoted to success',async t=>{
  const {state,run,requests,approvals,out}=fixture(t)
  state.answer='grant'
  for (const value of [undefined,null,false,{ok:false},{ok:true,value:hidden},new CliError(hidden)]) {
    state.response=value
    await assert.rejects(run(grant),/unconfirmed/)
  }
  assert.equal(requests.length,6)
  for (const name of ['taskDenied','taskFailed','taskUnknown','cancel']) {
    const tr=translator('zh')
    state.runnerError=new CliError(tr(name))
    await assert.rejects(run(['approve',id],'zh'),e=>e.message===tr(name))
  }
  state.runnerError=new CliError(hidden)
  await assert.rejects(run(['approve',id]),e=>e.message===translator('en')('taskUnknown'))
  state.runnerError=null
  state.runnerResult={ok:true,value:hidden}
  await assert.rejects(run(['approve',id]),e=>e.message===translator('en')('taskUnknown'))
  assert.equal(approvals.length,6)
  assert.deepEqual(out,[])
})

test('requester requires matching explicit origin and confirmation without reading secrets or replaying',async t=>{
  const {memberTaskCommand,validMemberTaskArgs}=await import('../cli/tasks.mjs')
  const token='a'.repeat(64), secret='A'.repeat(43)
  const link=principal.origin+'/team#v1.'+[orgId,memberId,token,secret].join('.')
  const row=task('ready')
  const tr=translator('en')
  const logs=[],calls=[]
  t.mock.method(Date,'now',()=>now)
  for(const method of ['log','error']) t.mock.method(console,method,(...args)=>logs.push(args.join(' ')))
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    calls.push({url,method:init.method,body:init.body,match:init.headers['if-match']})
    assert.equal(init.headers.authorization,'Team '+token)
    assert.equal(init.redirect,'error')
    if(init.method==='GET') return Response.json({orgId,memberId,tasks:[row]})
    throw Error('simulated lost reply')
  })
  const args=['request',id]
  for(const bad of [['inbox',link],['request',id,'--yes'],['request',link],['request',id.toUpperCase()]])
    assert.equal(validMemberTaskArgs(bad),false)
  const run=async (...answers)=>memberTaskCommand(args,{t:tr,ask:async (label,hidden)=>{
    assert.ok(hidden)
    logs.push(label)
    return answers.shift()
  }})
  await assert.rejects(run('https://other.example.invalid',link,'request'))
  assert.equal(calls.length,0)
  await assert.rejects(run(principal.origin,link,'no'),e=>e.message===tr('cancel'))
  assert.equal(calls.length,1)
  await assert.rejects(run(principal.origin,link,'request'),e=>e.message===tr('taskWriteUnknown'))
  assert.deepEqual(calls.map(x=>x.method),['GET','GET','POST'])
  assert.equal(calls[2].body,undefined)
  assert.equal(calls[2].match,row.version)
  assert.equal(calls[2].url,principal.origin+'/v1/member/tasks/'+id+'/request')
  for (const word of [secret,token,link]) assert.ok(!logs.join('').includes(word))
})
