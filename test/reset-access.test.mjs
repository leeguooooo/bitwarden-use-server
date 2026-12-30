import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { identity } from '../ui/crypto.js'
import { totp } from '../ui/totp.js'
import { sealShare } from '../ui/share.js'
import { parseMemberLink, memberRead } from '../ui/team-client.js'

async function setup(t) {
  const {server,db,env}=fixture()
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const url='http://127.0.0.1:'+server.address().port
  const user='reset@example.org', pass=crypto.randomUUID()
  const owner=new Vault(url), peer=new Vault(url)
  t.after(async()=>{await owner.lock();await peer.lock();server.close();db.close()})
  await owner.setup(user,pass,env.SETUP)
  await owner.unlock(user,pass)
  await peer.unlock(user,pass)
  const item=await owner.save({name:'Sample',type:2,secureNote:{type:0}})
  await owner.storage().upload(item,new File(['sample'],'sample.txt'))
  const [full]=await owner.list()
  const ticket=await owner.request('/api/ciphers/'+item.id+'/attachment/'+full.attachments[0].id)
  const {ciphertext}=await sealShare(url,[['sample','value']])
  const share=await owner.request('/v1/shares','POST',{ciphertext,ttlSeconds:600,maxViews:2})
  const team=await owner.team()
  const link=parseMemberLink(new URL((await team.invite({label:'Member'})).link).hash)
  const resource=await team.put({vaultId:'demo',environment:'sample',fields:[['K','fixture']],memberIds:[link.memberId]})
  return {db,url,user,pass,owner,peer,link,resource,ticket,share}
}
test('emergency reset is explicit, reauthenticated, atomic and preserves personal and team data',async t=>{
  const {db,url,user,pass,owner,peer,link,resource,ticket,share}=await setup(t)
  const {hash}=await identity(user,pass)
  await assert.rejects(owner.request('/v1/security/reset-access','POST',{currentHash:hash}))
  await assert.rejects(owner.resetAccess('wrong','RESET'))
  await assert.rejects(owner.resetAccess(pass,'reset'))
  db.exec("CREATE TRIGGER interrupt_reset BEFORE DELETE ON shares BEGIN SELECT RAISE(ABORT,'rollback'); END")
  await assert.rejects(owner.resetAccess(pass,'RESET'),/500/)
  assert.equal((await peer.list()).length,1)
  assert.equal((await owner.sessions()).length,2)
  assert.equal((await owner.request('/v1/shares')).data.length,1)
  assert.equal((await memberRead(url,link,resource))[0][1],'fixture')
  assert.equal(db.prepare('select count(*) n from file_tickets').get().n,1)
  db.exec('DROP TRIGGER interrupt_reset')
  await owner.resetAccess(pass,'RESET')
  await assert.rejects(peer.list())
  await assert.rejects(owner.list())
  await assert.rejects(memberRead(url,link,resource))
  assert.equal((await fetch(ticket.url)).status,404)
  assert.equal((await fetch(url+'/v1/shares/'+share.id+'/claim',{method:'POST'})).status,404)
  await owner.unlock(user,pass)
  const [restored]=await owner.list()
  assert.equal(restored.name,'Sample')
  assert.equal(new TextDecoder().decode(await owner.storage().download(restored,restored.attachments[0])),'sample')
  const team=await owner.team()
  assert.equal((await team.overview()).changes.filter(e=>e.kind==='revoke').length,1)
  assert.deepEqual(await team.read(resource),[['K','fixture']])
})

test('a recovery login alone cannot revoke all grants; fresh second factor is spent with the transaction',async t=>{
  const {db,user,pass,owner}=await setup(t)
  let time=Date.now()
  t.mock.method(Date,'now',()=>time)
  const seed=await owner.beginTotp()
  const initial=(await totp(seed.uri)).code
  await owner.enableTotp(pass,seed,initial)
  await owner.unlock(user,pass,seed.recoveryCodes[0])
  for(const value of ['',initial,seed.recoveryCodes[1]])
    await assert.rejects(owner.resetAccess(pass,'RESET',value))
  time+=30000
  const current=(await totp(seed.uri)).code
  db.exec("CREATE TRIGGER interrupt_reset BEFORE DELETE ON shares BEGIN SELECT RAISE(ABORT,'rollback'); END")
  await assert.rejects(owner.resetAccess(pass,'RESET',current),/500/)
  db.exec('DROP TRIGGER interrupt_reset')
  await owner.resetAccess(pass,'RESET',current)
  await assert.rejects(owner.unlock(user,pass,current))
  await owner.unlock(user,pass,seed.recoveryCodes[1])
  assert.equal((await owner.security()).twoFactorEnabled,true)
})
