// A request specifies no local command. Only an owner's private policy can
// name a native helper, its fixed arguments and the exact fields it accepts.
import {constants, readFileSync, writeFileSync, lstatSync} from 'node:fs'
import {join} from 'node:path'
import {randomBytes,randomUUID} from 'node:crypto'
import {checkLocation, helperDigest, validRunArgs, verifyHelper, deliver} from './agent.mjs'
import {CliError} from './language.mjs'

const root='/v1/team/tasks/'
const pinned=['orgId','memberId','resourceId','version','vaultId','environment','action']
const keys=['origin','email','taskId',...pinned,'executable','argv','sha256','fields']
const requireValue=ok=>{if (!ok) throw Error()}
export const validNames = fields => Array.isArray(fields) && fields.length<=64 &&
  fields.every(k=>typeof k==='string' && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(k) &&
    !['__proto__','prototype','constructor'].includes(k)) && new Set(fields).size===fields.length
function filename(home,task) {
  requireValue(typeof task.id==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(task.id))
  return join(home,'task-'+task.id+'.json')
}
export async function bindTask(home,principal,vault,task,args,{ask,t}) {
  try {
    requireValue(['darwin','linux'].includes(process.platform) && ['ready','requested'].includes(task.state))
    requireValue(principal.origin===vault.origin && validRunArgs([task.id,'--',...args]))
    checkLocation(join(home,'profile.json'),true)
    const file=filename(home,task)
    requireValue(!lstatSync(file,{throwIfNoEntry:false}))
    await resourceFor(await vault.team(),task)
    const [executable,...argv]=args
    const sha256=await helperDigest(executable)
    const input=await ask(t('taskNames'),true)
    const fields=input==='' ? [] : input.split(',').map(k=>k.trim())
    requireValue(validNames(fields))
    const info=JSON.stringify({task:task.id,executable,argv,sha256,fields:fields.length || 1})
    if (await ask(t('taskBindConfirm',info),true)!=='bind') throw new CliError(t('cancel'))
    const scope=Object.fromEntries(pinned.map(k=>[k,task[k]]))
    const rule={origin:principal.origin,email:principal.email,taskId:task.id,...scope,executable,argv,sha256,fields}
    await verifyHelper(executable,sha256)
    requireValue(task.expiresAt>Date.now())
    writeFileSync(file,JSON.stringify(rule)+'\n',{flag:'wx',mode:0o600,flush:true})
    await policy(home,principal,task)
  } catch(error) {
    if (error instanceof CliError && error.message===t('cancel')) throw error
    throw new CliError(t('taskDenied'))
  }
}

async function policy(home,principal,task) {
  requireValue(['darwin','linux'].includes(process.platform))
  const file=filename(home,task)
  checkLocation(file,true)
  const stat=lstatSync(file)
  requireValue(stat.nlink===1 && (stat.mode&0o777)===0o600)
  const rule=JSON.parse(readFileSync(file,{encoding:'utf8',flag:constants.O_RDONLY|constants.O_NOFOLLOW}))
  requireValue(rule.taskId===task.id)
  requireValue(Object.keys(rule).length===keys.length && keys.every(k=>Object.hasOwn(rule,k)))
  requireValue(rule.origin===principal.origin && rule.email===principal.email && pinned.every(k=>rule[k]===task[k]))
  requireValue(typeof rule.executable==='string' && Array.isArray(rule.argv) &&
    rule.argv.every(x=>typeof x==='string') && validRunArgs([task.id,'--',rule.executable,...rule.argv]))
  requireValue(typeof rule.sha256==='string' && /^[a-f0-9]{64}$/.test(rule.sha256))
  requireValue(validNames(rule.fields))
  await verifyHelper(rule.executable,rule.sha256)
  return rule
}

async function consent(rule,task,ask,t,lang) {
  const info=JSON.stringify({task:task.id,member:task.memberId,resource:task.resourceId,
    version:task.version,project:task.vaultId,environment:task.environment,action:task.action,
    executable:rule.executable,argv:rule.argv,sha256:rule.sha256,fields:rule.fields.length || 1,
    destination:'stdin (JSON)'})
  const nonce=randomBytes(4).toString('hex')
  const deadline=Math.min(task.expiresAt,Date.now()+60000)
  const prompt=lang==='zh' ? '只运行一次。程序将收到选定字段的明文，申请人只收到状态。请核对本机程序和任务。输入 '+nonce+' 确认' :
    lang==='ja' ? '指定した項目の平文をこのプログラムに一度だけ渡します。申請者は結果の状態だけを受け取ります。確認後 '+nonce+' と入力' :
    'Run once. The helper receives the selected plaintext fields. Only status goes to the requester. Verify the task and program. Enter '+nonce+' to confirm'
  const stop=new AbortController()
  let timer
  try {
    const timeout=new Promise(resolve=>{
      timer=setTimeout(()=>{stop.abort();resolve(null)},Math.max(0,deadline-Date.now()))
    })
    const answer=await Promise.race([ask(info+'\n'+prompt,true,stop.signal),timeout])
    if (answer!==nonce || Date.now()>=deadline || stop.signal.aborted) throw Error()
  } catch { throw new CliError(t('cancel')) }
  finally { clearTimeout(timer) }
}

