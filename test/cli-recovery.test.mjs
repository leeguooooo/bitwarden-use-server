import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CliError, translator } from '../cli/language.mjs'
import { recoveryArgs, recoveryCommand } from '../cli/recovery.mjs'

const drill = 'KEYTOMO_RECOVERY_PREVIEW'
const origin = 'http://127.0.0.1:19990'
const email = 'owner@synthetic.invalid'
const pass = 'test-only-primary'
const next = 'test-only-secondary'
const loginCode = '012345'
const freshCode = '067890'
const content = 'fixture-private-material'
const enrollment = [pass,loginCode,'ENABLE',freshCode]
const restore = [origin,email,next,next,'RESTORE',freshCode]
const posix = process.platform !== 'win32'
const local = (name,fn) => test(name,{skip:!posix},fn)
function setup(t) {
  const saved = process.env[drill]
  process.env[drill] = '1'
  const dir = realpathSync(mkdtempSync(join(tmpdir(),'keytomo-restore-')))
  const profile = join(dir,'profile.json')
  const file = join(dir,'recovery.bin')
  const write = (path,body) => writeFileSync(path,body,{mode:0o600})
  const configure = (server=origin) => write(profile,JSON.stringify({origin:server,email}))
  configure()
  const calls=[],prompts=[],messages=[],logs=[]
  t.mock.method(console,'error',(...args)=>logs.push(...args))
  t.mock.method(console,'log',(...args)=>logs.push(...args))
  t.after(()=>{
    if (saved===undefined) delete process.env[drill]
    else process.env[drill]=saved
    rmSync(dir,{recursive:true,force:true})
    const all=[...prompts,...logs,...messages].join('\n')
    for (const value of [pass,next,loginCode,freshCode,content,'untrusted-raw',file,origin,email])
      assert.ok(!all.includes(value),'private input appeared in diagnostics')
    assert.equal(logs.length,0)
  })
  const vault={
    origin,
    async unlock(account,password,code) {
      calls.push(code ? 'mfa' : 'unlock')
      assert.ok(account===email && password===pass)
      if (code===undefined) throw Object.assign(Error('untrusted-raw'),{code:'MFA_REQUIRED'})
      assert.ok(code===loginCode)
    },
    async lock() { calls.push('lock') },
  }
  const protocol={
    async recoveryStatus(v) {
      assert.equal(v,vault)
      calls.push('status')
      return {enabled:true,twoFactorEnabled:true,ownerId:content,generation:'untrusted-raw'}
    },
    async enrollRecovery(v,account,password,saveAndRead,askFresh) {
      assert.ok(v===vault && account===email && password===pass)
      calls.push('enable')
      const input=new TextEncoder().encode(content)
      const bytes=await saveAndRead(input)
      assert.ok(bytes!==input && Buffer.compare(bytes,input)===0)
      assert.ok(await askFresh()===freshCode)
      calls.push('confirmed')
    },
    async revokeRecovery(v,account,password,askFresh) {
      assert.ok(v===vault && account===email && password===pass)
      calls.push('revoke')
      assert.ok(await askFresh()===freshCode)
      calls.push('confirmed')
    },
    async restoreRecovery(v,account,password,bytes,askFresh) {
      assert.ok(v===vault && account===email && password===next)
      assert.ok(new TextDecoder().decode(bytes)===content)
      calls.push('restore')
      assert.ok(await askFresh()===freshCode)
      calls.push('confirmed')
    },
  }
  const run = async (args, answers=[], lang='en') => {
    const queue=answers.slice()
    const ask=async(label,hidden)=>{
      prompts.push(label)
      assert.equal(hidden,true)
      if (!queue.length) throw Error('unexpected prompt')
      const answer=queue.shift()
      return typeof answer==='function' ? answer() : answer
    }
    const createVault=server=>{
      calls.push('client')
      assert.equal(server,origin)
      return vault
    }
    try {
      const result=await recoveryCommand(args,{profile,protocol,ask,t:translator(lang),createVault})
      messages.push(result)
      return result
    } catch(e) {
      messages.push(e.message)
      assert.ok(e instanceof CliError)
      throw e
    }
  }
  return {run,dir,file,profile,protocol,prompts,calls,vault,write,configure}
}

