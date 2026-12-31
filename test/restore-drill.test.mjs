// Self-contained disaster recovery exercise. Never connect to Cloudflare or read a real profile.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID,randomBytes,createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { memberRead, memberResources, parseMemberLink } from '../ui/team-client.js'
import { sealShare } from '../ui/share.js'

const durable = ['owner','draft_creations','mfa','folders','entries','files','shelf_entries','shelf_files','version_policies','entry_versions',
  'team_members','team_resources','team_groups','team_group_versions','team_resource_direct','team_versions','team_events','team_changes',
  'mfa_window','login_denials','session_events','recovery_alerts','team_tasks','team_task_starts','team_machines','team_machine_runs']
const ephemeral = ['sessions','session_devices','session_channels','recovery_sessions','file_tickets','shares',
  'share_mail','file_stages','owner_recovery','team_group_guard']
const schema = readFileSync(new URL('../worker/schema.sql',import.meta.url),'utf8')

async function sandbox(t) {
  const { server, env, db } = fixture()
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const client = new Vault('http://127.0.0.1:' + server.address().port)
  t.after(async () => { await client.lock(); server.close(); db.close() })
  return { db, client, env }
}

function capture(db) {
  assert.equal(db.location(),null)
  return Object.fromEntries(durable.map(table=>[table,db.prepare('SELECT * FROM '+table+
    (table==='files'?' WHERE data IS NOT NULL':'')).all()]))
}

