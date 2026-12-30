// Self-contained disaster recovery exercise. Never connect to Cloudflare or read a real profile.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'

const durable = ['owner','mfa','folders','entries','files','shelf_entries','shelf_files','version_policies','entry_versions']
const ephemeral = ['sessions','session_devices','session_channels','recovery_sessions','file_tickets']
const schema = readFileSync(new URL('../worker/schema.sql',import.meta.url),'utf8')

async function sandbox(t) {
  const { server, env, db } = fixture()
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const client = new Vault('http://127.0.0.1:' + server.address().port)
  t.after(async () => { await client.lock(); server.close(); db.close() })
  return { db, client, env }
}

function restoreToEmptyFixture(db, snapshot) {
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
      for (const row of snapshot[table]) add.run(...columns.map(k=>row[k]))
    }
    db.exec(schema)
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
  // The source is quiescent. Production snapshots must provide the same consistency.
  const snapshot=Object.fromEntries(durable.map(table=>[table,source.db.prepare('SELECT * FROM '+table).all()]))
  assert.equal(JSON.stringify(snapshot).includes(body),false)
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
