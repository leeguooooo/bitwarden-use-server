// Machine credentials never unlock a vault. Keep the key and bearer token on
// the operator's trusted host. The server stores only the scoped ciphertext.
import { randomBytes,randomUUID,createHash,timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import {
  constants,openSync,closeSync,fstatSync,lstatSync,readFileSync,writeFileSync,fsyncSync,
  mkdirSync,readdirSync,renameSync,unlinkSync,
} from 'node:fs'
import { checkLocation,helperDigest,verifyHelper,validRunArgs,deliver } from './agent.mjs'
import { selected,validNames,resourceFor } from './task-runner.mjs'
import { machineProfile } from './machines.mjs'
import { CliError } from './language.mjs'

const root='/v1/team/machines'
const uuid=s=>typeof s==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s)
const slug=s=>typeof s==='string' && /^[a-z][a-z0-9-]{0,47}$/.test(s)
const label=s=>typeof s==='string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(s)
const allowed=n=>Number.isSafeInteger(n) && n>=1 && n<=100
const check=ok=>{ if (!ok) throw Error() }
const names=['origin','email','orgId','id','memberId','resourceId','version','vaultId','environment',
  'action','expiresAt','limit','program','sha256','token','key']
const hash=value=>createHash('sha256').update(value).digest('base64url')
const same=(a,b)=>['dev','ino','ctimeNs','mtimeNs','size'].every(k=>a[k]===b[k])

function directory(home,id) {
  check(['linux','darwin'].includes(process.platform) && uuid(id))
  checkLocation(join(home,'profile.json'),true)
  return join(home,'machine-'+id)
}
function privatePath(path) {
  const st=lstatSync(path)
  check(st.isDirectory() && st.uid===process.getuid() && (st.mode&0o777)===0o700)
}
function syncDir(path) {
  const fd=openSync(path,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW)
  try { fsyncSync(fd) } finally { closeSync(fd) }
}
function readBytes(dir) {
  privatePath(dir)
  const file=join(dir,'credential.json')
  checkLocation(file,true)
  const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try {
    const st=fstatSync(fd,{bigint:true})
    check(st.isFile() && st.nlink===1n && (st.mode&0o7777n)===0o600n && st.uid===BigInt(process.getuid()))
    check(st.size>0 && st.size<=65536)
    const bytes=readFileSync(fd)
    check(same(st,lstatSync(file,{bigint:true})) && BigInt(bytes.length)===st.size)
    return bytes
  } finally { closeSync(fd) }
}
function store(home,row) {
  const dir=directory(home,row.id)
  const bytes=Buffer.from(JSON.stringify(row))
  let saved
  try {
    check(bytes.length<=65536)
    mkdirSync(dir,{mode:0o700})
    writeFileSync(join(dir,'credential.json'),bytes,{flag:'wx',mode:0o600,flush:true})
    syncDir(dir)
    syncDir(home)
    saved=readBytes(dir)
    check(timingSafeEqual(saved,bytes))
  } finally { bytes.fill(0); saved?.fill(0) }
}
function validate(row,id,principal) {
  check(row && Object.keys(row).length===names.length && names.every(k=>Object.hasOwn(row,k)))
  check(row.id===id && row.email===principal.email && row.origin===principal.origin)
  const url=new URL(row.origin)
  check(url.origin===row.origin && (url.protocol==='https:' ||
    (url.protocol==='http:' && ['localhost','127.0.0.1'].includes(url.hostname))))
  check([id,row.orgId,row.memberId,row.resourceId,row.version].every(uuid) && label(row.vaultId) &&
    label(row.environment) && slug(row.action) && allowed(row.limit))
  check(Number.isSafeInteger(row.expiresAt) && row.expiresAt>Date.now())
  check(Array.isArray(row.program) && row.program.every(v=>typeof v==='string') &&
    validRunArgs([id,'--',...row.program]))
  for(const k of ['sha256','token']) check(typeof row[k]==='string' && /^[a-f0-9]{64}$/.test(row[k]))
  check(typeof row.key==='string' && /^[a-zA-Z0-9_-]{43}$/.test(row.key))
}
function binding(row,iv) {
  return {name:'AES-GCM',iv,additionalData:Buffer.from(JSON.stringify([
    'kt-machine-v1',...names.slice(0,-2).map(k=>row[k]),hash(row.token),
  ]))}
}
async function crypt(row,operation,data,iv) {
  const raw=Buffer.from(row.key,'base64url')
  try {
    check(raw.length===32 && raw.toString('base64url')===row.key)
    const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,[operation])
    return Buffer.from(await crypto.subtle[operation](binding(row,iv),key,data))
  } finally { raw.fill(0) }
}
async function approve(row,previous,count,ask,t,lang) {
  const meta=JSON.stringify({id:row.id,member:row.memberId,project:row.vaultId,environment:row.environment,
    action:row.action,resource:row.resourceId,version:row.version,until:new Date(row.expiresAt).toISOString(),
    uses:row.limit,program:row.program,fields:count,sha256:row.sha256,previous:previous?.id ?? null})
  const code=randomBytes(4).toString('hex')
  const prompt=lang==='zh' ? '授权此机器在期限和次数内免交互运行。凭据持有人可取得所选明文。换发会撤销旧授权。核对程序摘要后输入 '+code+' 确认' :
    lang==='ja' ? '期限と回数内の無人実行を許可します。認証情報の保持者は指定した平文を取得できます。再発行時は旧許可を無効化します。ハッシュを確認して '+code+' と入力' :
    'Allow unattended runs within this time and count. The credential holder can read selected values. Rotation revokes the old grant. Check the digest. Enter '+code+' to confirm'
  const stop=new AbortController()
  const until=Date.now()+60000
  let timer
  try {
    const timeout=new Promise(resolve=>{timer=setTimeout(()=>{stop.abort();resolve(null)},60000)})
    const answer=await Promise.race([ask(meta+'\n'+prompt,true,stop.signal),timeout])
    check(answer===code && Date.now()<until && !stop.signal.aborted)
  } catch { throw new CliError(t('cancel')) }
  finally { clearTimeout(timer) }
}