function restoreToEmptyFixture(db, snapshot) {
  const inventory=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()
  assert.deepEqual(inventory.map(row=>row.name).sort(),[...durable,...ephemeral].sort())
  assert.deepEqual(Object.keys(snapshot).sort(),[...durable].sort())
  assert.equal(db.location(), null)
  for (const table of [...durable,...ephemeral])
    assert.equal(db.prepare('SELECT count(*) AS n FROM '+table).get().n,0)
  db.exec('BEGIN')
  try {
    // Restore history and attachments without replaying mutations. Identifiers
    // come from the blank test database and the fixed list above.
    for (const {name} of db.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all()) {
      assert.match(name,/^[a-z_0-9]+$/i)
      db.exec('DROP TRIGGER "'+name+'"')
    }
    for (const table of durable) {
      const columns = db.prepare('PRAGMA table_info('+table+')').all().map(c => c.name)
      const add = db.prepare('INSERT INTO '+table+' VALUES ('+columns.map(()=>'?').join(',')+')')
      for (const row of snapshot[table]) {
        assert.deepEqual(Object.keys(row).sort(),[...columns].sort())
        if (table==='files') assert.ok(row.data)
        add.run(...columns.map(k=>row[k]))
      }
    }
    db.exec(schema)
    // Restoring an older snapshot must not turn links back on. Record each
    // restored suspension as an actual change, with the original log intact.
    db.prepare('UPDATE owner SET stamp=?').run(randomUUID())
    db.exec('UPDATE team_members SET active=0 WHERE active=1')
    // Never let a pre-restore callback amend the recovered audit trail.
    // A claim without a final receipt stays unresolved, not successful.
    db.exec(`UPDATE team_machines SET token_hash=lower(hex(randomblob(32))),envelope=NULL;
      UPDATE team_tasks SET attempt=NULL;
      UPDATE team_tasks SET state='canceled',finished_at=unixepoch()*1000 WHERE state IN ('ready','requested');
      UPDATE recovery_alerts SET lease=NULL;
    `)
    assert.equal(db.prepare('SELECT count(*) n FROM team_machines WHERE revoked_at IS NULL').get().n,0)
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

test('recover encrypted rows, files, shelf and version history without reviving prior sessions', async t => {
  const source=await sandbox(t), dest=await sandbox(t)
  const email='drill@example.org', pass=randomUUID(), body=randomUUID()
  const v=source.client
  await v.setup(email,pass,source.env.SETUP)
  await v.unlock(email,pass)
  const {id:folderId} = await v.storage().createFolder('test folder')
  for (const name of ['active','archive','trash']) {
    const record = await v.save({type:2, name, folderId, notes:'initial',secureNote:{type:0}})
    await v.versionTracking(record,true)
    const before=(await v.list()).find(item=>item.id===record.id)
    const updated=await v.save({...before,notes:body})
    await v.storage().upload(updated,new File([body+name],name+'.txt'))
    if (name !== 'active') await v.shelve((await v.list()).find(item=>item.id===record.id),name)
  }
  const current=(await v.list())[0]
  const session=source.db.prepare('SELECT access FROM sessions LIMIT 1').get()
  source.db.prepare(`INSERT INTO file_stages(id,session_hash,batch_id,position,expires,name,wrapped,size,data)
    VALUES(?,?,?,0,unixepoch()+900,?,?,65,?)`).run(randomUUID(),session.access,randomUUID(),randomUUID(),randomUUID(),randomUUID())
  source.db.prepare(`INSERT INTO files(id,entry_id,name,wrapped,size,data,reserved_version,reserved_until)
    VALUES(?,?,?,?,65,NULL,?,unixepoch()+900)`).run(randomUUID(),current.id,randomUUID(),randomUUID(),current.revisionDate)
  // The source is quiescent. Production snapshots must provide the same consistency.
  const snapshot=capture(source.db)
  assert.equal(JSON.stringify(snapshot).includes(body),false)
  assert.equal(snapshot.files.length,1)
  assert.equal(source.db.prepare('SELECT count(*) n FROM files').get().n,2)
  assert.equal(source.db.prepare('SELECT count(*) n FROM file_stages').get().n,1)
  assert.equal(Object.hasOwn(snapshot,'file_stages'),false)
  assert.ok(source.db.prepare('SELECT count(*) n FROM sessions').get().n>0)
  const broken=structuredClone(snapshot)
  broken.files[0].entry_id=randomUUID()
  assert.throws(()=>restoreToEmptyFixture(dest.db,broken))
  restoreToEmptyFixture(dest.db,snapshot)
  for (const table of ephemeral) assert.equal(dest.db.prepare('SELECT count(*) n FROM '+table).get().n,0)
  const target=dest.client
  await assert.rejects(target.unlock(email,pass))
  dest.env.PEPPER=source.env.PEPPER
  await target.unlock(email,pass)
  assert.equal((await target.list()).length,1)
  for (const bucket of ['archive','trash']) {
    const [row]=await target.shelf(bucket)
    assert.equal(row.name,bucket)
    await target.restoreShelved(row,bucket)
  }
  assert.equal((await target.storage().folders())[0].name,'test folder')
  const restored=await target.list()
  assert.equal(restored.length,3)
  for (const item of restored) {
    assert.ok(item.notes===body)
    assert.equal(item.folderId,folderId)
    const history=await target.versions(item)
    assert.equal(history.data.length,1)
    assert.equal((await target.readVersion(item,history.data[0].id)).notes,'initial')
    const data=await target.storage().download(item,item.attachments[0])
    assert.ok(new TextDecoder().decode(data)===body+item.name)
  }
  await target.save({...restored[0],notes:'after restore'})
  const revised=(await target.list()).find(item=>item.id===restored[0].id)
  assert.equal((await target.versions(revised)).data.length,2)
  assert.equal((await source.client.list()).length,1)
})

test('older backup preserves grants and receipts without reactivating member links or spent shares', async t=>{
  const source=await sandbox(t), dest=await sandbox(t)
  const v=source.client, target=dest.client
  const email='team-drill@example.org', pass=randomUUID()
  await v.setup(email,pass,source.env.SETUP)
  await v.unlock(email,pass)
  const admin=await v.team()
  const original=await admin.invite({label:'Owner-approved operator'})
  const old=parseMemberLink(new URL(original.link).hash)
  const guest=await admin.invite({label:'Temporary operator',kind:'guest',sponsorId:original.id,expiresAt:Date.now()+600000})
  const visitor=parseMemberLink(new URL(guest.link).hash)
  const fields=[['TEST_ONLY',randomUUID()]]
  const base=await admin.put({vaultId:'sandbox',environment:'example',fields,memberIds:[original.id]})
  await admin.overview()
  await admin.putGroup({label:'Temporary readers',memberIds:[guest.id],resourceIds:[base.id]})
  const saved=(await admin.overview()).resources[0]
  assert.ok((await memberRead(v.origin,old,saved))[0][1]===fields[0][1])
  const before=await admin.overview()
  const {ciphertext}=await sealShare(v.origin,fields)
  const share=await v.request('/v1/shares','POST',{ciphertext,ttlSeconds:600,maxViews:1})
  const snapshot=capture(source.db)
  assert.ok(!JSON.stringify(snapshot).includes(fields[0][1]))
  await admin.revoke(original.id)
  assert.equal((await fetch(v.origin+'/v1/shares/'+share.id+'/claim',{method:'POST'})).status,200)
  restoreToEmptyFixture(dest.db,snapshot)
  dest.env.PEPPER=source.env.PEPPER
  await assert.rejects(memberResources(target.origin,old))
  await assert.rejects(memberRead(target.origin,visitor,saved))
  assert.equal((await fetch(target.origin+'/v1/shares/'+share.id+'/claim',{method:'POST'})).status,404)
  await target.unlock(email,pass)
  const restored=await target.team()
  const report=await restored.overview()
  assert.ok(report.members.every(member=>!member.active))
  assert.deepEqual(report.groups,before.groups)
  assert.deepEqual(report.resources[0].directIds,[original.id])
  assert.deepEqual(report.events,before.events)
  assert.deepEqual(report.changes.slice(0,before.changes.length),before.changes)
  assert.deepEqual(report.changes.slice(before.changes.length).map(x=>x.kind),['revoke','revoke'])
  assert.ok((await restored.read(report.resources[0]))[0][1]===fields[0][1])
  const replacement=await restored.invite({label:'Reapproved operator'})
  const next=await restored.put({vaultId:'sandbox',environment:'example',fields,memberIds:[replacement.id],previous:saved})
  const renewed=parseMemberLink(new URL(replacement.link).hash)
  assert.ok((await memberRead(target.origin,renewed,next))[0][1]===fields[0][1])
  await assert.rejects(memberRead(target.origin,old,next))
  assert.equal((await admin.overview()).resources[0].version,saved.version)
})

test('recovery keeps task and machine evidence without reviving grants or accepting stale callbacks',async t=>{
  const source=await sandbox(t),dest=await sandbox(t)
  const v=source.client,target=dest.client,email='drill-timer@example.invalid',pass=randomUUID()
  await v.setup(email,pass,source.env.SETUP)
  await v.unlock(email,pass)
  const team=await v.team()
  const member=await team.invite({label:'Test timer'})
  const resource=await team.put({vaultId:'demo',environment:'test',fields:[['FAKE',randomUUID()]],memberIds:[]})
  const id=randomUUID(),runId=randomUUID(),taskId=randomUUID(),pending=randomUUID()
  const authorization=randomBytes(32).toString('hex')
  const tokenHash=createHash('sha256').update(authorization).digest('base64url')
  const grant={memberId:member.id,resourceId:resource.id,version:resource.version,action:'check',expiresAt:Date.now()+600000}
  await v.request('/v1/team/machines','POST',{...grant,id,tokenHash,limit:3,
    envelope:randomBytes(48).toString('base64url'),previousId:null})
  const machine=(client,verb,body)=>fetch(client.origin+'/v1/machine/'+id+'/'+verb,{
    method:'POST',headers:{authorization:'Machine '+authorization,'if-match':resource.version,
      'content-type':'application/json'},body:JSON.stringify(body)})
  assert.equal((await machine(v,'claim',{runId})).status,200)
  assert.equal((await machine(v,'start',{runId})).status,200)
  for (const id of [taskId,pending]) await v.request('/v1/team/tasks','POST',{...grant,id})
  const attempt=randomUUID()
  const now=Date.now()
  source.db.prepare("UPDATE team_tasks SET state='claimed',attempt=?,requested_at=?,claimed_at=? WHERE id=?")
    .run(attempt,now,now,taskId)
  source.db.prepare('INSERT INTO team_task_starts(task_id,started_at) VALUES(?,?)').run(taskId,now)
  const owner=source.db.prepare('SELECT id FROM owner').get()
  source.db.prepare("INSERT INTO recovery_alerts(owner_id,kind,lease,attempts) VALUES(?,'enabled',?,1)")
    .run(owner.id,randomUUID())
  source.db.prepare(`INSERT INTO owner_recovery(owner_id,origin,generation,stamp,public_key,envelope,operation)
    SELECT id,?,?,stamp,?,?,? FROM owner`).run(v.origin,randomUUID(),randomUUID(),randomUUID(),randomUUID())
  const snapshot=capture(source.db)
  const broken=structuredClone(snapshot)
  delete broken.team_machine_runs
  assert.throws(()=>restoreToEmptyFixture(dest.db,broken))
  restoreToEmptyFixture(dest.db,snapshot)
  dest.env.PEPPER=source.env.PEPPER
  await target.unlock(email,pass)
  const rows=await target.request('/v1/team/machines')
  assert.equal(rows.grants[0].state,'revoked')
  assert.equal(rows.grants[0].used,1)
  assert.equal((await machine(target,'claim',{runId:randomUUID()})).status,409)
  assert.equal((await machine(target,'finish',{runId,state:'succeeded'})).status,409)
  const entry=dest.db.prepare('SELECT envelope,token_hash FROM team_machines').get()
  assert.ok(entry.envelope===null && entry.token_hash!==tokenHash)
  await assert.rejects(target.request('/v1/team/tasks/'+taskId+'/finish','POST',
    {attemptId:attempt,state:'succeeded'},{'if-match':resource.version}),err=>err.httpStatus===409)
  assert.equal(dest.db.prepare('SELECT state FROM team_tasks WHERE id=?').get(pending).state,'canceled')
  assert.equal(dest.db.prepare('SELECT count(*) n FROM owner_recovery').get().n,0)
  assert.equal(dest.db.prepare('SELECT count(*) n FROM recovery_alerts').get().n,snapshot.recovery_alerts.length)
  assert.equal(dest.db.prepare('SELECT count(*) n FROM recovery_alerts WHERE lease IS NOT NULL').get().n,0)
  assert.equal(dest.db.prepare('SELECT count(*) n FROM team_task_starts').get().n,1)
  // Simulate elapsed time after the restore without retrying a dispatched job.
  dest.db.exec('UPDATE team_machine_runs SET claimed_at=claimed_at-61000; UPDATE team_tasks SET claimed_at=claimed_at-61000')
  const restored=await target.team()
  const {members}=await restored.overview()
  const [timer]=await restored.machineReview(member.id,members)
  assert.equal(timer.released,1)
  assert.equal(timer.uncertain,1)
  const [summary]=await restored.taskReview(member.id,members)
  assert.equal(summary.dispatched,1)
  assert.equal(summary.uncertain,1)
  assert.equal(summary.active.length,0)
  assert.equal(summary.unresolved[0].id,taskId)
})
