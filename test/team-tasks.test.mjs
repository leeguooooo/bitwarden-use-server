// Self-contained owner, disposable invitations and synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync } from 'node:fs'
import { createHash,randomUUID } from 'node:crypto'
import { Vault } from '../ui/client.js'
import { fixture } from './local.mjs'
import { parseMemberLink,memberTasks,requestMemberTask,memberResources,memberRead } from '../ui/team-client.js'
import { approveTask } from '../cli/task-runner.mjs'
import { translator, CliError } from '../cli/language.mjs'
const tr=translator('en')
const root='/v1/team/tasks'
const posix=['linux','darwin'].includes(process.platform)
async function setup(t) {
  const {db,env,server}=fixture()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  const owner=new Vault(origin,null), email='tasks@example.invalid', pass=randomUUID()
  t.after(async()=>{await owner.lock();server.close();db.close()})
  await owner.setup(email,pass,env.SETUP)
  await owner.unlock(email,pass)
  const team=await owner.team()
  const invite=async options=>parseMemberLink(new URL((await team.invite(options)).link).hash)
  const a=await invite({label:'Approver fixture'})
  const b=await invite({label:'Guest fixture',kind:'guest',sponsorId:a.memberId,expiresAt:Date.now()+600000})
  const secret='synthetic-123456789', other=randomUUID()
  const fields=[['DEMO_KEY',secret],['NOT_FOR_HELPER',other]]
  const resource=await team.put({vaultId:'sample',environment:'staging',fields,memberIds:[]})
  const grant=async (overrides={})=>{
    const body={id:randomUUID(),memberId:b.memberId,resourceId:resource.id,
      version:resource.version,action:'check-status',expiresAt:Date.now()+120000,...overrides}
    await owner.request(root,'POST',body)
    return body.id
  }
  const list=()=>memberTasks(origin,b)
  const find=async id=>(await list()).find(row=>row.id===id)
  const request=async id=>requestMemberTask(origin,b,await find(id))
  const post=(id,verb,body)=>owner.request(root+'/'+id+'/'+verb,'POST',body,{'if-match':resource.version})
  return {db,owner,team,origin,email,a,b,resource,fields,secret,other,grant,list,find,request,post}
}

test('request-only grants never create an envelope or disclose values and cannot be duplicated',async t=>{
  const f=await setup(t)
  const {db,owner,a,b,origin,resource,grant,request,find,post}=f
  const id=await grant()
  assert.deepEqual(await memberResources(origin,b),[])
  await assert.rejects(memberRead(origin,b,resource))
  assert.deepEqual(await memberTasks(origin,a),[])
  await assert.rejects(grant({id}))
  await assert.rejects(grant({argv:['extra']}))
  await assert.rejects(grant({action:'test command'}))
  await assert.rejects(grant({expiresAt:Date.now()+7200000}))
  const reply=await Promise.allSettled([request(id),request(id)])
  assert.equal(reply.filter(x=>x.status==='fulfilled').length,1)
  const attemptId=randomUUID()
  await assert.rejects(post(id,'claim',{attemptId}),e=>e.httpStatus===428)
  assert.equal((await find(id)).state,'requested')
  const claims=await Promise.allSettled([post(id,'claim',{attemptId,protocol:'start-v1'}),post(id,'claim',{attemptId,protocol:'start-v1'})])
  assert.equal(claims.filter(x=>x.status==='fulfilled').length,1)
  assert.equal((await find(id)).state,'claimed')
  await assert.rejects(post(id,'cancel'))
  await assert.rejects(post(id,'finish',{attemptId:randomUUID(),state:'succeeded'}))
  await assert.rejects(post(id,'finish',{attemptId,state:'succeeded'}))
  await post(id,'start',{attemptId})
  await assert.rejects(post(id,'start',{attemptId}))
  await post(id,'finish',{attemptId,state:'succeeded'})
  assert.equal((await find(id)).state,'succeeded')
  await assert.rejects(post(id,'finish',{attemptId,state:'failed'}))
  const wire=JSON.stringify([await owner.request(root),await f.list()])
  for (const value of [f.secret,f.other,b.secret,b.token,'DEMO_KEY','ownerWrapped','ciphertext',attemptId])
    assert.ok(!wire.includes(value))
  assert.equal(db.prepare('SELECT count(*) n FROM team_events').get().n,0)
})

