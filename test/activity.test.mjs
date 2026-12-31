import assert from 'node:assert/strict'
import test from 'node:test'
import {once} from 'node:events'
import {fixture} from './local.mjs'
import {Vault} from '../ui/client.js'
import {readActivity} from '../ui/activity.js'
import {activityCommand,activityOptions} from '../cli/activity.mjs'
import {translator} from '../cli/language.mjs'

const sessionId='a'.repeat(32)
const row={seq:1,at:42,sessionId,kind:'signed_in',current:true}
const single={data:[row],through:1,droppedThrough:0,before:null}
const run=page=>readActivity(async()=>page,()=>true)

test('history validation refuses leaked metadata, bad sequences, invalid times and unexpected actions',async()=>{
  for (const bad of [{kind:'custom'}, {current:'true'}, {sessionId:'credential'},
    {at:-1}, {seq:2}, {kind:'removed'}, {email:'sensitive'}, {kind:'credentials'}])
    await assert.rejects(run({...single,data:[{...row,...bad}]}))
  for (const bad of [{data:[row,row]}, {through:0}, {droppedThrough:2}, {before:1}, {token:'sensitive'}])
    await assert.rejects(run({...single,...bad}))
  let live=true
  await assert.rejects(readActivity(async()=>{live=false;return single},()=>live))
  await assert.rejects(readActivity(async()=>single,()=>true,{from:43}))
  const first={through:41,droppedThrough:0,before:2,data:Array.from({length:40},(_,i)=>({...row,seq:41-i}))}
  for (const next of [{...single,through:42},{...single,through:41,droppedThrough:1},{...single,through:41,data:[]}]){
    let n=0
    await assert.rejects(readActivity(async()=>++n===1?first:next,()=>true))
    assert.equal(n,2)
  }
})

test('CLI validates UTC filters before unlock and emits only checked fields with unlocalized JSON',async()=>{
  assert.deepEqual(activityOptions(['--json','--after','12','--from','2026-01-01','--until','2026-01-02']),
    {json:true,after:12,from:Date.UTC(2026,0,1),until:Date.UTC(2026,0,2)})
  for(const args of [['--after','1e2'],['--json','--json'],['--from','2026-02-29'],['--until','1970-01-01'],
    ['--until'],['--after','9007199254740992'],['--from','2026-01-02','--until','2026-01-01'],['--typo']])
    assert.equal(activityOptions(args),null)
  const v={sessionEvents:()=>run(single)}
  for(const [lang,expected] of [['en','Signed in'],['zh','登录成功'],['ja','ログイン成功']]){
    const lines=[]
    const options={lang,t:translator(lang),print:s=>lines.push(s)}
    await activityCommand(v,[],options)
    assert.ok(lines.at(-1).includes(expected))
    await activityCommand(v,['--json'],options)
    assert.deepEqual(JSON.parse(lines.at(-1)).data,[row])
    await assert.rejects(activityCommand({sessionEvents:()=>{throw Error('sensitive detail')}},[],options),
      e=>!e.message.includes('sensitive'))
  }
})

test('real vault keeps the retained window, binds cursors to a session and erases events on owner deletion',async t=>{
  const {db,server,env}=fixture()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const v=new Vault('http://127.0.0.1:'+server.address().port,null)
  t.after(async()=>{await v.lock();server.close();db.close()})
  const email='history@example.invalid',password=crypto.randomUUID()
  await v.setup(email,password,env.SETUP)
  await v.unlock(email,password)
  const start=await v.sessionEvents()
  assert.equal(start.data.length,1)
  const first=start.data[0]
  assert.equal(first.sessionId,(await v.sessions())[0].id)
  const insert=db.prepare("INSERT INTO session_events(owner_id,kind) SELECT id,'reset' FROM owner")
  for(let i=0;i<507;i++)insert.run()
  const all=await v.sessionEvents()
  assert.equal(all.data.length,500)
  assert.equal(all.gap,true)
  assert.equal(all.droppedThrough,8)
  assert.equal(new Set(all.data.map(r=>r.seq)).size,500)
  assert.equal((await v.sessionEvents({after:all.through})).data.length,0)
  const request=v.request.bind(v)
  let inserted=false
  v.request=async(...args)=>{
    const result=await request(...args)
    if (!inserted && args[0].startsWith('/v1/session-events?')) {
      insert.run()
      inserted=true
    }
    return result
  }
  const incremental=await v.sessionEvents({after:300})
  v.request=request
  assert.ok(inserted)
  assert.equal(incremental.through,all.through)
  assert.equal(incremental.droppedThrough,all.droppedThrough+1)
  assert.equal(incremental.gap,false)
  assert.deepEqual(incremental.data,all.data.filter(event=>event.seq>300))
  await v.revokeSessions(password)
  await v.unlock(email,password)
  const changes=await v.sessionEvents({after:all.through+1})
  assert.equal(changes.gap,false)
  assert.deepEqual(changes.data.map(r=>r.kind).sort(),['removed','reset','signed_in'])
  await v.deleteAccount(password,'DELETE')
  assert.equal(db.prepare('SELECT count(*) n FROM session_events').get().n,0)
})

test('failed-sign-in display rejects malformed buckets, mixed cursor usage and unknown properties',async()=>{
  const {readDenials}=await import('../ui/activity.js')
  const currentBucket=Date.UTC(2026,0,2)
  const latest={at:currentBucket,credentials:64,secondFactor:1}
  const read=data=>readDenials({currentBucket,data})
  for (const invalid of [{at:currentBucket-1},{at:currentBucket+900000},{at:currentBucket-672*900000},
     {credentials:65},{secondFactor:-1},{credentials:0,secondFactor:0},{email:'untrusted'}])
    assert.throws(()=>read([{...latest,...invalid}]))
  assert.throws(()=>read([latest,latest]))
  assert.equal(activityOptions(['--failures','--after','0']),null)
  const lines=[]
  const vault={loginDenials:()=>read([latest,{at:currentBucket-900000,credentials:1,secondFactor:0}])}
  const opts={lang:'en',t:translator('en'),print:s=>lines.push(s)}
  await activityCommand(vault,['--failures'],opts)
  assert.ok(lines.some(line=>line.includes('64+')))
  assert.ok(lines.some(line=>line.includes('change your master password')))
  await activityCommand(vault,['--failures','--json','--from','2026-01-02'],opts)
  assert.deepEqual(JSON.parse(lines.at(-1)),{currentBucket,cap:64,intervalMs:900000,data:[latest]})
})
