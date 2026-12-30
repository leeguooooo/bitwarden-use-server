import test from 'node:test'
import assert from 'node:assert/strict'
import tty from 'node:tty'
import { EventEmitter } from 'node:events'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { referenceCommand, validReferenceArgs } from '../cli/reference.mjs'
import { CliError, translator } from '../cli/language.mjs'
import { validRunArgs } from '../cli/agent.mjs'

const uuid = crypto.randomUUID()
const other = crypto.randomUUID()
const secret = 'SYNTHETIC_ONLY_$&'
const privateLabel = '秘密 / name'
const base = 'kt://' + uuid + '/'
const password = base + 'password'
const custom = base + 'field/' + encodeURIComponent(privateLabel)
const ref = s => '{{' + s + '}}'
const item = {
  id:uuid, type:1, name:'never-print-title', notes:'note-body',
  login:{username:'fixture-user',password:secret,totp:'forbidden-seed'},
  fields:[{name:privateLabel,type:1,value:'hidden-value'},{name:'flag',type:2,value:'false'}],
}
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'keytomo-refs-'))
  const logs = [], prompts = [], writes = [], buffers = [], calls = []
  const log = (...args) => logs.push(args.join(' '))
  t.mock.method(console,'error',log)
  t.mock.method(console,'log',log)
  const ttySet = new Set([0,2])
  t.mock.method(tty,'isatty',fd => ttySet.has(fd))
  const stdout = new EventEmitter()
  stdout.write = (bytes,cb)=>{
    buffers.push(bytes)
    writes.push(bytes.toString())
    cb()
    return true
  }
  const config = {
    items:[structuredClone(item)],
    lang:'en',
    answer:nonce => nonce,
    canWrite:true,
  }
  const vault = {
    list:async () => { calls.push('list'); return config.items },
    lock:async () => { calls.push('lock') },
  }
  const ask = async (prompt, hidden, signal) => {
    assert.equal(calls.at(-1),'lock')
    assert.equal(hidden,true)
    assert.equal(config.canWrite,true)
    calls.push('ask')
    prompts.push(prompt)
    const code = prompt.match(/\b[0-9a-f]{8}\b(?= within |（隐藏输入| を入力)/)?.[0]
    assert.ok(code)
    return config.answer(code,signal)
  }
  const run = (command,...args) => referenceCommand(command,args,vault,{ask,t:translator(config.lang),stdout})
  const path = join(dir,'fixture.in')
  const file = text => { writeFileSync(path,text,{mode:0o600}); return path }
  t.after(() => {
    rmSync(dir,{recursive:true,force:true})
    const diagnostic = logs.concat(prompts).join('\n')
    for (const value of [secret,item.name,item.login.username,item.login.totp,privateLabel,
      encodeURIComponent(privateLabel),'hidden-value','never-print-literal','untrusted-error'])
      assert.ok(!diagnostic.includes(value),'sensitive content in diagnostics')
    assert.ok(buffers.every(bytes => bytes.every(b => b===0)))
  })
  return { config, stdout, vault, calls, logs, prompts, writes, run, file, dir, ttySet }
}

test('only explicit personal references and a bounded file argument can reach the vault', async t => {
  const {run,calls,writes} = fixture(t)
  for (const target of [password,base+'username',base+'notes',custom,base+'field/flag'])
    assert.ok(validReferenceArgs('read',[target]))
  for (const bad of [
    '', 'kt://name/password', 'kt://'+uuid.slice(0,8)+'/password', 'op://'+uuid+'/password',
    base, base+'login/password', base+'totp', base+'__proto__', base+'password?x=1', base+'password#x',
    base+'field/', base+'field/a/b', base+'field/%00', base+'field/%FF', base+'field/%',
    base+'field/%E2%80%AE', base+'field/%20', base+'field/'+'a'.repeat(513),
  ]) await assert.rejects(run('read',bad,'--reveal'),CliError)
  for (const args of [
    ['read',password,'--yes'], ['read',password,'--reveal','--reveal'],
    ['inject','-'], ['inject','--reveal'], ['inject','https://fixture.invalid/'],
    ['inject','file','--','program'], ['read',password,'--','program'], ['run',password],
  ]) await assert.rejects(run(...args),CliError)
  assert.equal(validRunArgs([password,'--','/synthetic/helper']),false)
  assert.deepEqual(calls,[])
  assert.equal(writes.length,0)
})