local('preview is explicit and accepts only a preconfigured canonical loopback profile', async t=>{
  const {run,calls,prompts,file,profile,configure}=setup(t)
  for (const value of ['','0','true','yes']) {
    process.env[drill]=value
    await assert.rejects(run(['enable',file]),/local drill/)
  }
  process.env[drill]='1'
  for (const server of ['http://localhost','https://127.0.0.1','http://127.1','http://127.0.0.2',
    'http://127.0.0.1:0','http://127.0.0.1:90000','http://127.0.0.1@untrusted-raw.invalid',
    'https://remote.invalid',origin+'/',origin+'?secret=untrusted-raw',origin+'#unknown',origin+'/path']) {
    configure(server)
    await assert.rejects(run(['status']),/local drill/)
  }
  configure()
  chmodSync(profile,0o644)
  await assert.rejects(run(['status']),/local drill/)
  rmSync(profile)
  await assert.rejects(run(['restore',file]),/local drill/)
  assert.ok(!existsSync(profile))
  assert.deepEqual(prompts,[])
  assert.deepEqual(calls,[])
})

local('strict command shape rejects extra input, URLs, stdin and automatic setup', async t=>{
  const {run,file,calls}=setup(t)
  for (const args of [
    [],['setup'],['status','--enable'],['revoke',pass],['restore'],['restore','-'],['enable','--yes'],
    ['enable',origin],['enable',file,content],['restore',file,freshCode],['enable','//host/share'],
  ]) {
    assert.equal(recoveryArgs(args),false)
    await assert.rejects(run(args),/Invalid arguments/)
  }
  assert.deepEqual(calls,[])
})

local('online status only shows boolean flags and masks all prompts in three languages', async t=>{
  const {run,calls,prompts}=setup(t)
  for (const lang of ['zh','en','ja']) {
    calls.length=prompts.length=0
    const tr=translator(lang)
    assert.equal(await run(['status'],[pass,loginCode],lang),tr('recoveryStatus',tr('enabled'),tr('enabled')))
    assert.deepEqual(calls,['client','unlock','mfa','status','lock'])
    assert.deepEqual(prompts,[tr('master'),tr('otp')])
  }
})

local('enable writes a private durable file, reads a new byte buffer back and never overwrites', async t=>{
  const {run,file,calls}=setup(t)
  assert.match(await run(['enable',file],enrollment),/activated/)
  assert.deepEqual(calls,['client','unlock','mfa','enable','confirmed','lock'])
  assert.equal(statSync(file).mode&0o777,0o600)
  assert.equal(statSync(file).nlink,1)
  assert.ok(readFileSync(file,'utf8')===content)
  calls.length=0
  await assert.rejects(run(['enable',file],enrollment),/0600/)
  assert.deepEqual(calls,[])
  assert.ok(readFileSync(file,'utf8')===content)
})

local('restore asks for origin, email, new password twice and RESTORE before any protocol call', async t=>{
  const {run,write,file,prompts,calls,protocol}=setup(t)
  write(file,content)
  for (const [i,bad] of [[0,'https://remote.invalid'],[1,'other@synthetic.invalid'],[2,'short'],
    [3,'does-not-match'],[4,'restore']]) {
    const answers=restore.slice()
    answers[i]=bad
    await assert.rejects(run(['restore',file],answers))
    assert.deepEqual(calls,['client','lock'])
    calls.length=prompts.length=0
  }
  const original=protocol.restoreRecovery
  let received
  protocol.restoreRecovery=async(...args)=>{received=args[3]; await original(...args)}
  assert.match(await run(['restore',file],restore),/Recovery completed/)
  assert.deepEqual(calls,['client','restore','confirmed','lock'])
  assert.deepEqual(prompts,['recoveryOrigin','recoveryEmail','newPassword','confirmPassword',
    'recoveryRestore','recoveryOTP'].map(k=>translator('en')(k)))
  assert.ok(received.every(byte=>byte===0))
  assert.ok(readFileSync(file,'utf8')===content)
})

