// A disposable 1PUX source and an independently keyed restore destination.
// Keep plaintext, passwords and exported archive bytes out of test output.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { readFileSync,statSync,writeFileSync } from 'node:fs'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { readImport, importPreview } from '../ui/migration.js'
import { compareDocuments, migrate } from '../ui/tools.js'
import { createBackup, previewBackup, restoreBackup } from '../ui/backup.js'

const expected=new Map([['receipt.bin',Buffer.of(0,1,128,255)],['空白.txt',Buffer.alloc(0)]])
const title='Migrated attachments'
const fields=item=>item.fields.map(({name,type,value})=>({name,type,value}))

async function archive() {
  const {env,server,db}=fixture()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const v=new Vault('http://127.0.0.1:'+server.address().port)
  const email='source@example.invalid',secret=crypto.randomUUID(),password=crypto.randomUUID()
  try {
    await v.setup(email,secret,env.SETUP)
    await v.unlock(email,secret)
    const bytes=execFileSync('python3',['-B','-c',`
import io,json,sys,zipfile
z=io.BytesIO()
with zipfile.ZipFile(z,'w',zipfile.ZIP_DEFLATED) as f:
    fields=[]
    for key,name,data in [('one','receipt.bin',bytes([0,1,128,255])),('two','空白.txt',b'')]:
        f.writestr('files/'+key+'___'+name,data)
        fields.append(dict(title='Proof',value=dict(file=dict(documentId=key,fileName=name,decryptedSize=len(data)))))
    item=dict(categoryUuid='001',state='active',overview=dict(title='Migrated attachments',url='https://example.test/'),
        details=dict(loginFields=[dict(designation='username',fieldType='T',value='source-user'),
                                 dict(designation='password',fieldType='P',value='fixture-secret')],
                     sections=[dict(title='Receipts',fields=fields)]))
    f.writestr('export.attributes',json.dumps(dict(version=3)))
    f.writestr('export.data',json.dumps(dict(accounts=[dict(vaults=[dict(items=[item])])])))
sys.stdout.buffer.write(z.getvalue())
`])
    let parsed
    try { parsed=await readImport(bytes) } finally { bytes.fill(0) }
    const plan=await compareDocuments(v,importPreview(parsed,[]),[])
    assert.equal(plan.attached,2)
    assert.equal(await migrate(v,plan),1)
    const all=await v.list()
    return {backup:await createBackup(all,password,v),password,original:all[0].id}
  } finally {
    await v.lock()
    server.close()
    db.close()
  }
}