test('cancellation, timeouts, changed versions and revoked sponsors stop a pending operation',async t=>{
  const {owner,team,db,a,b,resource,grant,find,post,request,list}=await setup(t)
  const claim=id=>post(id,'claim',{attemptId:randomUUID(),protocol:'start-v1'})
  const canceled=await grant()
  await request(canceled)
  await post(canceled,'cancel')
  await assert.rejects(claim(canceled))
  assert.equal((await find(canceled)).state,'canceled')
  const expired=await grant()
  await request(expired)
  db.prepare('UPDATE team_tasks SET expires_at=created_at+1 WHERE id=?').run(expired)
  await new Promise(resolve=>setTimeout(resolve,5))
  assert.equal((await find(expired)).state,'expired')
  await assert.rejects(claim(expired))
  const interrupted=await grant()
  await request(interrupted)
  await claim(interrupted)
  db.prepare('UPDATE team_tasks SET created_at=created_at-61000,requested_at=requested_at-61000,claimed_at=claimed_at-61000 WHERE id=?').run(interrupted)
  assert.equal((await find(interrupted)).state,'unknown')
  await assert.rejects(claim(interrupted))
  const pending=await grant()
  await request(pending)
  const next=await team.put({...resource,fields:[['DEMO_KEY',randomUUID()]],previous:resource,memberIds:[b.memberId]})
  assert.equal((await find(pending)).state,'invalid')
  await assert.rejects(claim(pending))
  await assert.rejects(grant({version:next.version}))
  const updated=await team.put({...next,fields:[['DEMO_KEY',randomUUID()]],previous:next,memberIds:[]})
  const last=await grant({version:updated.version})
  await request(last)
  await team.revoke(a.memberId)
  await assert.rejects(list())
  await assert.rejects(owner.request(root+'/'+last+'/claim','POST',{protocol:'start-v1',attemptId:randomUUID()},{'if-match':updated.version}))
  assert.equal((await owner.request(root)).tasks.find(task=>task.id===last).state,'invalid')
})

test('approved native operation receives only approved fields and reports only final status', {skip:!posix},async t=>{
  const {owner,origin,email,b,secret,other,grant,request,find}=await setup(t)
  const id=await grant()
  await request(id)
  const task={...await find(id),orgId:b.orgId}
  const executable=realpathSync('/usr/bin/grep')
  const home=realpathSync(mkdtempSync(join(tmpdir(),'kt-single-')))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const principal={origin,email}
  const rule={...principal,taskId:id,executable,
    sha256:createHash('sha256').update(readFileSync(executable)).digest('hex'),
    argv:['-qx','[{]"DEMO_KEY":"synthetic-[0-9][0-9]*"[}]'],fields:['DEMO_KEY']}
  for(const k of ['orgId','memberId','resourceId','version','vaultId','environment','action']) rule[k]=task[k]
  const save=r=>writeFileSync(join(home,'task-'+id+'.json'),JSON.stringify(r),{mode:0o600})
  const approve=ask=>approveTask(home,principal,owner,task,{t:tr,ask,lang:'en'})
  const confirm=async prompt=>{
    assert.ok(!prompt.includes(secret) && !prompt.includes(other) && !prompt.includes(b.token))
    return prompt.match(/Enter ([0-9a-f]{8}) to confirm/)[1]
  }
  save({...rule,environment:'production'})
  await assert.rejects(approve(confirm),CliError)
  save(rule)
  await assert.rejects(approve(async()=>''),CliError)
  assert.equal((await find(id)).state,'requested')
  await approve(confirm)
  assert.equal((await find(id)).state,'succeeded')
  await assert.rejects(approve(confirm),CliError)
})

test('owner binding is local, explicit, non-overwriting and checked again after approval', {skip:!posix},async t=>{
  const {taskCommand}=await import('../cli/tasks.mjs')
  const {owner,email,origin,secret,other,grant,request,find,post}=await setup(t)
  const home=realpathSync(mkdtempSync(join(tmpdir(),'kt-bind-')))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const principal={origin,email}
  writeFileSync(join(home,'profile.json'),JSON.stringify(principal),{mode:0o600})
  const terminal=[]
  for (const name of ['log','error']) t.mock.method(console,name,(...args)=>terminal.push(args.join(' ')))
  const executable=realpathSync('/bin/cat')
  const run=(args,ask)=>taskCommand(args,owner,{home,principal,ask,lang:'en',t:tr})
  const bind=async(id,fields='DEMO_KEY')=>{
    const answers=[fields,'bind']
    return run(['bind',id,'--',executable],async (msg,hidden)=>{
      assert.ok(hidden)
      terminal.push(msg)
      return answers.shift()
    })
  }
  const nonce=async prompt=>{
    terminal.push(prompt)
    return prompt.match(/Enter ([0-9a-f]{8}) to confirm/)[1]
  }
  const id=await grant()
  await bind(id)
  await assert.rejects(bind(id),CliError)
  const file=readFileSync(join(home,'task-'+id+'.json'),'utf8')
  assert.ok(!file.includes(secret) && !file.includes(other))
  await request(id)
  await assert.rejects(run(['approve',id],async msg=>{
    await post(id,'cancel')
    return nonce(msg)
  }),CliError)
  assert.equal((await find(id)).state,'canceled')
  const ambiguous=await grant()
  await bind(ambiguous,'')
  await request(ambiguous)
  await assert.rejects(run(['approve',ambiguous],nonce),CliError)
  assert.equal((await find(ambiguous)).state,'requested')
  const next=await grant()
  await bind(next)
  await request(next)
  await run(['approve',next],nonce)
  assert.equal((await find(next)).state,'succeeded')
  for (const text of [secret,other,'DEMO_KEY','NOT_FOR_HELPER']) assert.ok(!terminal.join('').includes(text))
})