local('revoke confirms explicitly and refuses reused, malformed and backup codes', async t=>{
  const {run,calls}=setup(t)
  await assert.rejects(run(['revoke'],[pass,loginCode,'revoke']),/Canceled/)
  assert.ok(!calls.includes('revoke'))
  for (const code of [loginCode,'12345','1234567',' 123456','a'.repeat(32)]) {
    calls.length=0
    await assert.rejects(run(['revoke'],[pass,loginCode,'REVOKE',code]),/fresh six-digit/)
    assert.deepEqual(calls,['client','unlock','mfa','revoke','lock'])
  }
  calls.length=0
  assert.match(await run(['revoke'],[pass,loginCode,'REVOKE',freshCode]),/revoked/)
  assert.deepEqual(calls,['client','unlock','mfa','revoke','confirmed','lock'])
})

local('unsafe file types, directories and size limits fail before unlocking or contacting the protocol', async t=>{
  const {dir,profile,run,file,write,calls}=setup(t)
  const bad = join(dir,'weak')
  mkdirSync(bad,{mode:0o700})
  const sub=join(bad,'item')
  write(sub,content)
  const alias=join(dir,'alias')
  symlinkSync(bad,alias)
  const symbol=join(dir,'link')
  symlinkSync(sub,symbol)
  for (const path of [bad,profile,join(alias,'item'),symbol]) await assert.rejects(run(['restore',path]),/0600/)
  await assert.rejects(run(['enable',join(alias,'another')]),/0600/)
  chmodSync(bad,0o777)
  await assert.rejects(run(['restore',sub]),/0600/)
  for (const body of ['',Buffer.alloc(4097)]) {
    write(file,body)
    await assert.rejects(run(['restore',file]),/0600/)
  }
  write(file,content)
  chmodSync(file,0o640)
  await assert.rejects(run(['restore',file]),/0600/)
  chmodSync(file,0o600)
  linkSync(file,join(dir,'hard'))
  await assert.rejects(run(['restore',file]),/0600/)
  assert.deepEqual(calls,[])
})

local('lost enrollment response retains the file, wipes readback and never repeats the request', async t=>{
  const {run,file,protocol,write}=setup(t)
  let calls=0, readBack
  protocol.enrollRecovery=async(v,account,password,save,ask)=>{
    calls++
    readBack=save(Buffer.alloc(4096,42))
    await ask()
    throw new CliError('untrusted-raw')
  }
  await assert.rejects(run(['enable',file],enrollment),/Activation unconfirmed/)
  assert.equal(calls,1)
  assert.equal(statSync(file).size,4096)
  assert.ok(readBack.every(byte=>byte===0))
  await assert.rejects(run(['enable',file],enrollment),/0600/)
  assert.equal(calls,1)
  rmSync(file)
  const race=enrollment.slice()
  race[2]=()=>{write(file,'original');return 'ENABLE'}
  await assert.rejects(run(['enable',file],race),/Activation unconfirmed/)
  assert.ok(readFileSync(file,'utf8')==='original')
})

local('changed files are not submitted and lost restore responses are never replayed', async t=>{
  const {dir,run,file,protocol,write}=setup(t)
  write(file,content)
  const race=restore.slice()
  race[4]=()=>{
    renameSync(file,join(dir,'saved'))
    write(file,content)
    return 'RESTORE'
  }
  let count=0
  protocol.restoreRecovery=async(...args)=>{
    count++
    await args[4]()
    args[5]()
    throw Error('untrusted-raw')
  }
  await assert.rejects(run(['restore',file],race),/0600/)
  assert.equal(count,0)
  await assert.rejects(run(['restore',file],restore),/Recovery unconfirmed/)
  assert.equal(count,1)
  assert.ok(readFileSync(file,'utf8')===content)
})

