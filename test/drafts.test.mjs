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

test('corrupted storage requires online confirmation bound to the same blob and session',async t=>{
  const {online,off,item,email,pass,records,cache}=await setup(t)
  const id=draftId(cache)
  await off.drafts().stage({...item,notes:'demo'})
  const original=records.get(id)
  records.set(id,'damaged')
  await assert.rejects(off.drafts().list([item]))
  assert.equal(await off.drafts().recovery(),null)
  await online.unlock(email,pass)
  const remove=await online.drafts().recovery()
  records.set(id,original)
  await assert.rejects(remove())
  assert.equal(await online.drafts().recovery(),null)
  records.set(id,'damaged')
  const delayed=await online.drafts().recovery()
  await online.lock()
  await assert.rejects(delayed())
  assert.equal(records.get(id),'damaged')
  await online.unlock(email,pass)
  await (await online.drafts().recovery())()
  assert.equal(online.hasDrafts(),false)
  assert.ok(records.has(cache))
})

test('mixed manual decisions are bound to the reviewed revision and cannot split credentials',async t=>{
  const {online,remote,off,item,email,pass}=await setup(t)
  const candidate={...item,name:'local title',notes:'local notes',
    login:{...item.login,password:crypto.randomUUID()}}
  await off.drafts().stage(candidate)
  await remote.save({...item,notes:'remote notes',login:{...item.login,username:'changed account'}})
  await online.unlock(email,pass)
  const active=online.drafts()
  const [first]=await online.list()
  const [{version,blocked}]=await active.list([first])
  assert.deepEqual(blocked,['notes','login'])
  const decisions={notes:'local',login:'remote'}
  for(const invalid of [{notes:'local'},{...decisions,username:'local'},{...decisions,login:'both'}])
    await assert.rejects(active.apply(item.id,version,first.revisionDate,invalid))
  await remote.save({...first,favorite:true})
  await assert.rejects(active.apply(item.id,version,first.revisionDate,decisions))
  const [second]=await online.list()
  await active.apply(item.id,version,second.revisionDate,decisions)
  const [final]=await remote.list()
  assert.ok(final.favorite && final.name===candidate.name && final.notes===candidate.notes)
  assert.ok(final.login.username==='changed account' && final.login.password===item.login.password)
  assert.equal(online.hasDrafts(),false)
})

test('password change and a save from an older tab cannot both claim success',async t=>{
  const {online,off,item,email,pass,records,cache}=await setup(t)
  await online.unlock(email,pass)
  const entered=Promise.withResolvers(),release=Promise.withResolvers()
  const request=online.request.bind(online)
  t.mock.method(online,'request',async (...args)=>{
    if(args[0]==='/v1/security/password'){
      entered.resolve()
      await release.promise
    }
    return request(...args)
  })
  const change=online.changePassword(pass,crypto.randomUUID())
  await entered.promise
  const pending=off.drafts().stage({...item,notes:'edit from another window'})
  const rejected=assert.rejects(pending)
  release.resolve()
  await change
  await rejected
  assert.equal(records.has(cache),false)
  assert.equal(records.has(draftId(cache)),false)
})

test('remote password rotation leaves the previous encrypted draft and matching offline snapshot recoverable',async t=>{
  const {online,off,remote,item,email,pass,records,cache}=await setup(t)
  const notes=crypto.randomUUID(),next=crypto.randomUUID()
  await off.drafts().stage({...item,notes})
  await off.lock()
  const old=[records.get(cache),records.get(draftId(cache))]
  await remote.changePassword(pass,next)
  await online.unlock(email,next)
  await online.list()
  assert.ok(online.cacheError)
  assert.deepEqual([records.get(cache),records.get(draftId(cache))],old)
  await off.unlockOffline(email,pass)
  const [draft]=await off.drafts().list(await off.list())
  assert.ok((await off.drafts().inspect(item.id,draft.version)).notes===notes)
  await off.drafts().discard(item.id,draft.version)
  await online.list()
  assert.notEqual(records.get(cache),old[0])
  await assert.rejects(off.drafts().stage({...item,notes:'stale writer'}))
  assert.equal(records.has(draftId(cache)),false)
})

test('concurrent discard waits for a submitted draft and never reports a false cancellation',async t=>{
  const {online,off,item,email,pass,remote}=await setup(t)
  const notes=crypto.randomUUID()
  await off.drafts().stage({...item,notes})
  await online.unlock(email,pass)
  const [draft]=await online.drafts().list(await online.list())
  const save=online.save.bind(online)
  const entered=Promise.withResolvers(),release=Promise.withResolvers()
  t.mock.method(online,'save',async row=>{
    entered.resolve()
    await release.promise
    return save(row)
  })
  const apply=online.drafts().apply(item.id,draft.version,item.revisionDate)
  await entered.promise
  const cancel=assert.rejects(off.drafts().discard(item.id,draft.version),/重新核对/)
  release.resolve()
  await apply
  await cancel
  assert.ok((await remote.list())[0].notes===notes)
  assert.equal(online.hasDrafts(),false)
})
