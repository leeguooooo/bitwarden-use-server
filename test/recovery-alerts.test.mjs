// All receivers run inside this test, on private loopback or as in-memory
// service bindings. No network access to any user, vendor or external inbox.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import test from 'node:test'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import worker from '../worker/index.js'
import { drainRecoveryAlerts } from '../worker/recovery-alerts.js'

async function setup(t) {
  const {server,db,env}=fixture()
  env.KEYTOMO_RECOVERY_PREVIEW='1'
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port
  const owner=new Vault(url,null)
  t.after(async()=>{
    await owner.lock()
    server.close()
    db.close()
  })
  const email='alerts@example.invalid',pass=crypto.randomUUID()
  await owner.setup(email,pass,env.SETUP)
  await owner.unlock(email,pass)
  const id=db.prepare('SELECT id FROM owner').get().id
  const insert=kind=>db.prepare('INSERT INTO recovery_alerts(owner_id,kind) VALUES(?,?)').run(id,kind)
  const row=()=>db.prepare('SELECT * FROM recovery_alerts ORDER BY seq DESC LIMIT 1').get()
  const advance=()=>db.prepare('UPDATE recovery_alerts SET next_attempt=0').run()
  const bind=fetch=>{
    env.RECOVERY_ALERTS_OWNER_ID=id
    env.RECOVERY_ALERTS={fetch}
  }
  return {db,env,owner,id,insert,row,advance,bind,pass,url}
}

test('an independent inbox deduplicates a lost acknowledgement; concurrent retries share one lease', async t=>{
  const {env,bind,insert,row,advance,owner}=await setup(t)
  const inbox=new Map()
  let attempts=0
  const server=createServer(async (req,res)=>{
    const parts=[]
    for await (const chunk of req) parts.push(chunk)
    const data=JSON.parse(Buffer.concat(parts))
    attempts++
    assert.deepEqual(Object.keys(data).sort(),['at','id','kind'])
    assert.equal(data.id,req.headers['idempotency-key'])
    assert.match(data.id,/^[a-f0-9]{32}$/)
    assert.equal(data.kind,'recovered')
    assert.equal(req.headers.authorization,undefined)
    assert.equal(req.headers.cookie,undefined)
    assert.equal(req.url,'/v1/events')
    if (!inbox.has(data.id)) inbox.set(data.id,data)
    else assert.deepEqual(inbox.get(data.id),data)
    if (attempts===1) return req.socket.destroy()
    res.writeHead(204,{'x-keytomo-event':data.id})
    res.end()
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const receiver='http://127.0.0.1:'+server.address().port
  bind((url,opts)=>{
    assert.equal(url,'https://recovery-notices.invalid/v1/events')
    assert.equal(opts.redirect,'error')
    return fetch(receiver+'/v1/events',opts)
  })
  insert('recovered')
  await drainRecoveryAlerts(env)
  assert.equal(attempts,1)
  assert.equal(row().delivered_at,null)
  assert.equal((await owner.security()).recoveryAlerts[0].delivery,'pending')
  assert.equal(attempts,1)
  advance()
  await Promise.all([worker.scheduled({},env),worker.scheduled({},env),drainRecoveryAlerts(env)])
  assert.equal(attempts,2)
  assert.equal(inbox.size,1)
  assert.equal((await owner.security()).recoveryAlerts[0].delivery,'delivered')
  assert.ok(row().delivered_at)
  assert.equal(row().lease,null)
})

test('failed delivery stays visible, exhausts retries and never sends to a different owner',async t=>{
  const {owner,env,id,bind,insert,row,advance}=await setup(t)
  let attempts=0
  bind(async()=>{
    attempts++
    return new Response(null,{status:204,headers:{'x-keytomo-event':'different'}})
  })
  env.RECOVERY_ALERTS_OWNER_ID=crypto.randomUUID()
  insert('authorized')
  assert.equal((await owner.security()).recoveryAlerts[0].delivery,'unconfigured')
  assert.equal(attempts,0)
  env.RECOVERY_ALERTS_OWNER_ID=id
  for (let i=0;i<12;i++) {
    advance()
    await worker.scheduled({},env)
  }
  assert.equal(attempts,8)
  assert.equal(row().delivered_at,null)
  assert.equal((await owner.security()).recoveryAlerts[0].delivery,'failed')
  delete env.KEYTOMO_RECOVERY_PREVIEW
  insert('enabled')
  await worker.scheduled({},env)
  assert.equal(attempts,8)
  assert.equal((await owner.security()).recoveryAlerts,undefined)
})

test('bounded event history is private to the authenticated owner and survives a stale lease',async t=>{
  const {env,owner,db,bind,insert,row,url}=await setup(t)
  await assert.rejects(new Vault(url,null).security())
  for(let i=0;i<260;i++) insert('enabled')
  assert.equal(db.prepare('SELECT count(*) n FROM recovery_alerts').get().n,260)
  assert.equal((await owner.security()).recoveryUndelivered,260)
  const {recoveryAlerts}=await owner.security()
  assert.equal(recoveryAlerts.length,50)
  assert.equal(recoveryAlerts[0].id,row().event_id)
  assert.equal(new Set(recoveryAlerts.map(x=>x.id)).size,50)
  db.exec("UPDATE recovery_alerts SET lease='expired',next_attempt=1,attempts=1")
  bind(async (_,init)=>new Response(null,{status:204,headers:{'x-keytomo-event':init.headers['idempotency-key']}}))
  await drainRecoveryAlerts(env)
  assert.equal(row().attempts,2)
  assert.equal(db.prepare('SELECT count(*) n FROM recovery_alerts WHERE delivered_at IS NOT NULL').get().n,4)
  db.exec('UPDATE recovery_alerts SET delivered_at=1 WHERE seq>1 AND delivered_at IS NULL')
  assert.equal(db.prepare('SELECT count(*) n FROM recovery_alerts WHERE delivered_at IS NOT NULL').get().n,250)
  assert.equal(db.prepare('SELECT seq FROM recovery_alerts WHERE delivered_at IS NULL').get().seq,1)
})

test('missing alert migration blocks recovery only and preserves normal security controls',async t=>{
  const {owner,db}=await setup(t)
  const {readFileSync}=await import('node:fs')
  const schema=readFileSync(new URL('../worker/schema.sql',import.meta.url),'utf8')
  for (const drop of ['DROP TRIGGER recovery_alert_revoked_v2','DROP TABLE recovery_alerts']) {
    db.exec(drop)
    const status=await owner.security()
    assert.equal(status.recoveryMigrationRequired,true)
    assert.equal(status.sessions,1)
    await assert.rejects(owner.request('/v1/recovery/status'),e=>e.httpStatus===503)
    await assert.rejects(owner.request('/v1/recovery/enroll','POST',{}),e=>e.httpStatus===503)
    db.exec(schema)
    db.exec(schema)
    assert.deepEqual((await owner.security()).recoveryAlerts,[])
  }
})
