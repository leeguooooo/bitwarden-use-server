import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtempSync,writeFileSync,readFileSync,rmSync,realpathSync,readdirSync,chmodSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {fixture} from './local.mjs'
import {Vault} from '../ui/client.js'
import {parseMemberLink,memberResources,memberRead} from '../ui/team-client.js'
import {issueMachine,runMachine} from '../cli/machine-runner.mjs'
import {translator,CliError} from '../cli/language.mjs'

const posix=process.platform!=='win32'
const t=translator('en')
const root='/v1/team/machines'
async function setup(ctx) {
  const {db,server,env}=fixture()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  const owner=new Vault(origin,null),email='operator@example.invalid',password=randomUUID()
  const home=realpathSync(mkdtempSync(join(tmpdir(),'kt-machine-')))
  ctx.after(async()=>{await owner.lock();server.close();db.close();rmSync(home,{recursive:true,force:true})})
  const principal={origin,email}
  writeFileSync(join(home,'profile.json'),JSON.stringify(principal),{mode:0o600})
  await owner.setup(email,password,env.SETUP)
  await owner.unlock(email,password)
  const team=await owner.team()
  const sponsor=await team.invite({label:'Owner delegate'})
  const guest=await team.invite({label:'Timer',kind:'guest',sponsorId:sponsor.id,expiresAt:Date.now()+600000})
  const access=parseMemberLink(new URL(guest.link).hash)
  const value='synthetic-'+randomUUID(),other=randomUUID()
  const resource=await team.put({vaultId:'example',environment:'staging',
    fields:[['ALLOWED',value],['OTHER',other]],memberIds:[]})
  const program=[realpathSync('/usr/bin/grep'),'-Exq','^[{]"[A-Z]+":"synthetic-[0-9a-f-]+"[}]$']
  const issue=async(overrides={})=>{
    let n=0
    const ask=async (msg,hidden)=>{
      assert.ok(hidden && !msg.includes(value) && !msg.includes(other) && !msg.includes(access.token))
      if (++n===1) return 'ALLOWED'
      return msg.match(/Enter ([a-f0-9]{8}) to confirm/)[1]
    }
    return issueMachine(home,principal,owner,{memberId:guest.id,resourceId:resource.id,action:'nightly',
      minutes:5,limit:2,program,previous:null,...overrides},{ask,t,lang:'en'})
  }
  const path=id=>join(home,'machine-'+id,'credential.json')
  const file=id=>JSON.parse(readFileSync(path(id),'utf8'))
  const list=async()=> (await owner.request(root)).grants
  const find=async id=>(await list()).find(row=>row.id===id)
  const history=async id=>(await owner.request(root+'/'+id+'/runs')).runs
  const run=id=>runMachine(home,principal,id,{t,lang:'en'})
  const revoke=async id=>owner.request(root+'/'+id+'/revoke','POST',undefined,{'if-match':(await find(id)).version})
  return {db,server,env,origin,owner,team,sponsor,guest,access,value,other,resource,home,principal,password,
    program,issue,path,file,list,find,history,run,revoke}
}

test('unattended runs use only the approved projection without owner credentials or member reads',{skip:!posix},async ctx=>{
  const f=await setup(ctx)
  const id=await f.issue()
  const credential=f.file(id)
  assert.equal((await f.find(id)).state,'active')
  const disk=JSON.stringify(credential)
  const stored=JSON.stringify(f.db.prepare('SELECT * FROM team_machines').all())
  const metadata=JSON.stringify(await f.list())
  for(const secret of [f.value,f.other,f.password,f.access.token,f.access.secret]) {
    assert.ok(!disk.includes(secret) && !stored.includes(secret) && !metadata.includes(secret))
  }
  for(const secret of [credential.key,credential.token,credential.program[0],'ALLOWED','OTHER'])
    assert.ok(!stored.includes(secret) && !metadata.includes(secret))
  assert.deepEqual(await memberResources(f.origin,f.access),[])
  await assert.rejects(memberRead(f.origin,f.access,f.resource))
  await f.owner.lock()
  const first=await Promise.allSettled([f.run(id),f.run(id)])
  assert.equal(first.filter(r=>r.status==='fulfilled').length,1)
  await f.run(id)
  await assert.rejects(f.run(id),CliError)
  await f.owner.unlock(f.principal.email,f.password)
  assert.equal((await f.find(id)).state,'exhausted')
  const history=await f.history(id)
  assert.deepEqual(history.map(row=>row.state),['succeeded','succeeded'])
  assert.ok(history.every(row=>row.startedAt && row.finishedAt))
  assert.equal(f.db.prepare('SELECT count(*) n FROM team_events').get().n,0)
})

