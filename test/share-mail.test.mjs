import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {fixture} from './local.mjs'
import {Vault} from '../ui/client.js'
import {prepareMailShare,parseMailShare,openShare,parseShare,parseBoundShare} from '../ui/share.js'

async function setup(t) {
  const {server,db,env}=fixture()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  const v=new Vault(origin,null),owner='owner@example.invalid',pass=crypto.randomUUID()
  t.after(async()=>{await v.lock();server.close();db.close()})
  await v.setup(owner,pass,env.SETUP)
  await v.unlock(owner,pass)
  const sent=[]
  env.SHARE_FROM='sender@example.invalid'
  env.SHARE_MAIL={send:async mail=>{sent.push(mail);return {messageId:'synthetic'}}}
  const email='Recipient+tag@EXAMPLE.invalid'
  const fields=[['test',crypto.randomUUID()]]
  const path='/v1/shares'
  const share=await prepareMailShare(origin,fields,email)
  const input={...share.body,ttlSeconds:1800,maxViews:1}
  async function create(maxViews=1) {
    const row=await v.request(path,'POST',{...input,maxViews})
    const hash=await share.fragment(row)
    assert.equal(parseShare(hash),null)
    assert.equal(parseBoundShare(hash),null)
    const link=parseMailShare(hash)
    assert.equal(row.emailBound,true)
    const post=(op,data,request=link.request)=>fetch(origin+path+'/'+row.id+'/'+op,{
      method:'POST',headers:{authorization:'ShareMail '+request,'content-type':'application/json',origin},
      body:JSON.stringify(data),
    })
    const send=async(recipient=email)=> {
      const response=await post('request-code',{email:recipient,language:'en'})
      assert.equal(response.status,200)
      const body=await response.json()
      assert.deepEqual(Object.keys(body),['challenge'])
      return body.challenge
    }
    const claim=(challenge,code)=>post('claim-code',{challenge,code})
    const latest=()=>sent.at(-1).text.split('\n')[0]
    const nextWindow=()=>db.prepare('UPDATE share_mail SET next_send=0 WHERE share_id=?').run(row.id)
    return {row,link,send,claim,post,latest,nextWindow}
  }
  return {db,v,env,origin,owner,pass,sent,email,fields,create,path,share,input}
}

test('email shares are optional and fail closed without mail, valid address or verified server response',async t=>{
  const {env,v,input,path,share,db}=await setup(t)
  assert.deepEqual(await v.request('/v1/share-options'),{email:true})
  const mail=env.SHARE_MAIL
  delete env.SHARE_MAIL
  assert.deepEqual(await v.request('/v1/share-options'),{email:false})
  await assert.rejects(v.request(path,'POST',input),e=>e.httpStatus===503)
  env.SHARE_MAIL=mail
  for (const recipientEmail of ['invalid','x@y.invalid\r\nCc:test@other.invalid','a@b.invalid,c@d.invalid',
    'x@host','@host.invalid','a..b@a.invalid','a@a..invalid'])
    await assert.rejects(v.request(path,'POST',{...input,recipientEmail}),e=>e.httpStatus===422)
  await assert.rejects(share.fragment({id:'a'.repeat(64)}))
  db.exec("CREATE TRIGGER skip_proof BEFORE INSERT ON share_mail BEGIN SELECT RAISE(IGNORE); END")
  await assert.rejects(v.request(path,'POST',input))
  assert.deepEqual((await v.request(path)).data,[])
})

test('mailbox proof is separate from the link and exactly one concurrent claimant receives ciphertext',async t=>{
  const {origin,v,sent,email,db,fields,create,path}=await setup(t)
  const {row,link,send,claim,post,latest}=await create()
  const stored=()=>JSON.stringify(db.prepare('SELECT * FROM shares JOIN share_mail ON id=share_id').all())
  const base=origin+path+'/'+row.id
  for(const endpoint of ['/claim','/claim-bound']) assert.equal((await fetch(base+endpoint,{method:'POST'})).status,404)
  assert.equal(sent.length,0)
  await send('unknown@example.invalid')
  await send(email.toLowerCase())
  await post('request-code',{email,language:'en'},'A'.repeat(43))
  assert.equal(sent.length,0)
  const challenge=await send()
  assert.equal(sent.length,1)
  const code=latest()
  assert.match(code,/^[0-9]{8}$/)
  assert.equal(sent[0].to,'Recipient+tag@example.invalid')
  for(const secret of [link.secret,link.request,row.id,fields[0][1],challenge])
    assert.ok(!JSON.stringify(sent).includes(secret))
  for(const secret of [link.secret,link.request,fields[0][1],email,sent[0].to])
    assert.ok(!stored().includes(secret))
  assert.notEqual(db.prepare('SELECT code_hash FROM share_mail').get().code_hash,code)
  await send()
  assert.equal(sent.length,1)
  assert.equal((await claim(crypto.randomUUID(),code)).status,404)
  assert.deepEqual((await v.request(path)).data,[row])
  const replies=await Promise.all([claim(challenge,code),claim(challenge,code)])
  assert.deepEqual(replies.map(r=>r.status).sort(),[200,404])
  const response=await replies.find(r=>r.ok).json()
  assert.deepEqual(Object.keys(response),['ciphertext'])
  assert.deepEqual(await openShare(origin,link.secret,response.ciphertext),fields)
  for (const table of ['shares','share_mail']) assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0)
})

