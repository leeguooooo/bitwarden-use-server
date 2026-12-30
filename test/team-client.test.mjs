import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Vault } from '../ui/client.js'
import { fixture } from './local.mjs'
import { parseMemberLink,memberResources,memberRead } from '../ui/team-client.js'

async function tenant(t) {
  const { db,env,server }=fixture()
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  const owner=new Vault(origin)
  t.after(async()=>{await owner.lock();server.close();db.close()})
  const pass=crypto.randomUUID(),email='owner@example.org'
  await owner.setup(email,pass,env.SETUP)
  await owner.unlock(email,pass)
  const team=await owner.team()
  return {db,env,owner,team,origin,pass,email}
}
const credential=invite=>parseMemberLink(new URL(invite.link).hash)

test('team members can only read the selected encrypted environment, without personal vault access',async t=>{
  const {db,owner,team,origin,pass,email}=await tenant(t)
  await owner.save({name:'Private',type:2,secureNote:{type:0},notes:'private-only'})
  const ops=await team.invite({label:'Example operator'})
  const developer=await team.invite({label:'Example developer'})
  const a=credential(ops), b=credential(developer)
  assert.ok(a && b)
  const liveFields=[['KEY_ONE','synthetic-production']]
  const prod=await team.put({vaultId:'web',environment:'production',fields:liveFields,memberIds:[a.memberId]})
  const testFields=[['KEY_ONE','synthetic-testing']]
  const stage=await team.put({vaultId:'web',environment:'staging',fields:testFields,memberIds:[b.memberId]})
  const {resources,members}=await team.overview()
  assert.equal(resources.length,2)
  assert.ok(members.some(m=>m.label==='Example operator'))
  assert.ok(!JSON.stringify(members).includes(a.secret))
  const dump=JSON.stringify(['team_members','team_resources','team_events'].flatMap(table=>db.prepare('select * from '+table).all()))
  for (const value of ['Example operator','synthetic-production','synthetic-testing',a.token,a.secret,b.token,b.secret,'KEY_ONE'])
    assert.ok(!dump.includes(value))
  assert.deepEqual(await team.read(prod),liveFields)
  await assert.rejects(team.read({...prod,memberIds:[b.memberId]}))
  await assert.rejects(team.put({vaultId:'web',environment:'staging',fields:liveFields,memberIds:[a.memberId],previous:prod}))
  const saved = await owner.request('/v1/team/resources/'+prod.id)
  const {ownerWrapped}=saved
  await assert.rejects(owner.request('/v1/team/resources/'+prod.id,'PUT',{
    id:prod.id,version:crypto.randomUUID(),vaultId:'web',environment:'staging',ownerWrapped,envelopes:[]
  },{'if-match':prod.version}))
  const originalRequest=owner.request.bind(owner)
  owner.request=async (...args)=>{
    const result=await originalRequest(...args)
    if (result.ownerWrapped) result.memberIds=[b.memberId]
    return result
  }
  await assert.rejects(team.read({...prod,memberIds:[b.memberId]}))
  owner.request=originalRequest
  const [visible]=await memberResources(origin,a)
  assert.equal(visible.id,prod.id)
  assert.equal((await memberResources(origin,b))[0].id,stage.id)
  assert.deepEqual(await memberRead(origin,a,visible),liveFields)
  await assert.rejects(memberRead(origin,b,prod))
  assert.equal((await team.overview()).events.length,1)
  for(const path of ['/v1/items','/api/sync','/v1/team','/v1/devices']) {
    const res=await fetch(origin+path,{headers:{Authorization:'Team '+a.token}})
    assert.equal(res.status,401)
  }
  const rotated=await team.put({vaultId:'web',environment:'production',fields:[['KEY_ONE','changed']],memberIds:[b.memberId],previous:prod})
  await assert.rejects(memberRead(origin,a,prod))
  await assert.rejects(team.remove(prod))
  assert.equal((await memberResources(origin,a)).length,0)
  await assert.rejects(memberRead(origin,b,prod))
  assert.equal((await team.overview()).events.length,1)
  assert.deepEqual(await memberRead(origin,b,rotated),[['KEY_ONE','changed']])
  await owner.lock()
  await assert.rejects(team.overview())
  await owner.unlock(email,pass)
  await assert.rejects(team.read(rotated))
  const current=await owner.team()
  assert.deepEqual(await current.read(rotated),[['KEY_ONE','changed']])
  await current.revoke(b.memberId)
  await assert.rejects(memberResources(origin,b))
  assert.equal((await current.overview()).events.length,2)
  assert.equal((await owner.list()).length,1)
})

test('guest loses access on sponsor departure and owner deletion revokes every team link',async t=>{
  const {team,origin,owner,pass,env}=await tenant(t)
  const sponsor=await team.invite({label:'Sponsor'})
  const guest=credential(await team.invite({label:'Guest',kind:'guest',sponsorId:sponsor.id,expiresAt:Date.now()+90000}))
  const second=credential(await team.invite({label:'Peer'}))
  const resource=await team.put({vaultId:'worker',environment:'test',fields:[['DEMO','test-only']],memberIds:[guest.memberId,second.memberId]})
  await assert.rejects(memberRead(origin,{...guest,secret:second.secret},resource))
  await assert.rejects(memberRead(origin,{...guest,memberId:second.memberId},resource))
  env.AUTH_LIMIT={limit:async()=>({success:false})}
  await assert.rejects(memberResources(origin,guest))
  delete env.AUTH_LIMIT
  assert.deepEqual(await memberRead(origin,guest,resource),[['DEMO','test-only']])
  await team.revoke(sponsor.id)
  await assert.rejects(memberRead(origin,guest,resource))
  assert.deepEqual(await memberRead(origin,second,resource),[['DEMO','test-only']])
  await owner.deleteAccount(pass,'DELETE')
  await assert.rejects(memberResources(origin,second))
})
