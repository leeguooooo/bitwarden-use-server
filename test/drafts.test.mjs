import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { cacheId } from '../ui/offline.js'
import { draftId } from '../ui/drafts.js'

async function setup(t) {
  const {server,db,env} = fixture()
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>{server.close();db.close()})
  const origin = 'http://127.0.0.1:'+server.address().port
  const email='drafts@example.test',pass=crypto.randomUUID()
  const records = new Map()
  const store = {
    getItem:key=>records.get(key) ?? null,
    setItem:(key,value)=>records.set(key,value),
    removeItem:key=>records.delete(key),
  }
  const online=new Vault(origin,store), remote=new Vault(origin,null), off=new Vault(origin,store)
  await online.setup(email,pass,env.SETUP)
  await online.unlock(email,pass)
  await online.save({type:1,name:'example',notes:'before',
    login:{username:'alice',password:crypto.randomUUID(),uris:[{uri:'https://example.org'}]}})
  await online.enableOffline()
  await online.lock()
  await off.unlockOffline(email,pass)
  await remote.unlock(email,pass)
  const [item]=await off.list()
  const cache=await cacheId(origin,email)
  return {online,remote,off,item,email,pass,records,store,cache}
}
test('offline edits stay encrypted and local; disjoint online changes survive explicit approval', async t=>{
  const {online,remote,off,item,email,pass,records,cache}=await setup(t)
  const network=t.mock.method(globalThis,'fetch',()=>{throw Error('no network')})
  const notes=crypto.randomUUID()
  const drafts=off.drafts()
  const snapshot=records.get(cache)
  await drafts.stage({...item,notes})
  const [draft]=await drafts.list([item])
  assert.deepEqual(draft.fields,['notes'])
  assert.equal(draft.status,'ready')
  assert.ok(!JSON.stringify([...records]).includes(notes))
  assert.equal(records.get(cache),snapshot)
  assert.equal((await off.list())[0].notes,'before')
  await assert.rejects(drafts.stage({...item,name:'other tab'}))
  await assert.rejects(off.disableOffline(email),/草稿/)
  await assert.rejects(drafts.apply(item.id,draft.version,item.revisionDate))
  await off.lock()
  await assert.rejects(drafts.inspect(item.id,draft.version))
  assert.equal(network.mock.callCount(),0)
  network.mock.restore()
  await remote.save({...item,name:'new online title'})
  await online.unlock(email,pass)
  const [current]=await online.list()
  const active=online.drafts()
  await assert.rejects(active.apply(item.id,draft.version,item.revisionDate),/核对/)
  assert.equal((await remote.list())[0].notes,'before')
  await active.apply(item.id,draft.version,current.revisionDate)
  const [final]=await remote.list()
  assert.equal(final.name,'new online title')
  assert.equal(final.notes,notes)
  assert.deepEqual(await active.list([final]),[])
  assert.ok(!records.has(draftId(cache)))
})
test('credential groups cannot be spliced into a changed account; revocation and deletion stop writes', async t=>{
  const {online,remote,off,item,email,pass}=await setup(t)
  const draft = {...item,login:{...item.login,password:crypto.randomUUID()}}
  await off.drafts().stage(draft)
  await remote.save({...item,login:{...item.login,username:'new-user'}})
  await online.unlock(email,pass)
  const [current]=await online.list()
  const active=online.drafts()
  const [entry]=await active.list([current])
  assert.equal(entry.status,'conflict')
  assert.deepEqual(entry.blocked,['login'])
  await assert.rejects(active.apply(entry.id,entry.version,current.revisionDate))
  assert.ok((await remote.list())[0].login.password===item.login.password)
  await assert.rejects(online.changePassword(pass,crypto.randomUUID()),/草稿/)
  await remote.remove(current)
  assert.equal((await active.list(await online.list()))[0].status,'missing')
  await assert.rejects(active.apply(entry.id,entry.version,current.revisionDate))
  await active.discard(entry.id,entry.version)
  assert.deepEqual(await remote.list(),[])
})
test('response lost after commit is reconciled without replay; lock and quota interrupt staging', async t=>{
  const {online,off,item,email,pass,store,records,cache}=await setup(t)
  const change={...item,notes:'draft'}
  const stage=off.drafts().stage(change)
  await off.lock()
  await assert.rejects(stage)
  assert.ok(!records.has(draftId(cache)))
  await off.unlockOffline(email,pass)
  const quota=t.mock.method(store,'setItem',()=>{throw Error('full')})
  await assert.rejects(off.drafts().stage(change),/存储/)
  quota.mock.restore()
  await off.drafts().stage(change)
  await online.unlock(email,pass)
  const active=online.drafts()
  const [entry]=await active.list(await online.list())
  const save=online.save.bind(online)
  const writes=t.mock.method(online,'save',async row=>{await save(row);throw Error('lost response')})
  await assert.rejects(active.apply(entry.id,entry.version,item.revisionDate),/lost response/)
  const [current]=await online.list()
  assert.equal((await active.list([current]))[0].status,'applied')
  await active.apply(entry.id,entry.version,current.revisionDate)
  assert.equal(writes.mock.callCount(),1)
  assert.deepEqual(await active.list([current]),[])
})