test('atomic rotation rejects stale predecessors; owner revocation and resource changes stop future runs',{skip:!posix},async ctx=>{
  const f=await setup(ctx)
  const initial=await f.issue()
  const previous={...await f.find(initial),orgId:f.access.orgId}
  const replaced=await Promise.allSettled([f.issue({previous}),f.issue({previous})])
  const ok=replaced.filter(r=>r.status==='fulfilled')
  assert.equal(ok.length,1)
  const id=ok[0].value
  assert.equal((await f.find(initial)).state,'revoked')
  await assert.rejects(f.run(initial),CliError)
  await f.run(id)
  await f.revoke(id)
  await assert.rejects(f.run(id),CliError)
  assert.equal((await f.history(id)).length,1)
  const other=await f.issue()
  await f.team.put({...f.resource,previous:f.resource,memberIds:[],fields:[['ALLOWED','replacement']]})
  await assert.rejects(f.run(other),CliError)
  assert.equal((await f.find(other)).state,'invalid')
  assert.equal((await f.history(other)).length,0)
})

test('a sponsor revoked between claim and dispatch prevents plaintext delivery',{skip:!posix},async ctx=>{
  const f=await setup(ctx)
  const id=await f.issue()
  const net=globalThis.fetch
  ctx.mock.method(globalThis,'fetch',async (url,options)=>{
    const response=await net(url,options)
    if(String(url).endsWith('/claim')) {
      assert.deepEqual(await response.clone().json(),{ok:true})
      await f.team.revoke(f.sponsor.id)
    }
    return response
  })
  await assert.rejects(f.run(id),e=>e.message===t('machineStopped'))
  const [entry]=await f.history(id)
  assert.ok(entry.startedAt===null && entry.state==='stopped')
  assert.equal((await f.find(id)).state,'invalid')
})

test('a lost claim reply leaves a local latch and a server-side unresolved receipt',{skip:!posix},async ctx=>{
  const f=await setup(ctx)
  const id=await f.issue()
  const net=globalThis.fetch
  let attempts=0
  ctx.mock.method(globalThis,'fetch',async (url,options)=>{
    const res=await net(url,options)
    if (String(url).endsWith('/claim')) {
      attempts++
      await res.arrayBuffer()
      throw Error('simulated connection loss')
    }
    return res
  })
  await assert.rejects(f.run(id),e=>e.message===t('machineUnknown'))
  await assert.rejects(f.run(id),CliError)
  assert.equal(attempts,1)
  assert.equal((await f.find(id)).state,'running')
  f.db.exec('UPDATE team_machine_runs SET claimed_at=claimed_at-61000')
  assert.equal((await f.find(id)).state,'unknown')
  assert.equal((await f.history(id))[0].state,'unknown')
  assert.ok(readdirSync(join(f.home,'machine-'+id)).includes('pending'))
})

test('unsafe file modes, expired grants and mismatched projections never start a helper',{skip:!posix},async ctx=>{
  const f=await setup(ctx)
  const first=await f.issue()
  chmodSync(f.path(first),0o644)
  await assert.rejects(f.run(first),CliError)
  assert.equal((await f.history(first)).length,0)
  const expired=await f.issue()
  f.db.prepare('UPDATE team_machines SET expires_at=created_at+1 WHERE id=?').run(expired)
  await new Promise(resolve=>setTimeout(resolve,5))
  await assert.rejects(f.run(expired),CliError)
  assert.equal((await f.find(expired)).state,'expired')
  const changed=await f.issue()
  const copy=f.file(changed)
  writeFileSync(f.path(changed),JSON.stringify({...copy,environment:'production'}))
  await assert.rejects(f.run(changed),e=>e.message===t('machineStopped'))
  assert.equal((await f.history(changed))[0].state,'stopped')
})

test('a definitive quota refusal permits a later tick without spending a run',{skip:!posix},async ctx=>{
  const f=await setup(ctx),id=await f.issue()
  const net=globalThis.fetch
  let busy=true
  ctx.mock.method(globalThis,'fetch',(url,opts)=>{
    if (busy && String(url).endsWith('/claim')) {
      busy=false
      return new Response(null,{status:429})
    }
    return net(url,opts)
  })
  await assert.rejects(f.run(id),e=>e.message===t('machineDenied'))
  assert.equal((await f.history(id)).length,0)
  await f.run(id)
  assert.equal((await f.find(id)).used,1)
})

