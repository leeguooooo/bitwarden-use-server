// Only accepts the disposable loopback fixture used by our Worker tests.
import assert from 'node:assert/strict'
import {
  newReceiver,receivingCode,checkReceiver,prepareShare,parseBoundShare,parseShare,openShare,unlockBoundShare,
} from '../ui/share.js'

export async function verifyBoundShares(v) {
  const origin=v.origin
  assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
  const pair=await newReceiver()
  assert.equal(pair.privateKey.extractable,false)
  const code=await receivingCode(origin,pair.publicKey)
  assert.match((await checkReceiver(origin,code)).fingerprint,/^[a-f0-9]{4}( [a-f0-9]{4}){5}$/)
  await assert.rejects(checkReceiver('https://other.example.invalid',code))
  await assert.rejects(checkReceiver(origin,code+'.'))
  const fields=[['Example','synthetic-'+crypto.randomUUID()]]
  await assert.rejects(prepareShare(origin,fields,''))
  const prepared=await prepareShare(origin,fields,code)
  const input={...prepared.body,ttlSeconds:300,maxViews:1}
  const path='/v1/shares'
  assert.deepEqual(Object.keys(prepared.body).sort(),['ciphertext','proofHash'])
  for(const invalid of [null,'',123,prepared.body.proofHash+'a','b'.repeat(43)])
    await assert.rejects(v.request(path,'POST',{...input,proofHash:invalid}),err=>err.httpStatus===422)
  const share=await v.request(path,'POST',input)
  assert.equal(share.recipientBound,true)
  const list=async()=> (await v.request(path)).data.find(row=>row.id===share.id)
  const meta=await list()
  assert.deepEqual(meta,share)
  assert.deepEqual(Object.keys(meta).sort(),['createdAt','expiresAt','id','maxViews','recipientBound','remainingViews'])
  await assert.rejects(prepared.fragment({...share,recipientBound:false}))
  const hash=await prepared.fragment(share)
  const ref=parseBoundShare(hash)
  assert.equal(parseShare(hash),null)
  assert.equal(ref.id,share.id)
  assert.equal(parseBoundShare(hash+'?leak'),null)
  await assert.rejects(unlockBoundShare(origin,{...ref,id:'a'.repeat(64)},pair.privateKey))
  await assert.rejects(unlockBoundShare('https://other.example.invalid',ref,pair.privateKey))
  const {secret,proof}=await unlockBoundShare(origin,ref,pair.privateKey)
  for(const privateValue of [secret,proof,fields[0][1],code]) {
    assert.ok(!hash.includes(privateValue))
    assert.ok(!JSON.stringify(input).includes(privateValue))
  }
  const url=origin+path+'/'+share.id+'/claim'
  const claim=(proof,options={})=>fetch(url+'-bound',{method:'POST',
    headers:{authorization:'Share '+proof},...options})
  assert.equal((await fetch(url,{method:'POST'})).status,404)
  assert.equal((await claim('a'.repeat(42)+'A')).status,404)
  assert.equal((await claim(proof,{headers:{authorization:'Share '+proof,origin:'https://other.example.invalid'}})).status,404)
  assert.equal((await claim(proof,{body:'extra'})).status,404)
  assert.equal((await list()).remainingViews,1)
  const results=await Promise.all([claim(proof),claim(proof)])
  assert.deepEqual(results.map(row=>row.status).sort(),[200,404])
  const body=await results.find(row=>row.ok).json()
  assert.deepEqual(Object.keys(body),['ciphertext'])
  assert.deepEqual(await openShare(origin,secret,body.ciphertext),fields)
  assert.equal(await list(),undefined)
  const revoked=await v.request(path,'POST',input)
  await v.request(path+'/'+revoked.id,'DELETE')
  assert.equal((await fetch(origin+path+'/'+revoked.id+'/claim-bound',{
    method:'POST',headers:{authorization:'Share '+proof}})).status,404)
}