test('expiry, bounded verification, new code, replay and revocation never grant an extra view',async t=>{
  const {v,sent,db,create,path}=await setup(t)
  const {row,send,claim,latest,nextWindow}=await create(3)
  const first=await send(),code=latest()
  const wrong=code==='12345678'?'87654321':'12345678'
  for(let i=0;i<5;i++)assert.equal((await claim(first,wrong)).status,404)
  assert.equal((await claim(first,code)).status,404)
  nextWindow()
  const second=await send()
  db.exec('UPDATE share_mail SET valid_until=unixepoch()')
  assert.equal((await claim(second,latest())).status,404)
  nextWindow()
  const third=await send()
  assert.equal((await claim(second,latest())).status,404)
  assert.equal((await claim(third,latest())).status,200)
  assert.equal((await claim(third,latest())).status,404)
  assert.equal((await v.request(path)).data[0].remainingViews,2)
  nextWindow()
  const fourth=await send()
  await v.request(path+'/'+row.id,'DELETE')
  assert.equal((await claim(fourth,latest())).status,404)
  assert.equal(sent.length,4)
  assert.equal(db.prepare('SELECT count(*) n FROM share_mail').get().n,0)
})

test('delivery failure invalidates its code and access reset retires the pending challenge',async t=>{
  const {env,create,v,pass,db}=await setup(t)
  const {send,claim,nextWindow}=await create()
  let code
  env.SHARE_MAIL.send=async mail=>{code=mail.text.slice(0,8);throw Error('simulated provider timeout')}
  const lost=await send()
  assert.equal((await claim(lost,code)).status,404)
  nextWindow()
  env.SHARE_MAIL.send=async mail=>{code=mail.text.slice(0,8)}
  const pending=await send()
  await v.resetAccess(pass,'RESET')
  assert.equal((await claim(pending,code)).status,404)
  assert.equal(db.prepare('SELECT count(*) n FROM share_mail').get().n,0)
})

test('incomplete migration cannot create or deliver a code for unusable shares',async t=>{
  const {db,v,create,sent,input,path}=await setup(t)
  const existing=await create()
  db.exec('DROP TRIGGER share_mail_redeem')
  assert.deepEqual(await v.request('/v1/share-options'),{email:false})
  await assert.rejects(v.request(path,'POST',input),err=>err.httpStatus===503)
  await existing.send()
  assert.equal(sent.length,0)
  assert.equal((await v.request(path)).data.length,1)
})

test('a late failed delivery cannot clear a newer challenge or consume another view',async t=>{
  const {env,create,v,path}=await setup(t)
  const {row,send,claim,nextWindow}=await create(2)
  let release,notify
  const pending=new Promise(resolve=>{release=resolve})
  const waiting=new Promise(resolve=>{notify=resolve})
  let latest
  env.SHARE_MAIL.send=async mail=>{
    if (!latest) {
      latest=mail.text.slice(0,8)
      notify()
      await pending
      throw Error('late delivery refusal')
    }
    latest=mail.text.slice(0,8)
  }
  const first=send()
  await waiting
  nextWindow()
  const second=await send()
  release()
  await first
  assert.equal((await claim(second,latest)).status,200)
  assert.equal((await v.request(path)).data.find(s=>s.id===row.id).remainingViews,1)
})

test('a mail share bounds sends and expiry rejects both issuing and redeeming codes',async t=>{
  const {sent,db,create}=await setup(t)
  const {send,claim,latest,nextWindow}=await create()
  db.exec('UPDATE share_mail SET sent=19')
  const challenge=await send()
  nextWindow()
  await send()
  assert.equal(sent.length,1)
  assert.equal(db.prepare('SELECT sent FROM share_mail').get().sent,20)
  db.exec("UPDATE shares SET expires_at='2000-01-01T00:00:00.000Z'; UPDATE share_mail SET sent=0")
  await send()
  assert.equal(sent.length,1)
  assert.equal((await claim(challenge,latest())).status,404)
})