export async function resourceFor(team,task) {
  const state=await team.overview({history:false})
  requireValue(state.orgId===task.orgId)
  const member=state.members.find(row=>row.id===task.memberId)
  const active=row=>row?.active===true && (row.expiresAt===null || row.expiresAt>Date.now())
  requireValue(active(member) && (member.kind==='employee' ||
    (member.kind==='guest' && active(state.members.find(row=>row.id===member.sponsorId && row.kind==='employee')))))
  const resource=state.resources.find(row=>row.id===task.resourceId)
  requireValue(resource && resource.version===task.version && resource.vaultId===task.vaultId &&
    resource.environment===task.environment && !resource.memberIds.includes(task.memberId))
  return resource
}
export function selected(fields,rule) {
  const output=Object.create(null)
  const names=rule.fields.length ? rule.fields : fields.length===1 ? [fields[0][0]] : []
  requireValue(names.length && validNames(names))
  for (const name of names) {
    const entries=fields.filter(pair=>pair[0]===name)
    requireValue(entries.length===1 && typeof entries[0][1]==='string' && entries[0][1].length>0)
    output[name]=entries[0][1]
  }
  return JSON.stringify(output)
}

export async function approveTask(home,principal,vault,task,{ask,t,lang}) {
  const deny=()=>{ throw new CliError(t('taskDenied')) }
  const unknown=()=>{ throw new CliError(t('taskUnknown')) }
  let rule,team
  try {
    requireValue(task.state==='requested' && task.expiresAt>Date.now() && principal.origin===vault.origin)
    rule=await policy(home,principal,task)
    team=await vault.team()
    await resourceFor(team,task)
  } catch { deny() }
  await consent(rule,task,ask,t,lang)
  const checkPolicy=async()=>{
    requireValue(JSON.stringify(await policy(home,principal,task))===JSON.stringify(rule))
    requireValue(task.expiresAt>Date.now())
  }
  let payload
  try {
    await checkPolicy()
    const resource=await resourceFor(team,task)
    payload=selected(await team.read(resource),rule)
    requireValue(task.expiresAt>Date.now())
  } catch { deny() }
  const attemptId=randomUUID()
  const submit=async (operation,body)=>{
    const out=await vault.request(root+task.id+'/'+operation,'POST',body,{'if-match':task.version})
    requireValue(out?.ok===true && Object.keys(out).length===1)
  }
  // The claim serializes competing approvals. Never start after a missing
  // response, and never retry if the helper's result cannot be reported.
  const started=Date.now()
  try { await submit('claim',{attemptId,protocol:'start-v1'}) }
  catch (error) {
    if ([401,403,404,409,428].includes(error.httpStatus) || error.code==='SESSION_ENDED') deny()
    unknown()
  }
  let state='stopped'
  try {
    await checkPolicy()
    requireValue(Date.now()-started<20000)
    const before=lstatSync(rule.executable,{bigint:true})
    const dispatch=Date.now()
    try { await submit('start',{attemptId}) }
    catch (error) {
      if (![400,401,403,404,409,422,428,429].includes(error?.httpStatus) && error?.code!=='SESSION_ENDED')
        unknown()
      deny()
    }
    // No more async work between receipt and spawn. A slow/missing start
    // receipt must not allow a later replay, even if the server committed.
    const after=lstatSync(rule.executable,{bigint:true})
    requireValue(['dev','ino','ctimeNs','mtimeNs','size'].every(k=>before[k]===after[k]))
    requireValue(Date.now()-dispatch<5000 && task.expiresAt>Date.now())
    state='failed'
    await deliver(rule.executable,rule.argv,payload,t)
    state='succeeded'
  } catch (error) {
    // The receipt remains unresolved and becomes unknown after 60 seconds.
    if (error?.uncertain || error?.message===t('taskUnknown')) unknown()
    if (error?.notStarted) state='stopped'
  } finally { payload=null }
  try { await submit('finish',{attemptId,state}) } catch { unknown() }
  if (state==='stopped') throw new CliError(t('taskStopped'))
  if (state!=='succeeded') throw new CliError(t('taskFailed'))
}
