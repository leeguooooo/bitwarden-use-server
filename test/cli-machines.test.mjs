// A synthetic profile, stand-in vault and inert runner only. No installed
// helper, account, external process, scheduler or service is used.
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {chmodSync,linkSync,mkdtempSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {CliError,translator} from '../cli/language.mjs'
import {machineCommand,machineProfile,validMachineArgs} from '../cli/machines.mjs'

const id=randomUUID(), newId=randomUUID(), orgId=randomUUID(), memberId=randomUUID()
const resourceId=randomUUID(), version=randomUUID(), runId=randomUUID()
const principal={origin:'https://isolated.invalid',email:'owner@synthetic.invalid'}
const home=resolve('unreachable-machine-profile')
const privateValue='must-not-echo-material'
const program=[resolve('never-launched-program'),'--private-argument',privateValue]
const root='/v1/team/machines'
const issue=['issue',resourceId,memberId,'report-daily','43200','100','--',...program]
const rotate=['rotate',id,'1','1','--',...program]
const now=Date.UTC(2026,10,12)
const grant={
  id,memberId,resourceId,version,action:'report-daily',vaultId:'sample-app',environment:'test',
  createdAt:now,expiresAt:now+3600000,limit:10,used:3,state:'active',
}
const history={id:runId,claimedAt:now,startedAt:now+1000,finishedAt:now+2500,state:'succeeded'}

function fixture(t) {
  const data={
    grants:{orgId,grants:[grant]},history:{orgId,id,runs:[history]},
    response:{ok:true},answer:'revoke',issued:newId,
  }
  const requests=[],invocations=[],prompts=[],out=[],err=[]
  const ask=async (prompt,hidden)=>{
    prompts.push({prompt,hidden})
    return data.answer
  }
  const vault={
    origin:principal.origin,
    request:async(path,method,body,headers)=>{
      requests.push({path,method,body,headers})
      if (path===root && method==='GET') return data.grants
      if (path===root+'/'+id+'/runs' && method==='GET') return data.history
      if (method==='POST' && path===root+'/'+id+'/revoke') {
        if (data.response instanceof Error) throw data.response
        return data.response
      }
      throw Error(privateValue)
    },
  }
  const runner={
    issueMachine:async(...values)=>{
      invocations.push(values)
      if (data.error) throw data.error
      return data.issued
    },
    runMachine:async(...values)=>{
      invocations.push(values)
      if (data.error) throw data.error
      return data.result
    },
  }
  t.mock.method(console,'log',(...args)=>out.push(args.join(' ')))
  t.mock.method(console,'error',(...args)=>err.push(args.join(' ')))
  const run=async(args,lang='en',client=args[0]==='run'?null:vault)=>{
    try {
      await machineCommand(args,client,{home,principal,ask,t:translator(lang),lang,runner})
    } catch (e) {
      assert.ok(e instanceof CliError)
      assert.ok(!e.message.includes(privateValue))
      throw e
    }
  }
  t.after(()=>{
    const messages=[...out,...err,...prompts.map(row=>row.prompt)].join('\n')
    for (const text of [...program,home,principal.email,'unverified-error','\x1b','#v1.'])
      assert.ok(!messages.includes(text),'sensitive text in diagnostics')
  })
  return {data,invocations,requests,ask,prompts,out,err,vault,run}
}

test('private profile is owned by current user, exactly 0600, stable and not linked',
  {skip:!process.getuid},t=>{
    const dir=realpathSync(mkdtempSync(join(tmpdir(),'kt-scheduled-')))
    t.after(()=>rmSync(dir,{recursive:true,force:true}))
    const path=join(dir,'profile.json')
    const target=join(dir,'fixture')
    const tr=translator('en')
    const denied=()=>assert.throws(()=>machineProfile(dir,tr),
      e=>e instanceof CliError && e.message===tr('machineFile'))
    const write=profile=>writeFileSync(path,JSON.stringify(profile),{mode:0o600})
    denied()
    write(principal)
    assert.deepEqual(machineProfile(dir,tr),principal)
    for (const mode of [0o644,0o400,0o660,0o700]) {
      chmodSync(path,mode)
      denied()
    }
    chmodSync(path,0o600)
    for (const patch of [
      {origin:'http://remote.invalid'},{origin:'https://example.invalid/#'+privateValue},
      {origin:'https://name:pass@example.invalid'},{email:'unsafe\r\nname@synthetic.invalid'},
      {email:'broken'}, {token:privateValue},
    ]) {
      write({...principal,...patch})
      denied()
    }
    write(principal)
    linkSync(path,target)
    denied()
    rmSync(path)
    symlinkSync(target,path)
    denied()
  })

test('argument grammar rejects extra scheduler input, bad time and limits, paths and action injection',async t=>{
  const {run,invocations,requests,prompts}=fixture(t)
  for (const args of [issue,rotate,['list'],['history',id],['revoke',id],['run',id]])
    assert.equal(validMachineArgs(args),true)
  for (const args of [
    [], ['list','more'], ['run'], ['run',id,'--',...program], ['run',id,'--yes'],
    ['run',privateValue], ['revoke',id,'--force'], ['history',id.slice(0,8)],
    ['rotate',id,'1','1','--','relative'], ['rotate',id,'1','1','--'],
    ['rotate',id,'1','1','--',program[0],'\x1b'], [...rotate,...Array(31).fill('extra')],
    ['issue',resourceId,memberId,'ok','1','1','other',program[0]],
    ...['0','-1','01','1.0','1e2','43201','1 minute'].map(m=>['rotate',id,m,'1','--',...program]),
    ...['0','00','101','1e1','2.5'].map(n=>['issue',resourceId,memberId,'a','1',n,'--',...program]),
    ...['CMD','a/b','--foo','a\n','foo args','a'.repeat(49)].map(a=>
      ['issue',resourceId,memberId,a,'1','1','--',...program]),
  ]) await assert.rejects(run(args),/Invalid arguments/)
  assert.deepEqual(requests,[])
  assert.deepEqual(invocations,[])
  assert.deepEqual(prompts,[])
})

test('run passes a single ID with no owner client, interactive prompt, arguments, or implicit retry',async t=>{
  const {run,data,requests,prompts,out,err,invocations,vault}=fixture(t)
  await assert.rejects(run(['run',id],'en',vault),/unavailable/)
  await run(['run',id],'ja')
  assert.equal(invocations.length,1)
  const [dir,user,selected,options]=invocations[0]
  assert.equal(dir,home)
  assert.deepEqual(user,principal)
  assert.equal(selected,id)
  assert.deepEqual(Object.keys(options).sort(),['lang','t'])
  assert.equal(options.lang,'ja')
  assert.deepEqual(out,[translator('ja')('machineCompleted',id)])
  data.result={ok:true,token:privateValue}
  await assert.rejects(run(['run',id]),/unknown/)
  assert.equal(invocations.length,2)
  assert.equal(out.length,1)
  assert.deepEqual(requests,[])
  assert.deepEqual(prompts,[])
  assert.deepEqual(err,[])
})

test('owner issue and rotation use fixed arguments; rotation preserves binding and includes orgId',async t=>{
  const {run,data,vault,ask,out,invocations,requests}=fixture(t)
  await assert.rejects(run(issue,'en',null),/unavailable/)
  await run(issue,'zh')
  assert.deepEqual(requests,[])
  const [dir,user,client,input,ctx]=invocations[0]
  assert.equal(dir,home)
  assert.equal(client,vault)
  assert.deepEqual(user,principal)
  assert.equal(ctx.ask,ask)
  assert.equal(ctx.lang,'zh')
  assert.deepEqual(input,{resourceId,memberId,action:grant.action,minutes:43200,limit:100,program,previous:null})
  assert.ok(out[0].includes(newId))
  for (const state of ['active','expired','invalid','exhausted','unknown']) {
    const row={...grant,state}
    data.grants.grants=[row]
    await run(rotate)
    assert.deepEqual(invocations.at(-1)[3],{
      resourceId,memberId,action:grant.action,minutes:1,limit:1,program,previous:{...row,orgId},
    })
    assert.ok(out.at(-1).includes(newId))
  }
  for (const state of ['revoked','running']) {
    data.grants.grants=[{...grant,state}]
    await assert.rejects(run(rotate),/unavailable/)
  }
  assert.equal(invocations.length,6)
  assert.equal(requests.length,7)
  assert.ok(requests.every(r=>r.method==='GET' && r.path===root))
})

test('normal owner list and history expose only validated metadata in all three languages',async t=>{
  const {run,data,out,requests,invocations}=fixture(t)
  data.grants.grants=['active','revoked','expired','invalid','exhausted','running','unknown']
    .map(state=>({...grant,id:randomUUID(),state}))
  data.history.runs=['claimed','started','stopped','succeeded','failed','unknown']
    .map(state=>({...history,id:randomUUID(),state,
      startedAt:['claimed','stopped'].includes(state)?null:history.startedAt,
      finishedAt:['claimed','started','unknown'].includes(state)?null:history.finishedAt}))
  for (const lang of ['zh','en','ja']) {
    const tr=translator(lang)
    out.length=0
    await run(['list'],lang)
    assert.equal(out.length,7)
    for (const part of [orgId,data.grants.grants[0].id,version,resourceId,memberId,grant.vaultId,
      grant.environment,grant.action,tr('machineActive'),new Date(now).toISOString(),tr('machineCount',3,10)])
      assert.ok(out[0].includes(part))
    assert.ok(out[6].includes(tr('machineUncertain')))
    out.length=0
    await run(['history',id],lang)
    assert.equal(out.length,6)
    assert.ok(out[0].includes(tr('machineClaimed')) && !out[0].includes('null'))
    assert.ok(out[3].includes(tr('machineSucceeded')))
    assert.ok(out[3].includes(new Date(history.finishedAt).toISOString()))
  }
  assert.equal(requests.length,6)
  assert.equal(invocations.length,0)
  data.grants.grants=[]
  data.history.runs=[]
  await run(['list'])
  await run(['history',id])
  assert.deepEqual(out.slice(-2),[translator('en')('machineEmpty'),translator('en')('machineEmptyRuns')])
})

test('one malformed row suppresses the entire grant or history page and prevents writes', async t=>{
  const {run,data,out,err,requests,invocations}=fixture(t)
  for (const patch of [
    {id}, {state:'constructor'}, {id:'bad'}, {used:11}, {used:-1}, {limit:101}, {limit:0},
    {version:privateValue}, {environment:'test\n'}, {action:'/unexpected'}, {expiresAt:0},
    {createdAt:Infinity},{token:privateValue},{argv:program},
  ]) {
    data.grants.grants=[grant,{...grant,id:randomUUID(),...patch}]
    for (const args of [['list'],rotate,['revoke',id]]) await assert.rejects(run(args),/complete grant/)
  }
  data.grants.grants=Array.from({length:201},()=>({...grant,id:randomUUID()}))
  await assert.rejects(run(['list']),/complete grant/)
  for (const patch of [
    {id:runId},{state:'constructor'}, {id:'unverified-error'}, {startedAt:now-1},
    {finishedAt:now}, {startedAt:Infinity},{value:privateValue},
  ]) {
    data.history.runs=[history,{...history,id:randomUUID(),...patch}]
    await assert.rejects(run(['history',id]),/complete grant/)
  }
  data.history.runs=Array.from({length:101},()=>({...history,id:randomUUID()}))
  await assert.rejects(run(['history',id]),/complete grant/)
  data.history={orgId,id:randomUUID(),runs:[]}
  await assert.rejects(run(['history',id]),/complete grant/)
  assert.deepEqual(out,[])
  assert.deepEqual(err,[])
  assert.deepEqual(invocations,[])
  assert.ok(requests.every(r=>r.method==='GET'))
})

test('revoke confirms once and uses the grant version even while running or expired',async t=>{
  const {run,data,requests,out,prompts}=fixture(t)
  data.answer='yes'
  await assert.rejects(run(['revoke',id]),/Canceled/)
  assert.equal(requests.length,1)
  data.answer='revoke'
  for (const state of ['active','expired','invalid','exhausted','running','unknown']) {
    data.grants.grants=[{...grant,state}]
    await run(['revoke',id])
    assert.deepEqual(requests.at(-1),{
      method:'POST',path:root+'/'+id+'/revoke',body:undefined,headers:{'if-match':version},
    })
  }
  data.grants.grants=[{...grant,state:'revoked'}]
  await assert.rejects(run(['revoke',id]),/unavailable/)
  assert.equal(out.length,6)
  assert.ok(prompts.every(p=>p.hidden && p.prompt.includes('revoke')))
})

test('ambiguous writes and untrusted runner errors are sanitized with no automatic retry',async t=>{
  const {run,data,requests,invocations,out}=fixture(t)
  for (const result of [null,{ok:false},{ok:true,extra:privateValue},new CliError(privateValue)]) {
    data.response=result
    await assert.rejects(run(['revoke',id]),/unconfirmed/)
  }
  assert.equal(requests.filter(r=>r.method==='POST').length,4)
  for (const name of ['machineDenied','machineUnknown','machineFailed','machineStopped','machineFile','cancel']) {
    const tr=translator('en')
    data.error=new CliError(tr(name))
    await assert.rejects(run(['run',id]),e=>e.message===tr(name))
  }
  data.error=new CliError(privateValue)
  await assert.rejects(run(issue),/unknown/)
  data.error=null
  data.issued=id
  await assert.rejects(run(rotate),/unknown/)
  assert.equal(invocations.length,8)
  assert.deepEqual(out,[])
})