test('lost claim and result replies are not replayed and cannot trigger a second execution', {skip:!posix},async t=>{
  const {bindTask}=await import('../cli/task-runner.mjs')
  const {owner,email,origin,b,grant,request,find}=await setup(t)
  const principal={origin,email}
  const home=realpathSync(mkdtempSync(join(tmpdir(),'kt-uncertain-')))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  writeFileSync(join(home,'profile.json'),JSON.stringify(principal),{mode:0o600})
  const send=owner.request.bind(owner)
  for (const lost of ['claim','start','finish']) {
    const id=await grant()
    await request(id)
    const task={...await find(id),orgId:b.orgId}
    const answers=['DEMO_KEY','bind']
    await bindTask(home,principal,owner,task,[realpathSync('/bin/cat')],{ask:async()=>answers.shift(),t:tr})
    let claims=0,results=0
    owner.request=async (...args)=>{
      if(args[0].endsWith('/claim')) claims++
      if(args[0].endsWith('/finish')) results++
      const out=await send(...args)
      if(args[0].endsWith('/'+lost)) throw Error('synthetic response lost')
      return out
    }
    const ask=async prompt=>prompt.match(/Enter ([0-9a-f]{8}) to confirm/)[1]
    await assert.rejects(approveTask(home,principal,owner,task,{ask,t:tr,lang:'en'}),
      e=>e.message===tr('taskUnknown'))
    assert.equal(claims,1)
    assert.equal(results,lost==='finish'?1:0)
    assert.equal((await find(id)).state,lost==='finish'?'succeeded':'claimed')
    owner.request=send
  }
})

test('a claimed request is stopped before dispatch when the sponsor leaves or the version changes',async t=>{
  const {a,b,grant,request,post,team,resource,db,owner}=await setup(t)
  const attemptId=randomUUID()
  const first=await grant()
  await request(first)
  await post(first,'claim',{attemptId,protocol:'start-v1'})
  await team.put({...resource,previous:resource,fields:[['DEMO_KEY','new']],memberIds:[]})
  await assert.rejects(post(first,'start',{attemptId}))
  const item=await team.put({vaultId:'sample',environment:'production',fields:[['DEMO_KEY','different']],memberIds:[]})
  const second=await grant({resourceId:item.id,version:item.version})
  await request(second)
  assert.equal(db.prepare('SELECT member_id FROM team_tasks WHERE id=?').get(second).member_id,b.memberId)
  const tx=async operation=>owner.request(root+'/'+second+'/'+operation,'POST',{attemptId},{'if-match':item.version})
  await owner.request(root+'/'+second+'/claim','POST',{attemptId,protocol:'start-v1'},{'if-match':item.version})
  await team.revoke(a.memberId)
  await assert.rejects(tx('start'))
  assert.equal(db.prepare('SELECT COUNT(*) n FROM team_task_starts').get().n,0)
})

test('a queued owner session expiring at the database cannot consume a task',async t=>{
  const {db,grant,request,post}=await setup(t)
  const id=await grant()
  await request(id)
  db.function('unixepoch',()=>Math.floor(Date.now()/1000)+86400)
  await assert.rejects(post(id,'claim',{attemptId:randomUUID(),protocol:'start-v1'}))
  assert.equal(db.prepare('SELECT state FROM team_tasks WHERE id=?').get(id).state,'requested')
})

test('a broken helper pipe waits for process close, then reports uncertainty',async()=>{
  const {EventEmitter}=await import('node:events')
  const {waitForDelivery}=await import('../cli/agent.mjs')
  const child=new EventEmitter()
  child.pid=1
  child.stdin=new EventEmitter()
  let attempts=0,settled=false
  child.kill=()=>{attempts++}
  child.stdin.end=()=>{}
  const outcome=waitForDelivery(child,Buffer.from('fixture')).finally(()=>{settled=true})
  child.emit('spawn')
  child.stdin.emit('error',Error('synthetic'))
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(settled,false)
  assert.equal(attempts,1)
  child.emit('close',null,'SIGKILL')
  await assert.rejects(outcome,e=>e.uncertain===true)
})

