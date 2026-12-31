// Public 0.6.0 source against one disposable database. Never read an
// installed app, real Cloudflare state, existing vault, or browser profile.
import test from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'
import { Vault } from '../ui/client.js'
import current from '../worker/index.js'

const revision='41cb8fe78f9b22b0a54fde4b987ecb36645faa2d'
const migration=readFileSync(new URL('../worker/schema.sql',import.meta.url),'utf8')
async function previous(t) {
  const root=mkdtempSync(join(tmpdir(),'keytomo-v060-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const archive=execFileSync('git',['-C',process.env.KEYTOMO_PREVIOUS_SOURCE || '.',
    '--no-replace-objects','archive','--format=tar',revision,'--','package.json',
    'test/local.mjs','worker','ui/*.js'],{maxBuffer:4*1024*1024})
  execFileSync('tar',['xf','-','-C',root],{input:archive})
  const load=file=>import(pathToFileURL(join(root,file)))
  return {oldWorker:(await load('worker/index.js')).default,
    Client:(await load('ui/client.js')).Vault,fixture:(await load('test/local.mjs')).fixture}
}

test('upgrade the public 0.6.0 Worker with live legacy sessions and pending offline drafts',async t=>{
  const {oldWorker,Client,fixture}=await previous(t)
  const {server,db,env}=fixture()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  const records=new Map()
  const store={getItem:key=>records.get(key)??null,setItem:(key,value)=>records.set(key,value),
    removeItem:key=>records.delete(key)}
  const old=new Client(origin,store), peer=new Client(origin,null), next=new Vault(origin,store)
  t.after(async()=>{
    for (const v of [next,peer,old]) await v.lock()
    server.close()
    db.close()
  })
  const pass=crypto.randomUUID(), email='sample@example.invalid', secret=crypto.randomUUID()
  await old.setup(email,pass,env.SETUP)
  await old.unlock(email,pass)
  await peer.unlock(email,pass)
  const file=Uint8Array.of(1,0,3,255,0)
  const folder=await old.storage().createFolder('日本語')
  const doc=await old.saveDocument({type:2,name:'Document',secureNote:{type:0},folderId:folder.id},
    new File([file],'fixture.bin'))
  await old.enableOffline()
  await old.lock()
  await old.unlockOffline(email,pass)
  const drafts=old.drafts()
  await drafts.stage({type:1,name:'Old login',login:{username:'synthetic',password:secret}})
  const [draft]=await drafts.list([])
  await drafts.stage({type:2,name:'Still pending',secureNote:{type:0}})
  await old.lock()
  await old.unlock(email,pass)
  // Fix the exact millisecond on the prior build, without editing its database.
  const at=Math.floor(Date.now()/1000)*1000+637
  t.mock.timers.enable({apis:['Date'],now:at})
  await old.drafts().apply(draft.id,draft.version)
  const original=(await peer.list()).find(row=>row.name==='Old login')
  assert.match(original.revisionDate,/[.]637Z$/)
  const rapid=await peer.save({...original,notes:'same second'})
  assert.match(rapid.revisionDate,/[.]637Z$/)
  const route='/api/ciphers/'+original.id
  const raw=await peer.request(route)
  const edit=stamp=>peer.request(route,'PUT',{...raw,lastKnownRevisionDate:stamp.replace(/[.]\d{3}Z$/,'Z'),favorite:true})
  await assert.rejects(edit(raw.revisionDate),{httpStatus:409})
  const state=()=>({
    owner:db.prepare('SELECT id,email,wrapped,stamp FROM owner').get(),
    entries:db.prepare('SELECT id,created,body FROM entries ORDER BY id').all(),
    files:db.prepare('SELECT * FROM files').all(),
    folders:db.prepare('SELECT * FROM folders').all(),
    sessions:db.prepare('SELECT * FROM sessions ORDER BY access').all(),
    receipts:db.prepare('SELECT * FROM draft_creations').all(),
  })
  const before=state()
  db.exec(migration)
  db.exec(migration)
  // The isolated old HTTP handler retains the original origin, db and keys.
  let upgradedRequests=0
  oldWorker.fetch=(...args)=>{ upgradedRequests++; return current.fetch(...args) }
  assert.ok(isDeepStrictEqual(state(),before),'Migration changed stored content or account state')
  const migrated=await peer.request(route)
  assert.equal(upgradedRequests,1)
  assert.match(migrated.revisionDate,/[.]000Z$/)
  assert.ok(migrated.revisionDate>raw.revisionDate)
  await assert.rejects(peer.save({...original,revisionDate:rapid.revisionDate}),{httpStatus:409})
  await edit(migrated.revisionDate)
  await assert.rejects(edit(migrated.revisionDate),{httpStatus:409})
  await next.unlock(email,pass)
  const rows=await next.list()
  assert.equal(rows.length,2)
  const login=rows.find(row=>row.id===original.id)
  assert.ok(login.favorite && login.login.password===secret && login.notes==='same second')
  const savedDoc=rows.find(row=>row.id===doc.id)
  assert.equal(savedDoc.folderId,folder.id)
  assert.deepEqual(await next.storage().download(savedDoc,savedDoc.attachments[0]),file)
  const [pending]=await next.drafts().list(rows)
  assert.equal(pending.name,'Still pending')
  await next.drafts().apply(pending.id,pending.version)
  assert.equal((await peer.list()).filter(row=>row.name==='Still pending').length,1)
  assert.equal((await old.list()).length,3)
})