local('a file swap while waiting for the fresh code prevents activation', async t=>{
  const {dir,run,file,write,calls}=setup(t)
  const saved=join(dir,'keep')
  const answers=enrollment.slice()
  answers[3]=()=>{
    renameSync(file,saved)
    write(file,content)
    return freshCode
  }
  await assert.rejects(run(['enable',file],answers),/Activation unconfirmed/)
  assert.deepEqual(calls,['client','unlock','mfa','enable','lock'])
  assert.ok(readFileSync(saved,'utf8')===content && readFileSync(file,'utf8')===content)
})

local('a failed or reused code after readback retains the unconfirmed file', async t=>{
  const {run,file,calls}=setup(t)
  await assert.rejects(run(['enable',file],[pass,loginCode,'ENABLE',loginCode]),/Activation unconfirmed/)
  assert.deepEqual(calls,['client','unlock','mfa','enable','lock'])
  assert.ok(readFileSync(file,'utf8')===content)
})

test('CLI preview gate rejects non-local configuration before asking for credentials',t=>{
  const dir=mkdtempSync(join(tmpdir(),'keytomo-cli-preview-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  mkdirSync(join(dir,'.bwu-next'),{mode:0o700})
  writeFileSync(join(dir,'.bwu-next','profile.json'),JSON.stringify({origin:'https://untrusted-raw.invalid',email}),{mode:0o600})
  const path=fileURLToPath(new URL('../cli/bwu.mjs',import.meta.url))
  for (const flag of ['0','1']) {
    const child=spawnSync(process.execPath,[path,'--lang','en','recovery','status'],{
      encoding:'utf8',timeout:5000,env:{HOME:dir,USERPROFILE:dir,[drill]:flag},
    })
    assert.equal(child.status,1)
    assert.equal(child.stdout,'')
    assert.equal(child.stderr.trim(),translator('en')('recoveryLocal'))
  }
})

local('new device requires explicit mode, accepts only manual loopback destination and never saves a profile',async t=>{
  const {profile,file,run,write,calls}=setup(t)
  const args=['restore',file,'--new-device']
  write(file,content)
  await assert.rejects(run(args,restore))
  assert.deepEqual(calls,[])
  rmSync(profile)
  await assert.rejects(run(args,['https://example.invalid',email]))
  assert.deepEqual(calls,[])
  await run(args,restore)
  assert.deepEqual(calls,['client','restore','confirmed','lock'])
  assert.equal(existsSync(profile),false)
})

local('failed verification before commit does not advise using an unsubmitted password',async t=>{
  const {run,file,protocol,write}=setup(t)
  write(file,content)
  protocol.restoreRecovery=async(...args)=>{
    await args[4]()
    throw Error('untrusted-raw')
  }
  await assert.rejects(run(['restore',file],restore),/No password change was submitted/)
})

const kinds = ['enabled','replaced','revoked','authorized','recovered','invalidated']
const deliveries = ['unconfigured','pending','delivered','failed']
const sampleAlert = index => ({
  id: (index + 1).toString(16).padStart(32,'f'),
  kind: kinds[index % kinds.length],
  delivery: deliveries[index % deliveries.length],
  at: Date.UTC(2026,0,1) - index * 1000,
})

local('alerts require the same preview gate, loopback profile and online login', async t=>{
  const {run,vault,calls,prompts,configure}=setup(t)
  vault.security=async()=>{calls.push('security');return {recoveryAlerts:[]}}
  for (const extra of ['--new-device','--json','untrusted-raw']) {
    assert.equal(recoveryArgs(['alerts',extra]),false)
    await assert.rejects(run(['alerts',extra]),/Invalid arguments/)
  }
  process.env[drill]='0'
  await assert.rejects(run(['alerts']),/local drill/)
  process.env[drill]='1'
  configure('https://remote.invalid')
  await assert.rejects(run(['alerts']),/local drill/)
  assert.deepEqual(calls,[])
  assert.deepEqual(prompts,[])
  configure()
  await run(['alerts'],[pass,loginCode])
  assert.deepEqual(calls,['client','unlock','mfa','security','lock'])
  assert.deepEqual(prompts,[translator('en')('master'),translator('en')('otp')])
})

local('all six alert kinds and four delivery states use localized text, UTC and no internal IDs', async t=>{
  const {run,vault}=setup(t)
  const recoveryAlerts=Array.from({length:50},(_,i)=>sampleAlert(i))
  recoveryAlerts[1].at=recoveryAlerts[0].at
  vault.security=async()=>({recoveryAlerts,unrelated:content})
  const kindKeys = ['alertEnabled','alertReplaced','alertRevoked','alertAuthorized','alertRecovered','alertInvalidated']
  const deliveryKeys = ['alertUnconfigured','alertPending','alertDelivered','alertFailed']
  for (const lang of ['en','ja','zh']) {
    const tr=translator(lang)
    const text=await run(['alerts'],[pass,loginCode],lang)
    const lines=text.split('\n')
    assert.equal(lines.length,53)
    assert.equal(lines[0],tr('alertsTitle'))
    recoveryAlerts.forEach(({id,at},i)=>{
      assert.ok(!text.includes(id))
      assert.equal(lines[i+1], [new Date(at).toISOString(),tr(kindKeys[i%6]),tr(deliveryKeys[i%4])].join(' · '))
    })
    assert.equal(lines.at(-2),tr('alertsReceipt'))
    assert.equal(lines.at(-1),tr('alertsReview'))
    assert.ok(lines.at(-1).includes('reset-access'))
  }
})

local('alert history absent, empty and receiver unconfigured are distinct outcomes', async t=>{
  const {run,vault}=setup(t)
  const tr=translator('en')
  vault.security=async()=>({twoFactorEnabled:true})
  assert.equal(await run(['alerts'],[pass,loginCode]),tr('alertsUnavailable'))
  vault.security=async()=>({recoveryAlerts:[]})
  assert.equal(await run(['alerts'],[pass,loginCode]),tr('alertsEmpty'))
  vault.security=async()=>({recoveryAlerts:[sampleAlert(0)]})
  assert.ok((await run(['alerts'],[pass,loginCode])).includes(tr('alertUnconfigured')))
})

local('reject an entire malformed alert page without emitting partial results or raw errors', async t=>{
  const {run,vault}=setup(t)
  const first=sampleAlert(0), second=sampleAlert(1)
  const expected=translator('en')('alertsFailed')
  for (const recoveryAlerts of [
    null,{},content,[first,null],[first,[]],[first,first],Array.from({length:51},(_,i)=>sampleAlert(i)),
    ...[
      {id:'A'.repeat(32)},{id:'0'.repeat(31)},{id:null},{id:'untrusted-raw'},
      {kind:'constructor'},{kind:'__proto__'},{kind:content},{kind:['enabled']},
      {delivery:'pending\n'},{delivery:'toString'},{delivery:content},{delivery:['delivered']},
      {at:-1},{at:3.5},{at:first.at+1},{at:Infinity},{at:Number.MAX_SAFE_INTEGER},
      {at:'1700000000000'},{payload:content},
    ].map(patch=>[first,{...second,...patch}]),
  ]) {
    vault.security=async()=>({recoveryAlerts})
    await assert.rejects(run(['alerts'],[pass,loginCode]),e=>e.message===expected)
  }
  let requests=0
  vault.security=async()=>{requests++;throw new CliError('untrusted-raw')}
  await assert.rejects(run(['alerts'],[pass,loginCode]),e=>e.message===expected)
  assert.equal(requests,1)
})
