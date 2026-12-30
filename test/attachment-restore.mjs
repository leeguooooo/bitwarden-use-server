import assert from 'node:assert/strict'
import {createBackup,previewBackup,restoreBackup,duplicateItem} from '../ui/backup.js'
// Only run against the empty loopback database created by test/workerd.mjs.
export async function exerciseFiles(v){
  assert.match(v.origin,/^http:\/\/127\.0\.0\.1:\d+$/)
  assert.equal((await v.list()).length,0)
  const capability=await v.request('/v1/attachment-sets')
  assert.equal(capability.protocol,'attachment-set-v1')
  const unit=1024*1024
  const bytes=new Uint8Array(unit)
  for(let i=0;i<unit;i+=65536) crypto.getRandomValues(bytes.subarray(i,i+65536))
  const digest=async data=>Buffer.from(await crypto.subtle.digest('SHA-256',data)).toString('hex')
  const check=await digest(bytes)
  const fileSet=[new File([bytes],'大文件.bin'),new File([],'empty.txt'),new File(['A'],'same.txt'),new File(['B'],'same.txt')]
  const item={type:1,name:'File fixture',login:{username:'synthetic',password:crypto.randomUUID()}}
  const record=await v.saveWithFiles(item,fileSet)
  const validate=async(client,row)=>{
    assert.ok(row.login.password===item.login.password)
    assert.equal(row.attachments.length,4)
    const same=[]
    assert.deepEqual(row.attachments.map(f=>f.fileName).sort(),fileSet.map(f=>f.name).sort())
    for(const file of row.attachments) {
      const data=await client.storage().download(row,file)
      if(file.fileName==='大文件.bin')assert.ok(data.length===unit && await digest(data)===check)
      else if(file.fileName==='empty.txt')assert.equal(data.length,0)
      else {assert.equal(file.fileName,'same.txt');same.push(new TextDecoder().decode(data))}
      data.fill(0)
    }
    assert.deepEqual(same.sort(),['A','B'])
  }
  const original=await v.readCommitted(record)
  await validate(v,original)
  await v.save({...original,notes:'Edited'})
  const current=(await v.list()).find(row=>row.id===record.id)
  assert.equal(current.notes,'Edited')
  await validate(v,current)
  console.log('Local D1: 1 MiB, empty and same-name attachments survived an edit')
  const password=crypto.randomUUID()
  const backup=await createBackup([current],password,v)
  const copied=await duplicateItem(v,current,'Copy')
  const clone=(await v.list()).find(row=>row.id===copied)
  assert.ok(clone.key!==current.key)
  await validate(v,clone)
  await v.remove(clone)
  await v.remove(current)
  const preview=()=>v.list().then(items=>previewBackup(backup,password,items,v))
  const first=await preview()
  assert.equal(first.items.length,1)
  const send=v.request.bind(v)
  let stopped=false
  v.request=async(path,method,...rest)=>{
    if (method==='PUT' && path.startsWith('/v1/attachment-sets/') && path.endsWith('/1')) {
      stopped=true
      throw Error('synthetic second upload interruption')
    }
    return send(path,method,...rest)
  }
  try { await assert.rejects(restoreBackup(v,first),/完整核验/) } finally { v.request=send }
  assert.ok(stopped)
  assert.equal((await v.list()).length,0)
  console.log('Local D1: no partial entry after interrupted upload')
  const again=await preview()
  let lost=false
  v.request=async(path,method,...rest)=>{
    const response=await send(path,method,...rest)
    if (method==='POST' && path.startsWith('/v1/attachment-sets/')) {
      lost=true
      throw Error('simulate lost commit reply')
    }
    return response
  }
  try { await assert.rejects(restoreBackup(v,again),/完整核验/) } finally { v.request=send }
  assert.ok(lost)
  const last=await preview()
  assert.equal(last.duplicates,1)
  assert.equal(await restoreBackup(v,last),0)
  const end=await v.list()
  assert.equal(end.length,1)
  const restored=end.find(row=>row.name===item.name)
  assert.ok(restored && restored.id!==current.id && restored.key!==current.key)
  await validate(v,restored)
  await v.remove(restored)
  assert.equal((await v.list()).length,0)
  console.log('Local D1: copy, lost response, restore read-back and deduplication OK')
}