export async function issueMachine(home,principal,vault,options,{ask,t,lang}) {
  const {memberId,resourceId,action,program,minutes,limit,previous}=options
  let errorKey='machineDenied'
  let data
  try {
    check(!vault.offline && principal.origin===vault.origin && slug(action) && uuid(memberId) &&
      uuid(resourceId) && allowed(limit) && Number.isInteger(minutes) && minutes>=1 && minutes<=43200)
    const team=await vault.team()
    const {orgId,resources}=await team.overview({history:false})
    const resource=resources.find(r=>r.id===resourceId)
    check(resource && uuid(orgId))
    if (previous) check(previous.orgId===orgId && previous.memberId===memberId &&
      previous.resourceId===resourceId && previous.action===action && previous.vaultId===resource.vaultId &&
      previous.environment===resource.environment && uuid(previous.id))
    const id=randomUUID()
    directory(home,id)
    check(Array.isArray(program) && program.every(s=>typeof s==='string') && validRunArgs([id,'--',...program]))
    const row={origin:principal.origin,email:principal.email,orgId,id,memberId,resourceId,version:resource.version,
      vaultId:resource.vaultId,environment:resource.environment,action,expiresAt:Date.now()+minutes*60000,
      limit,program:[...program],sha256:await helperDigest(program[0])}
    await resourceFor(team,row)
    const input=await ask(t('taskNames'),true)
    const fields=input==='' ? [] : input.split(',').map(name=>name.trim())
    check(validNames(fields))
    await approve(row,previous,fields.length || 1,ask,t,lang)
    const current=await resourceFor(team,row)
    data=Buffer.from(selected(await team.read(current),{fields}))
    check(data.length<=70000)
    row.token=randomBytes(32).toString('hex')
    row.key=randomBytes(32).toString('base64url')
    validate(row,id,principal)
    const iv=randomBytes(12)
    const envelope=Buffer.concat([iv,await crypt(row,'encrypt',data,iv)]).toString('base64url')
    data.fill(0)
    await verifyHelper(row.program[0],row.sha256)
    errorKey='machineFile'
    store(home,row)
    errorKey='machineUnknown'
    const out=await vault.request(root,'POST',{id,memberId,resourceId,version:row.version,
      action,expiresAt:row.expiresAt,limit,tokenHash:hash(row.token),envelope,previousId:previous?.id ?? null})
    check(out?.ok===true && Object.keys(out).length===1)
    return id
  } catch(error) {
    if (error instanceof CliError && error.message===t('cancel')) throw error
    if ([400,401,403,409,422,428].includes(error?.httpStatus)) errorKey='machineDenied'
    throw new CliError(t(errorKey))
  } finally { data?.fill(0) }
}

