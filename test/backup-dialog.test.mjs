import test from 'node:test'
import assert from 'node:assert/strict'
import {setupBackupDialog} from '../ui/backup-dialog.js'
import {createBackup} from '../ui/backup.js'

const password=crypto.randomUUID()
const file=text=>({size:100,text:async()=>text})
function fixture(t,vault=null) {
  const controls=new Map(), messages=[], prompts=[]
  const $=key=>{
    if (!controls.has(key)) controls.set(key,{
      value:'', files:[], disabled:false, open:false,
      showModal(){this.open=true},
      close(){this.open=false;this.onclose?.()},
      reset(){
        $('archivePass').value=$('archiveAgain').value=''
        $('archiveFile').files=[]
      },
    })
    return controls.get(key)
  }
  const actions=setupBackupDialog({$,getVault:()=>vault,
    say:message=>messages.push(message),ask:(...args)=>prompts.push(args)})
  t.after(()=>$('archive').close())
  const input=value=>{ $('archivePass').value=value; $('archivePass').oninput() }
  const select=value=>{ $('archiveFile').files=[file(value)]; $('archiveFile').onchange() }
  const submit=()=>$('archiveForm').onsubmit({preventDefault(){}})
  return {$,actions,messages,prompts,input,select,submit}
}

test('reopening while an old file is loading keeps the new submit locked until its own result',async t=>{
  const {$,messages,select,input,submit,actions}=fixture(t)
  const first=Promise.withResolvers(), second=Promise.withResolvers()
  const payload=await createBackup([{type:2,name:'Not for display',secureNote:{type:0}}],password)
  $('checkBackup').onclick()
  select(first.promise)
  input(password)
  const old=submit()
  $('archiveCancel').onclick()
  $('checkBackup').onclick()
  select(second.promise)
  input(password)
  const fresh=submit()
  first.reject(Error('stale error'))
  await old
  assert.ok($('archiveSubmit').disabled)
  assert.deepEqual(messages,[])
  second.resolve(payload)
  await fresh
  assert.equal($('archiveSubmit').disabled,false)
  assert.equal($('checkResult').hidden,false)
  assert.ok(!$('checkResult').textContent.includes('Not for display'))
  assert.equal($('archivePass').value,'')
  assert.deepEqual($('archiveFile').files,[])
  actions.concealBackupCheck()
  assert.equal($('checkResult').textContent,'')
})

test('changing files, retyping then clearing a password or hiding the page cancels pending checks',async t=>{
  const {$,actions,select,messages,input,submit}=fixture(t)
  $('checkBackup').onclick()
  for (const cancel of [()=>select('other'),()=>{input('changed');input('')},actions.concealBackupCheck]){
    const wait=Promise.withResolvers()
    select(wait.promise)
    input(password)
    const job=submit()
    cancel()
    wait.resolve('invalid old file')
    await job
    assert.equal($('archiveSubmit').disabled,false)
    assert.equal($('checkResult').hidden,true)
    assert.deepEqual(messages,[])
  }
  input(password)
  actions.concealBackupCheck()
  assert.equal($('archivePass').value,'')
  assert.ok($('archive').open)
})

test('a stale restore cannot list the vault or reach confirmation after the file changes',async t=>{
  let reads=0
  const {$,select,input,submit,prompts,messages}=fixture(t,{list:async()=>{ reads++;return [] }})
  $('restore').onclick()
  const wait=Promise.withResolvers()
  select(wait.promise)
  input(password)
  const job=submit()
  select('second')
  wait.resolve('first')
  await job
  assert.equal(reads,0)
  assert.deepEqual(prompts,[])
  assert.deepEqual(messages,[])
})