test('departure review includes sponsored tasks outside the first page and distinguishes launches from reads',async t=>{
  const {owner,db,team,a,b,grant,request,post}=await setup(t)
  const id=await grant()
  const attemptId=randomUUID()
  await request(id)
  await post(id,'claim',{attemptId,protocol:'start-v1'})
  await post(id,'start',{attemptId})
  await post(id,'finish',{attemptId,state:'succeeded'})
  for(let i=0;i<205;i++) db.prepare(`INSERT INTO team_tasks
    (id,owner_id,member_id,resource_id,version,vault_id,environment,action,state,created_at,expires_at,finished_at)
    SELECT ?,owner_id,member_id,resource_id,version,vault_id,environment,action,'canceled',created_at,expires_at,created_at
    FROM team_tasks WHERE id=?`).run(randomUUID(),id)
  const active=await grant()
  await request(active)
  const snapshot=await team.overview()
  assert.equal(snapshot.events.length,0)
  assert.equal((await owner.request(root)).tasks.length,200)
  const subject=await team.taskReview(a.memberId,snapshot.members)
  const guest=subject.find(row=>row.memberId===b.memberId)
  assert.equal(guest.granted,207)
  assert.equal(guest.requested,2)
  assert.equal(guest.dispatched,1)
  assert.equal(guest.uncertain,0)
  assert.deepEqual(guest.active.map(job=>job.id),[active])
  await team.revoke(a.memberId)
  const after=await team.taskReview(a.memberId,snapshot.members)
  assert.equal(after.find(row=>row.memberId===b.memberId).active.length,0)
  await assert.rejects(team.taskReview(a.memberId,snapshot.members.filter(m=>m.id===a.memberId)))
})

test('departure review resolves all unknown outcomes across pages, not just the latest 200 grants',async t=>{
  const {team,owner,db,a,b,resource}=await setup(t)
  const {members}=await team.overview()
  const timestamp=Date.now()-120000
  const ids=[]
  for (let i=0;i<211;i++) {
    const id=randomUUID()
    ids.push(id)
    db.prepare(`INSERT INTO team_tasks
      (id,owner_id,member_id,resource_id,version,vault_id,environment,action,state,
      created_at,expires_at,requested_at,claimed_at,attempt)
      VALUES(?,?,?,?,?,'sample','staging','check-status','claimed',?,?,?,?,?)`)
      .run(id,a.orgId,b.memberId,resource.id,resource.version,timestamp,timestamp+60000,timestamp,timestamp,randomUUID())
    if (i===0) db.prepare('INSERT INTO team_task_starts VALUES(?,?)').run(id,timestamp)
  }
  const result=await team.taskReview(a.memberId,members)
  const guest=result.find(row=>row.memberId===b.memberId)
  assert.equal(guest.uncertain,211)
  assert.equal(guest.dispatched,1)
  assert.deepEqual(guest.unresolved.map(row=>row.id),ids.slice().sort())
  assert.equal(guest.unresolved.find(row=>row.id===ids[0]).dispatchAt,timestamp)
  const send=owner.request.bind(owner)
  owner.request=async (...args)=>{
    const page=await send(...args)
    if(args[0].endsWith('/unknown')) page.next=null
    return page
  }
  await assert.rejects(team.taskReview(a.memberId,members))
})

test('revoke after claim blocks start and records not-started rather than a program failure', {skip:!posix},async t=>{
  const {owner,email,origin,grant,request,find,team,a,b}=await setup(t)
  const {bindTask}=await import('../cli/task-runner.mjs')
  const home=realpathSync(mkdtempSync(join(tmpdir(),'kt-final-')))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const principal={origin,email}
  writeFileSync(join(home,'profile.json'),JSON.stringify(principal),{mode:0o600})
  const id=await grant()
  await request(id)
  const task={...await find(id),orgId:b.orgId}
  const answers=['DEMO_KEY','bind']
  await bindTask(home,principal,owner,task,[realpathSync('/bin/cat')],{ask:async()=>answers.shift(),t:tr})
  const send=owner.request.bind(owner)
  owner.request=async(...args)=>{
    const reply=await send(...args)
    if (args[0].endsWith('/claim')) await team.revoke(a.memberId)
    return reply
  }
  await assert.rejects(approveTask(home,principal,owner,task,{
    ask:async msg=>msg.match(/Enter ([0-9a-f]{8}) to confirm/)[1],t:tr,lang:'en'
  }),err=>err.message===tr('taskStopped'))
  assert.equal((await send(root)).tasks[0].state,'stopped')
})
