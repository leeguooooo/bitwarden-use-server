import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync,symlinkSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {createDocument,validDocumentArgs} from '../cli/attachment.mjs'
import {translator} from '../cli/language.mjs'
import {fixture} from './local.mjs'
import {Vault} from '../ui/client.js'

const t=translator('en')
const options={lang:'en',t,ask:async(_,hidden)=>hidden?'':'add'}

test('document grammar rejects missing, ambiguous and non-folder arguments',()=>{
  for (const args of [[],['add'],['add',''],['add','--force'],['add','x','--folder'],
    ['add','x','--folder','bad'],['add','x','--folder',crypto.randomUUID(),'extra']])
    assert.equal(validDocumentArgs(args),false)
  assert.ok(validDocumentArgs(['add','./-file']))
})

test('document command saves one encrypted file and verifies committed contents',{skip:process.platform==='win32'},async ctx=>{
  const root=mkdtempSync(join(tmpdir(),'kt-document-'))
  const {db,server,env}=fixture()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const vault=new Vault('http://127.0.0.1:'+server.address().port)
  ctx.after(async()=>{ await vault.lock();server.close();db.close();rmSync(root,{recursive:true,force:true}) })
  const pass=crypto.randomUUID(), email='document@example.invalid'
  await vault.setup(email,pass,env.SETUP)
  await vault.unlock(email,pass)
  const folder=await vault.storage().createFolder('sample')
  const path=join(root,'合成 sample.bin')
  const data=Buffer.from([1,0,0xff,0x80,3])
  writeFileSync(path,data)
  const args=['add',path,'--folder',folder.id]
  const receipt=await createDocument(args,vault,{...options,ask:async(label,hidden)=>{
    assert.ok(!label.includes(path))
    if (hidden) return 'test-only-title'
    writeFileSync(path,'replacement')
    return 'add'
  }})
  const [saved]=await vault.list()
  assert.equal(saved.id,receipt.id)
  assert.equal(saved.attachments[0].id,receipt.attachmentId)
  assert.equal(saved.name,'test-only-title')
  assert.equal(saved.folderId,folder.id)
  assert.equal(saved.fields[0].value,'合成 sample.bin')
  assert.deepEqual(Buffer.from(await vault.storage().download(saved,saved.attachments[0])),data)
  assert.doesNotMatch(db.prepare('SELECT body FROM entries').get().body,/sample[.]bin|test-only-title/)
  await assert.rejects(createDocument(args,vault,{...options,ask:async()=> 'no'}),/Canceled/)
  const link=join(root,'other')
  symlinkSync(path,link)
  await assert.rejects(createDocument(['add',link],vault,options),/regular file/)
  assert.equal((await vault.list()).length,1)
  writeFileSync(path,'')
  const empty=await createDocument(['add',path],vault,options)
  assert.equal((await vault.list()).find(row=>row.id===empty.id).name,'合成 sample.bin')
  const save=vault.saveDocument.bind(vault)
  const called=ctx.mock.method(vault,'saveDocument',async(...args)=>{
    await save(...args)
    throw Error('lost response')
  })
  await assert.rejects(createDocument(['add',path],vault,options),/unverified/)
  assert.equal(called.mock.callCount(),1)
  assert.equal((await vault.list()).length,3)
})