test('default validation never prompts for output and never writes stdout', async t => {
  const {run,config,file,calls,logs,writes} = fixture(t)
  config.canWrite=false
  await run('read',password)
  await run('inject',file('never-print-literal '+ref(custom)+' '+ref(password)))
  assert.deepEqual(calls,['list','lock','list','lock'])
  assert.equal(logs.length,2)
  assert.equal(logs[1],translator('en')('referenceChecked',2))
  assert.equal(writes.length,0)
})

test('one hidden approval after lock delivers exact bytes once with no recursive replacement or shell interpolation', async t => {
  const {run,config,file,prompts,writes,calls}=fixture(t)
  const payload='  '+secret+' '+ref(custom)+' ${HOME} $(unexpanded)  '
  config.items[0].login.password=payload
  config.items.push({id:other,type:2,notes:'第二行'})
  const template='never-print-literal\r\n{{ '+password+' }}|'+ref(custom)+'|'+ref(base+'field/flag')+
    '|'+ref('kt://'+other+'/notes')+'|'+ref(password)
  await run('inject',file(template),'--reveal')
  assert.deepEqual(calls,['list','lock','ask'])
  assert.equal(writes.length,1)
  assert.equal(writes[0],'never-print-literal\r\n'+payload+'|hidden-value|false|第二行|'+payload)
  assert.ok(prompts[0].includes(uuid+'/field[1]') && prompts[0].includes(other+'/notes'))
  assert.ok(prompts[0].includes('Redirected'))
  await run('read',base+'username','--reveal')
  assert.equal(writes[1],item.login.username)
})

test('missing, ambiguous, restricted and malformed selections reject whole output without a prompt', async t => {
  const {run,config,writes,prompts,file}=fixture(t)
  for (const rows of [
    [], [item,item], [{...item,organizationId:other}], [{...item,deletedDate:'past'}],
    [{...item,viewPassword:false}], [{...item,reprompt:1}], [{...item,reprompt:'0'}],
    [{...item,reprompt:true}], [{...item,collectionIds:[other]}],
    [{...item,type:2}], [{...item,login:{password:''}}], [{...item,login:{password:'a\0b'}}],
  ]) {
    config.items=rows
    await assert.rejects(run('read',password,'--reveal'),/Cannot uniquely/)
  }
  for (const fields of [[],[item.fields[0],item.fields[0]],[{...item.fields[0],type:3}],
    [{...item.fields[0],linkedId:100}],[{...item.fields[0],value:null}]]) {
    config.items=[{...item,fields}]
    await assert.rejects(run('inject',file(ref(password)+ref(custom)),'--reveal'),/Cannot uniquely/)
  }
  config.items=[{...item,fields:['café','cafe\u0301'].map(name=>({type:0,name,value:secret}))}]
  await assert.rejects(run('read',base+'field/caf%C3%A9','--reveal'),/Cannot uniquely/)
  assert.equal(prompts.length,0)
  assert.equal(writes.length,0)
})

test('the approved snapshot survives later file edits and a re-prompted notes field blocks the whole template', async t => {
  const {run,config,file,writes,prompts}=fixture(t)
  config.items=[{...item,reprompt:0},{id:other,type:2,reprompt:1,notes:'protected'}]
  await assert.rejects(run('inject',file(ref(password)+ref('kt://'+other+'/notes')),'--reveal'),/Cannot uniquely/)
  assert.equal(prompts.length,0)
  config.answer=nonce=>{file('changed '+ref(base+'notes'));return nonce}
  await run('inject',file(ref(password)),'--reveal')
  assert.deepEqual(writes,[secret])
})

test('template syntax, final symlink, invalid UTF-8, reference count and output size are bounded', async t => {
  const {run,config,file,dir,calls,prompts,writes}=fixture(t)
  const link=join(dir,'link')
  const regular=file(ref(password))
  symlinkSync(regular,link)
  for (const path of [link,dir,join(dir,'absent')])
    await assert.rejects(run('inject',path,'--reveal'),/UTF-8/)
  for (const input of [
    '', 'never-print-literal', Buffer.from([255,255]), '{{bad}}', '{{'+password, password+'}}',
    ref(password)+'{{', ref(password)+'}}', ref(ref(password)), ref(password)+' kt://oops',
    ref(password).repeat(65), ref(password)+'a'.repeat(65536), '\0'+ref(password),
  ]) await assert.rejects(run('inject',file(input),'--reveal'),/UTF-8/)
  assert.equal(calls.length,0)
  config.items=[{...item,login:{password:'x'.repeat(16385)}}]
  await assert.rejects(run('inject',file(ref(password).repeat(64)),'--reveal'),/Cannot uniquely/)
  assert.equal(prompts.length,0)
  assert.equal(writes.length,0)
})