export async function restoreForInterop(v) {
  const {backup,password,original}=await archive()
  const preview=()=>v.list().then(current=>previewBackup(backup,password,current,v))
  assert.equal(await restoreBackup(v,await preview()),1)
  assert.equal((await preview()).duplicates,1)
  const item=(await v.list()).find(row=>row.name===title)
  assert.ok(item && item.id!==original && item.attachments.length===2)
  const ids=new Map(item.attachments.map(file=>[file.fileName,file.id]))
  const baseline=fields(item)
  assert.equal(baseline.filter(f=>f.name==='Receipts / Proof' && f.type===1).length,2)
  async function verify(user,notes) {
    const current=(await v.list()).find(row=>row.id===item.id)
    assert.equal(current.name,title)
    assert.equal(current.login.username,user)
    assert.ok(current.login.password==='fixture-secret')
    assert.equal(current.notes,notes)
    assert.deepEqual(fields(current),baseline)
    assert.equal(current.attachments.length,2)
    for (const file of current.attachments) {
      assert.equal(file.id,ids.get(file.fileName))
      const content=await v.storage().download(current,file)
      assert.ok(expected.get(file.fileName).equals(content))
    }
  }
  const note='Edited with official CLI'
  return {
    async official(bw,encode) {
      await bw('sync')
      const copy=JSON.parse(await bw('get','item',item.id))
      assert.ok(copy.login.password==='fixture-secret')
      assert.deepEqual(fields(copy),baseline)
      assert.deepEqual(new Map(copy.attachments.map(file=>[file.fileName,file.id])),ids)
      copy.notes=note
      await bw('edit','item',item.id,encode(copy))
      await verify('source-user',note)
      console.log('Official CLI preserved restored 1PUX files, labels and encrypted values')
    },
    async legacy(bwu,bw,dir) {
      assert.ok(await bwu('get',item.id,'--reveal')==='fixture-secret')
      const masked=JSON.parse(await bwu('attachment','list',item.id))
      assert.ok(masked.length===2 && masked.every(file=>file.fileName==='[redacted]'))
      const list=JSON.parse(await bwu('attachment','list',item.id,'--reveal'))
      assert.deepEqual(new Map(list.map(file=>[file.fileName,file.id])),ids)
      for (const file of list) {
        const output=join(dir,'download-'+crypto.randomUUID())
        await bwu('attachment','download',item.id,file.id,'--output',output)
        assert.ok(expected.get(file.fileName).equals(readFileSync(output)))
        assert.equal(statSync(output).mode & 0o077,0)
      }
      await bwu('set',item.id,'--username','legacy-edit','--yes')
      await verify('legacy-edit',note)
      await bw('sync')
      const final=JSON.parse(await bw('get','item',item.id))
      assert.equal(final.login.username,'legacy-edit')
      assert.deepEqual(fields(final),baseline)
      assert.deepEqual(new Map(final.attachments.map(file=>[file.fileName,file.id])),ids)
      const path=join(dir,'legacy-upload.bin')
      const content=Buffer.of(255,192,0,1,10,13,127,128)
      writeFileSync(path,content,{flag:'wx',mode:0o600})
      const before=(await v.list()).find(row=>row.id===item.id)
      await bwu('attachment','upload',item.id,path,'--dry-run')
      assert.equal((await v.list()).find(row=>row.id===item.id).revisionDate,before.revisionDate)
      await bwu('attachment','upload',item.id,path,'--yes')
      const uploaded=(await v.list()).find(row=>row.id===item.id)
      assert.notEqual(uploaded.revisionDate,before.revisionDate)
      assert.equal(uploaded.attachments.length,3)
      const created=uploaded.attachments.find(f=>f.fileName==='legacy-upload.bin')
      assert.ok(created && content.equals(await v.storage().download(uploaded,created)))
      await assert.rejects(v.save({...before,notes:'stale'}),error=>error.httpStatus===409)
      await v.save({...uploaded,notes:'Fresh edit with all three attachments'})
      await bw('sync')
      const after=JSON.parse(await bw('get','item',item.id))
      assert.equal(after.notes,'Fresh edit with all three attachments')
      assert.deepEqual(fields(after),baseline)
      const all=new Map(ids)
      all.set(created.fileName,created.id)
      assert.deepEqual(new Map(after.attachments.map(file=>[file.fileName,file.id])),all)
      const refreshed=(await v.list()).find(row=>row.id===item.id)
      const roundTrip=join(dir,'legacy-round-trip')
      await bwu('attachment','download',item.id,created.id,'--output',roundTrip)
      assert.ok(content.equals(readFileSync(roundTrip)))
      await v.storage().removeAttachment(refreshed,refreshed.attachments.find(f=>f.id===created.id))
      await bw('sync')
      const kept=JSON.parse(await bw('get','item',item.id))
      assert.deepEqual(new Map(kept.attachments.map(file=>[file.fileName,file.id])),ids)
      const remaining=JSON.parse(await bwu('attachment','list',item.id))
      assert.deepEqual(remaining.map(file=>file.id).sort(),[...ids.values()].sort())
      await verify('legacy-edit',after.notes)
      console.log('Legacy upload preview, binary upload, stale write refusal, fresh edit and selective removal OK')
      console.log('Legacy bwu masked and downloaded both files and its edit synced to both clients')
    },
  }
}
