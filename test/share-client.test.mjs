import assert from 'node:assert/strict'
import test from 'node:test'
import { parseShare, sealShare, openShare } from '../ui/share.js'
import { Vault } from '../ui/client.js'
import { fixture } from './local.mjs'

test('share links use independent random keys and only the selected fields round trip', async () => {
  const origin = 'https://vault.example.org'
  const fields = [['示例','プライベート'],['password','synthetic-only-42']]
  const a=await sealShare(origin,fields), b=await sealShare(origin,fields)
  assert.notEqual(a.secret,b.secret)
  assert.notEqual(a.ciphertext,b.ciphertext)
  assert.deepEqual(await openShare(origin,a.secret,a.ciphertext),fields)
  await assert.rejects(openShare(origin,b.secret,a.ciphertext))
  await assert.rejects(openShare('https://other.example.org',a.secret,a.ciphertext))
  const changed=(a.ciphertext[0]==='a'?'b':'a')+a.ciphertext.slice(1)
  await assert.rejects(openShare(origin,a.secret,changed))
  const id='a'.repeat(64)
  assert.deepEqual(parseShare('#v1.'+id+'.'+a.secret),{ id,secret:a.secret })
  assert.equal(parseShare('#v1.'+id+'.'+a.secret+'?oops'),null)
  await assert.rejects(sealShare(origin,[]))
  await assert.rejects(sealShare(origin,[['a','x'.repeat(65536)]]))
})

test('anonymous one-view claim is atomic and never stores the fragment or plaintext',async t=>{
  const {server,db,env}=fixture()
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const origin='http://127.0.0.1:'+server.address().port
  const v=new Vault(origin), password=crypto.randomUUID(),email='share@example.org'
  t.after(async()=>{await v.lock();server.close();db.close()})
  await v.setup(email,password,env.SETUP)
  await v.unlock(email,password)
  const fields=[['name','synthetic shared note']]
  const {ciphertext,secret}=await sealShare(origin,fields)
  const row=await v.request('/v1/shares','POST',{ciphertext,ttlSeconds:60,maxViews:1})
  const stored=JSON.stringify(db.prepare('select * from shares').all())
  assert.ok(!stored.includes(secret) && !stored.includes(fields[0][1]))
  const url=origin+'/v1/shares/'+row.id+'/claim'
  assert.equal((await fetch(url)).status,404)
  const replies=await Promise.all(Array.from({length:4},()=>fetch(url,{method:'POST'})))
  assert.deepEqual(replies.map(r=>r.status).sort(),[200,404,404,404])
  assert.ok(replies.every(r=>r.headers.get('cache-control')==='no-store'))
  const data=await replies.find(r=>r.ok).json()
  assert.deepEqual(await openShare(origin,secret,data.ciphertext),fields)
  assert.deepEqual((await v.request('/v1/shares')).data,[])
})

test('browser-bound one-view shares require the matching local key and cannot downgrade to a public claim',async t=>{
  const {verifyBoundShares}=await import('./share-bound.mjs')
  const {server,db,env}=fixture()
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const v=new Vault('http://127.0.0.1:'+server.address().port,null)
  t.after(async()=>{await v.lock();server.close();db.close()})
  const email='bound@example.invalid',password=crypto.randomUUID()
  await v.setup(email,password,env.SETUP)
  await v.unlock(email,password)
  await verifyBoundShares(v)
})