test('denial, timeout, noninteractive prompts and changed destination leave stdout empty', async t => {
  const {run,config,writes,ttySet,calls}=fixture(t)
  ttySet.delete(0)
  await assert.rejects(run('read',password,'--reveal'),/interactive terminal/)
  ttySet.add(0)
  ttySet.delete(2)
  await assert.rejects(run('read',password,'--reveal'),/interactive terminal/)
  assert.equal(calls.length,0)
  ttySet.add(2)
  config.answer=()=>secret
  await assert.rejects(run('read',password,'--reveal'),/Canceled/)
  config.answer=nonce=>{ttySet.add(1);return nonce}
  await assert.rejects(run('read',password,'--reveal'),/Canceled/)
  let now=1
  t.mock.method(Date,'now',()=>now)
  config.answer=nonce=>{now+=60000;return nonce}
  await assert.rejects(run('read',password,'--reveal'),/Canceled/)
  assert.equal(writes.length,0)
})

test('a hung confirmation aborts at 60 seconds even with no keystroke or late resolution', async t => {
  const {run,config,writes,file}=fixture(t)
  t.mock.timers.enable({ apis:['setTimeout'] })
  let signal, answer, ready
  const started=new Promise(resolve=>{ready=resolve})
  config.answer=(nonce, abort)=>new Promise(resolve=>{
    signal=abort
    answer=()=>resolve(nonce)
    ready()
  })
  const pending=run('inject',file(ref(password)),'--reveal')
  await started
  t.mock.timers.tick(59999)
  assert.equal(signal.aborted,false)
  t.mock.timers.tick(1)
  assert.equal(signal.aborted,true)
  await assert.rejects(pending,/Canceled/)
  answer()
  await Promise.resolve()
  assert.equal(writes.length,0)
})

test('terminal rejects control characters and localizes the approval in three languages', async t => {
  const {run,config,writes,ttySet,prompts}=fixture(t)
  ttySet.add(1)
  for (const byte of ['\x1b','\r','\u202e']) {
    config.items=[{...item,login:{password:'abc'+byte+'test'}}]
    await assert.rejects(run('read',password,'--reveal'),/controls/)
  }
  assert.equal(prompts.length,0)
  config.items=[item]
  for (const lang of ['zh','ja','en']) {
    config.lang=lang
    await run('read',password,'--reveal')
    assert.ok(prompts.at(-1).includes(translator(lang)('referenceTerminal')))
  }
  assert.deepEqual(writes,[secret,secret,secret])
})

test('API and output failures are sanitized, no write retry or plaintext error', async t => {
  const {run,vault,writes,stdout}=fixture(t)
  const initial=vault.list
  vault.list=async()=>{throw new CliError('untrusted-error')}
  await assert.rejects(run('read',password,'--reveal'),/Cannot uniquely/)
  vault.list=initial
  const lock=vault.lock
  vault.lock=async()=>{throw new CliError('untrusted-error')}
  await assert.rejects(run('read',password,'--reveal'),/Cannot uniquely/)
  vault.lock=lock
  const emit=t.mock.method(stdout,'write',()=>{throw Error('untrusted-error')})
  await assert.rejects(run('read',password,'--reveal'),/Write failed/)
  assert.equal(emit.mock.callCount(),1)
  assert.equal(writes.length,0)
})

test('real CLI help and pre-login argument validation with an empty isolated HOME', t => {
  const dir=mkdtempSync(join(tmpdir(),'keytomo-empty-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  mkdirSync(join(dir,'.bwu-next'))
  const path=fileURLToPath(new URL('../cli/bwu.mjs',import.meta.url))
  const run=(...args)=>spawnSync(process.execPath,[path,'--lang','en',...args],{
    encoding:'utf8',timeout:5000,env:{HOME:dir,USERPROFILE:dir},
  })
  const help=run('help')
  assert.equal(help.status,0)
  assert.ok(help.stdout.includes('kt://') && help.stdout.includes('inject'))
  for (const args of [['read','bad-id'],['inject','-'],['read',password,'--','fixture']]) {
    const result=run(...args)
    assert.equal(result.status,1)
    assert.equal(result.stdout,'')
    assert.equal(result.stderr.trim(),translator('en')('invalid'))
  }
})
