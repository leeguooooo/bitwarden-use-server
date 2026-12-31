import {test} from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {chmodSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {verifyLegacyDownload} from './legacy-download.mjs'

const file={id:crypto.randomUUID(),key:crypto.randomUUID(),fileName:'synthetic-only.bin',size:'81'}
const item={id:crypto.randomUUID(),revisionDate:'test',key:crypto.randomUUID(),attachments:[file]}

test('legacy diagnostics record status only, never retry the CLI and never turn an old failure into success',async()=>{
  const server=new EventEmitter()
  const privateValue=crypto.randomUUID()
  for (const status of ['matched','different','missing','changed','unavailable']) {
    let calls=0
    const bytes=Buffer.from(status==='different'?'other':privateValue)
    const vault={
      list:async()=>status==='missing'?[]:[status==='changed'?{...item,key:'other'}:item],
      storage:()=>({download:async()=>{
        if (status==='unavailable') throw Error(privateValue)
        return bytes
      }}),
    }
    const bwu=async()=>{
      calls++
      for (const path of ['/api/ciphers/'+item.id+'/attachment/'+file.id,'/api/download/'+file.id]){
        const response=new EventEmitter()
        response.statusCode=200
        server.emit('request',{method:'GET',url:path+'?ticket='+privateValue},response)
        response.emit('finish')
      }
      throw Error('binary crypto unavailable '+privateValue+' '+file.fileName)
    }
    await assert.rejects(verifyLegacyDownload(server,vault,item,file.id,Buffer.from(privateValue),privateValue,bwu),error=>{
      assert.equal(error.message,'Legacy attachment failed '+JSON.stringify({
        failure:'agent-binary',empty:false,metadata:[200],content:[200],readBack:status,
      }))
      return true
    })
    assert.equal(calls,1)
    assert.equal(server.listenerCount('request'),0)
    if (status==='matched' || status==='different') assert.ok(bytes.every(value=>value===0))
  }
})

test('legacy verification checks bytes and file permissions for every download',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'kt-attachment-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const server=new EventEmitter()
  const vault={list:async()=>[]}
  for (const expected of [Buffer.alloc(0),Buffer.of(1,0,255)]){
    const target=join(dir,crypto.randomUUID())
    await verifyLegacyDownload(server,vault,item,file.id,expected,target,
      async()=>writeFileSync(target,expected,{mode:0o600,flag:'wx'}))
    await assert.rejects(verifyLegacyDownload(server,vault,item,file.id,expected,target,
      async()=>writeFileSync(target,'bad data')),/failure":"bytes/)
    if (process.platform!=='win32'){
      const exposed=target+'-exposed'
      await assert.rejects(verifyLegacyDownload(server,vault,item,file.id,expected,exposed,
        async()=>{writeFileSync(exposed,expected,{mode:0o600});chmodSync(exposed,0o644)}),/failure":"permissions/)
    }
    assert.equal(server.listenerCount('request'),0)
  }
})
