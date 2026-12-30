import assert from 'node:assert/strict'
import test from 'node:test'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {lstatSync, realpathSync, rmSync} from 'node:fs'
import {createInterface} from 'node:readline'
import {DatabaseSync} from 'node:sqlite'
import {join} from 'node:path'
import {localInbox} from '../scripts/recovery-inbox.mjs'

test('only the first owner can deliver, a live inbox survives another launch and a crashed one resumes',
  {skip:process.platform==='win32',timeout:15000},async t=>{
    let dir
    const children=new Set()
    function start(path) {
      const child=spawn(process.execPath,['scripts/recovery-inbox.mjs',...(path ? ['--resume',path] : [])],
        {stdio:['ignore','pipe','ignore'],env:{KEYTOMO_RECOVERY_PREVIEW:'1',KEYTOMO_LANG:'en'}})
      children.add(child)
      child.once('exit',()=>children.delete(child))
      return child
    }
    async function ready(child) {
      const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
      const {value}=await lines.next()
      assert.match(value,/^KEYTOMO_RECOVERY_INBOX=\/(private\/)?tmp\/keytomo-inbox-[A-Za-z0-9]{6}$/)
      const path=value.split('=')[1]
      assert.equal(realpathSync(path),path)
      assert.equal(lstatSync(path).uid,process.getuid())
      assert.equal((await lines.next()).value,'Local recovery inbox · UTC')
      return {path,lines}
    }
    async function stop(child,signal) {
      const exit=once(child,'exit')
      child.kill(signal)
      await exit
    }
    t.after(async()=>{
      for(const child of children) await stop(child,'SIGTERM')
      if(dir) rmSync(dir,{recursive:true,force:true})
    })
    const first=start()
    const initial=await ready(first)
    dir=initial.path
    const ownerId=crypto.randomUUID()
    const inbox=localInbox(dir,ownerId)
    const received={kind:'enabled',at:Date.now(),id:crypto.randomUUID().replaceAll('-','')}
    const send=(target,event)=>target.fetch('https://recovery-notices.invalid/v1/events',{
      method:'POST',body:JSON.stringify(event),headers:{'idempotency-key':event.id},
    })
    assert.equal((await send(inbox,received)).status,204)
    assert.match((await initial.lines.next()).value,/Recovery enabled/)
    const [code]=await once(start(dir),'exit')
    assert.equal(code,1)
    assert.equal((await send(inbox,received)).status,204)
    await stop(first,'SIGKILL')
    const second=start(dir)
    const resumed=await ready(second)
    assert.equal(resumed.path,dir)
    assert.match((await resumed.lines.next()).value,/Recovery enabled/)
    const next={kind:'recovered',at:Date.now(),id:crypto.randomUUID().replaceAll('-','')}
    await assert.rejects(send(localInbox(dir,crypto.randomUUID()),next))
    assert.equal((await send(inbox,received)).status,204)
    assert.equal((await send(inbox,next)).status,204)
    assert.match((await resumed.lines.next()).value,/Vault recovered/)
    await stop(second,'SIGTERM')
    const db=new DatabaseSync(join(dir,'history.sqlite'),{readOnly:true})
    try {
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM receipts').get().n,2)
      assert.ok(!db.prepare('SELECT scope FROM binding').get().scope.includes(ownerId))
    } finally { db.close() }
  })
