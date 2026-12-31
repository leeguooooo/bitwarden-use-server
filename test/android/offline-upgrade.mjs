// Exercise the actual historical WebView storage codecs. No Android device,
// existing profiles, external services or private data are used by this test.
import {execFileSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {once} from 'node:events'
import test from 'node:test'
import assert from 'node:assert/strict'
import {Vault} from '../../ui/client.js'
import {fixture} from '../local.mjs'

const sources=[
  ['0.4.1','4d2602d587123b55916f2050e641bf14021ab500',false],
  ['0.5.0','5aa5035bbaf193ac2f7836e329042acfd6433837',true],
]
async function previousClient(t,sha,hasDrafts) {
  const dir=mkdtempSync(join(tmpdir(),'keytomo-old-codec-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const repo=process.env.KEYTOMO_OLD_CHECKOUTS ? join(process.env.KEYTOMO_OLD_CHECKOUTS,sha) : '.'
  writeFileSync(join(dir,'package.json'),'{"type":"module"}')
  for (const name of ['client','storage','crypto','offline',...(hasDrafts?['drafts']:[])]) {
    const source=execFileSync('git',['-C',repo,'--no-replace-objects','cat-file','blob',sha+':ui/'+name+'.js'])
    writeFileSync(join(dir,name+'.js'),source,{flag:'wx',mode:0o600})
  }
  return (await import(pathToFileURL(join(dir,'client.js')))).Vault
}
for(const [label,sha,hasDrafts] of sources) test('upgrade encrypted snapshot from '+label,async t=>{
  const Previous=await previousClient(t,sha,hasDrafts)
  const {db,env,server}=fixture()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  const records=new Map()
  const store={getItem:k=>records.get(k)??null,setItem:(k,v)=>records.set(k,v),removeItem:k=>records.delete(k)}
  const email='upgrade@example.invalid', pass=crypto.randomUUID()
  const secret=crypto.randomUUID(), note=crypto.randomUUID()
  const old=new Previous(origin,store), next=new Vault(origin,store), peer=new Vault(origin,null)
  t.after(async()=>{
    for(const client of [old,next,peer]) await client.lock()
    server.close()
    db.close()
  })
  await old.setup(email,pass,env.SETUP)
  await old.unlock(email,pass)
  await old.save({type:1,name:'Synthetic',login:{username:'reader',password:secret},notes:'initial'})
  await old.enableOffline()
  await old.lock()
  await old.unlockOffline(email,pass)
  const [original]=await old.list()
  if (hasDrafts) await old.drafts().stage({...original,notes:note})
  await old.lock()
  const before=[...records]
  const offline=t.mock.method(globalThis,'fetch',()=>{throw Error('Unexpected network request')})
  await assert.rejects(next.unlockOffline(email,pass+'-wrong'))
  await next.unlockOffline(email,pass)
  assert.equal(next.canCreateOffline,false)
  const [copy]=await next.list()
  assert.ok(copy.id===original.id && copy.key===original.key && copy.login.password===secret)
  await assert.rejects(next.drafts().stage({type:1,name:'Not yet bound'}))
  const pending=await next.drafts().list([copy])
  assert.equal(pending.length,hasDrafts?1:0)
  if(hasDrafts) assert.ok((await next.drafts().inspect(copy.id,pending[0].version)).notes===note)
  await next.lock()
  assert.deepEqual([...records],before)
  assert.equal(offline.mock.callCount(),0)
  offline.mock.restore()

  await peer.unlock(email,pass)
  await peer.save({...original,notes:'changed elsewhere'})
  await next.unlock(email,pass)
  const [changed]=await next.list()
  assert.equal(changed.notes,'changed elsewhere')
  if(hasDrafts) {
    const queue=next.drafts()
    const [draft]=await queue.list([changed])
    assert.equal(draft.status,'conflict')
    await assert.rejects(queue.apply(copy.id,draft.version,changed.revisionDate))
    await queue.apply(copy.id,draft.version,changed.revisionDate,{notes:'local'})
    assert.ok((await peer.list())[0].notes===note)
  }
  await next.lock()
  await next.unlockOffline(email,pass)
  assert.equal(next.canCreateOffline,true)
  await next.drafts().stage({type:2,secureNote:{type:0},name:'New after upgrade',notes:note})
  await next.lock()
  for(const value of records.values()) assert.ok(![secret,note,pass].some(s=>value.includes(s)))
  await next.unlock(email,pass)
  const items=await next.list()
  assert.equal(items.length,1)
  const [fresh]=await next.drafts().list(items)
  assert.equal(fresh.status,'new')
  await next.drafts().apply(fresh.id,fresh.version)
  const rows=await peer.list()
  assert.equal(rows.length,2)
  assert.ok(rows.find(r=>r.id===original.id).login.password===secret)
  assert.ok(rows.find(r=>r.id!==original.id).notes===note)
})