async function operation(row,verb,body) {
  const res=await fetch(row.origin+'/v1/machine/'+row.id+'/'+verb,{
    method:'POST',redirect:'error',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',
    signal:AbortSignal.timeout(10000),
    headers:{authorization:'Machine '+row.token,'if-match':row.version,'content-type':'application/json'},
    body:JSON.stringify(body),
  })
  if (!res.ok) throw Object.assign(Error(),{status:res.status})
  check(res.status===200 && /^application\/json\b/i.test(res.headers.get('content-type') || ''))
  const reader=res.body.getReader()
  let size=0
  const chunks=[]
  try {
    while (true) {
      const {done,value}=await reader.read()
      if (done) break
      if ((size+=value.length)>102400) throw Error()
      chunks.push(value)
    }
  } finally { await reader.cancel().catch(()=>{}) }
  const data=JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (verb==='start') {
    check(data?.runId===body.runId && Object.keys(data).length===2 && typeof data.envelope==='string' &&
      /^[a-zA-Z0-9_-]{40,}$/.test(data.envelope))
    return data.envelope
  }
  check(data?.ok===true && Object.keys(data).length===1)
}

// Do not recover automatically from a process crash or lost receipt. A
// pending marker blocks future scheduler ticks until the owner rotates.
function reserve(dir,limit,runId) {
  const pending=join(dir,'pending')
  check(readdirSync(dir).filter(name=>name.endsWith('.receipt')).length<limit)
  writeFileSync(pending,runId,{mode:0o600,flag:'wx',flush:true})
  syncDir(dir)
  return (charged=true)=>{
    privatePath(dir)
    checkLocation(pending,true)
    check(readFileSync(pending,'utf8')===runId)
    if (!charged) unlinkSync(pending)
    else renameSync(pending,join(dir,runId+'.receipt'))
    syncDir(dir)
  }
}

export async function runMachine(home,principal,id,{t}) {
  let row,dir,bytes,payload,release
  const runId=randomUUID()
  const fail=key=>{throw new CliError(t(key))}
  try {
    dir=directory(home,id)
    bytes=readBytes(dir)
    row=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
    validate(row,id,principal)
    await verifyHelper(row.program[0],row.sha256)
  } catch { bytes?.fill(0); fail('machineFile') }
  try {
    try { release=reserve(dir,row.limit,runId) } catch { fail('machineDenied') }
    try { await operation(row,'claim',{runId}) }
    catch (e) {
      // A definitive refusal returned no envelope. Uncertain transport
      // failures keep the latch, including partial success responses.
      if ([400,401,403,404,409,422,428,429].includes(e?.status)) {
        try { release(false) } catch { fail('machineUnknown') }
        fail('machineDenied')
      }
      fail('machineUnknown')
    }
    let state='stopped'
    try {
      await verifyHelper(row.program[0],row.sha256)
      const before=lstatSync(row.program[0],{bigint:true})
      const recheck=()=>{
        validate(row,id,machineProfile(home,t))
        const reread=readBytes(dir)
        try { check(timingSafeEqual(bytes,reread)) } finally { reread.fill(0) }
      }
      recheck()
      check(row.expiresAt>Date.now())
      const started=performance.now()
      const box=await operation(row,'start',{runId})
      const sealed=Buffer.from(box,'base64url')
      check(sealed.length>28 && sealed.toString('base64url')===box)
      payload=await crypt(row,'decrypt',sealed.subarray(12),sealed.subarray(0,12))
      const output=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(payload))
      const fields=Object.keys(output)
      check(fields.length>0 && validNames(fields) && fields.every(k=>typeof output[k]==='string' && output[k]))
      recheck()
      check(performance.now()-started<5000 && row.expiresAt>Date.now() &&
        same(before,lstatSync(row.program[0],{bigint:true})))
      state='failed'
      await deliver(row.program[0],row.program.slice(1),payload,t)
      state='succeeded'
    } catch (error) {
      if (error?.uncertain) fail('machineUnknown')
      if (error?.notStarted) state='stopped'
    } finally { payload?.fill(0) }
    try {
      await operation(row,'finish',{runId,state})
      release()
    } catch { fail('machineUnknown') }
    if (state!=='succeeded') fail(state==='stopped'?'machineStopped':'machineFailed')
  } finally { bytes.fill(0) }
}