test('a changed credential during start prevents launch',{skip:!posix},async ctx=>{
  const f=await setup(ctx),id=await f.issue()
  const net=globalThis.fetch
  ctx.mock.method(globalThis,'fetch',async (url,opts)=>{
    const res=await net(url,opts)
    if (String(url).endsWith('/start')) chmodSync(f.path(id),0o644)
    return res
  })
  await assert.rejects(f.run(id),e=>e.message===t('machineStopped'))
  assert.equal((await f.history(id))[0].state,'stopped')
})

test('a lost finish response cannot replay a completed job',{skip:!posix},async ctx=>{
  const f=await setup(ctx),id=await f.issue()
  const net=globalThis.fetch
  ctx.mock.method(globalThis,'fetch',async (url,opts)=>{
    const res=await net(url,opts)
    if (String(url).endsWith('/finish')) { await res.arrayBuffer(); throw Error() }
    return res
  })
  await assert.rejects(f.run(id),e=>e.message===t('machineUnknown'))
  await assert.rejects(f.run(id),CliError)
  assert.deepEqual((await f.history(id)).map(run=>run.state),['succeeded'])
})

test('owner session reset retires scheduled credentials',{skip:!posix},async ctx=>{
  const f=await setup(ctx),id=await f.issue()
  await f.owner.revokeSessions(f.password)
  await assert.rejects(f.run(id),CliError)
  assert.ok(f.db.prepare('SELECT revoked_at FROM team_machines WHERE id=? AND envelope IS NULL').get(id)?.revoked_at)
})

test('sponsor review includes revoked guest machines separately from human reads',{skip:!posix},async ctx=>{
  const f=await setup(ctx),id=await f.issue()
  await f.run(id)
  await f.team.revoke(f.sponsor.id)
  const {members}=await f.team.overview()
  const [row]=await f.team.machineReview(f.sponsor.id,members)
  assert.equal(row.id,id)
  assert.equal(row.memberId,f.guest.id)
  assert.equal(row.state,'invalid')
  assert.equal(row.released,1)
  assert.equal(row.uncertain,0)
})

test('machine credentials cannot read owner metadata or use a stale launch permit',{skip:!posix},async ctx=>{
  const f=await setup(ctx),id=await f.issue()
  const {token,version}=f.file(id)
  const authorization='Machine '+token
  const denied=await fetch(f.origin+root,{headers:{authorization}})
  assert.ok([400,401,403].includes(denied.status))
  const runId=randomUUID()
  const post=(verb,headers={},body={runId})=>fetch(f.origin+'/v1/machine/'+id+'/'+verb,{
    method:'POST',headers:{authorization,'content-type':'application/json','if-match':version,...headers},
    body:JSON.stringify(body)})
  assert.equal((await post('claim',{'if-match':randomUUID()})).status,409)
  assert.equal((await post('claim',{origin:f.origin})).status,400)
  assert.deepEqual(await (await post('claim')).json(),{ok:true})
  f.db.prepare('UPDATE team_machine_runs SET claimed_at=claimed_at-21000 WHERE id=?').run(runId)
  const response=await post('start')
  assert.equal(response.status,409)
  assert.ok(!(await response.text()).includes('envelope'))
  assert.equal((await post('finish',{},{runId,state:'succeeded'})).status,409)
  assert.equal((await post('finish',{},{runId,state:'stopped'})).status,200)
  assert.equal((await post('start')).status,409)
  assert.equal((await f.history(id))[0].startedAt,null)
})

test('offboarding review retains closed grants beyond the 200-entry dashboard',{skip:!posix},async ctx=>{
  const f=await setup(ctx),id=await f.issue()
  await f.run(id)
  await f.revoke(id)
  const copy=f.db.prepare(`INSERT INTO team_machines
    (id,owner_id,member_id,resource_id,version,vault_id,environment,action,created_at,expires_at,
      run_limit,token_hash,revoked_at)
    SELECT ?,owner_id,member_id,resource_id,version,vault_id,environment,action,created_at+1,
      expires_at,run_limit,?,revoked_at FROM team_machines WHERE id=?`)
  for(let i=0;i<201;i++) copy.run(randomUUID(),randomUUID(),id)
  assert.equal((await f.list()).length,200)
  assert.equal(await f.find(id),undefined)
  const {members}=await f.team.overview()
  const grants=await f.team.machineReview(f.sponsor.id,members)
  assert.equal(grants.length,202)
  assert.equal(grants.find(row=>row.id===id).released,1)
})
