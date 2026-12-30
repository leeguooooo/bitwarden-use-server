import { randomUUID } from 'node:crypto'
import { validRunArgs } from './agent.mjs'
import { CliError } from './language.mjs'

const root = '/v1/team/tasks'
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
const scope = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)
const action = value => typeof value === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(value)
const time = value => Number.isSafeInteger(value) && value >= 0 && value <= 253402300799999
const utc = value => new Date(value).toISOString()
const uniqueIds = ids => Array.isArray(ids) && ids.length <= 32 && ids.every(uuid) && ids.length === new Set(ids).size
const exact = (row, keys) => row && typeof row === 'object' && !Array.isArray(row) &&
  Object.keys(row).length === keys.length && keys.every(key => Object.hasOwn(row,key))
const states = {
  ready:'taskReady', requested:'taskRequested', claimed:'taskClaimed', succeeded:'taskSucceeded',
  stopped:'taskNotStarted',failed:'taskFailure', canceled:'taskCanceled', expired:'taskExpired', invalid:'taskInvalid', unknown:'taskUncertain',
}
const taskKeys = [
  'id','memberId','resourceId','version','vaultId','environment','action','state',
  'createdAt','expiresAt','requestedAt','claimedAt','finishedAt',
]

export function validTaskArgs(args) {
  if (!Array.isArray(args)) return false
  const [verb,first,second,operation,minutes] = args
  if (verb === 'list') return args.length === 1
  if (verb === 'bind') return args.length>=4 && uuid(first) && args.every(a=>typeof a==='string') &&
    validRunArgs(args.slice(1))
  if (verb === 'cancel' || verb === 'approve') return args.length === 2 && uuid(first)
  return verb === 'grant' && args.length === 5 && uuid(first) && uuid(second) && action(operation) &&
    typeof minutes === 'string' && /^(?:[1-9]|[1-5][0-9]|60)$/.test(minutes)
}

function check(ok) {
  if (!ok) throw Error()
}

// Reject the whole page if any row is ambiguous or could carry an untrusted
// executable, argument vector or value. No row is displayed before this pass.
function checkedTasks(result) {
  check(exact(result,['orgId','tasks']) && uuid(result.orgId) &&
    Array.isArray(result.tasks) && result.tasks.length <= 200)
  const seen = new Set()
  for (const row of result.tasks) {
    check(exact(row,taskKeys) && uuid(row.id) && !seen.has(row.id))
    seen.add(row.id)
    check(uuid(row.memberId) && uuid(row.resourceId) && uuid(row.version) && scope(row.vaultId) &&
      scope(row.environment) && action(row.action) && typeof row.state === 'string' && Object.hasOwn(states,row.state))
    check(time(row.createdAt) && time(row.expiresAt) && row.expiresAt > row.createdAt &&
      row.expiresAt - row.createdAt <= 3600000)
    let last = row.createdAt
    for (const value of [row.requestedAt,row.claimedAt,row.finishedAt]) {
      if (value === null) continue
      check(time(value) && value >= last)
      last = value
    }
    // A request can expire or be invalidated before the owner claims it.
    // A claimed program may finish after the original grant expires.
    const claimed = ['claimed','unknown','succeeded','failed','stopped'].includes(row.state)
    const finished = ['succeeded','failed','canceled','stopped'].includes(row.state)
    check((row.claimedAt !== null) === claimed && (row.finishedAt !== null) === finished)
    if (row.state === 'ready') check(row.requestedAt === null)
    if (row.state === 'requested' || claimed) check(row.requestedAt !== null)
    if (row.requestedAt !== null) check(row.requestedAt < row.expiresAt)
    if (claimed) check(row.claimedAt < row.expiresAt)
  }
  return result.tasks.map(row => ({...row,orgId:result.orgId}))
}

function unique(rows,id) {
  check(Array.isArray(rows))
  const matches = rows.filter(row => row?.id === id)
  check(matches.length === 1)
  return matches[0]
}

function active(member, members, now) {
  const current = m => m.active === true && (m.expiresAt === null || (time(m.expiresAt) && m.expiresAt > now))
  if (!current(member)) return false
  if (member.kind === 'employee') return member.sponsorId === null
  if (member.kind !== 'guest' || !uuid(member.sponsorId) || member.expiresAt === null) return false
  const sponsor = unique(members,member.sponsorId)
  return sponsor.kind === 'employee' && sponsor.sponsorId === null && current(sponsor)
}

function grantTarget(snapshot,resourceId,memberId) {
  const {orgId,resources,members,groups=[]} = snapshot
  check(uuid(orgId) && Array.isArray(groups))
  const member = unique(members,memberId)
  const resource = unique(resources,resourceId)
  check(active(member,members,Date.now()))
  check(uuid(resource.version) && scope(resource.vaultId) && scope(resource.environment) &&
    uniqueIds(resource.memberIds) && !resource.memberIds.includes(memberId))
  if (resource.directIds !== undefined)
    check(uniqueIds(resource.directIds) && !resource.directIds.includes(memberId))
  for (const group of groups) {
    check(uniqueIds(group.resourceIds) && uniqueIds(group.memberIds))
    if (group.resourceIds.includes(resourceId)) check(!group.memberIds.includes(memberId))
  }
  return {orgId,resource,member,members}
}

function scopeLine(t, orgId, resource, resourceId, memberId, operation) {
  return t('taskScope',orgId,resource.vaultId,resource.environment,resourceId,
    resource.version,memberId,operation)
}

function taskLine(t, task) {
  const parts = [
    t('taskId',task.id), t(states[task.state]),
    scopeLine(t,task.orgId,task,task.resourceId,task.memberId,task.action),
    t('taskWindow',utc(task.createdAt),utc(task.expiresAt)),
  ]
  for (const [property,key] of [
    ['requestedAt','taskRequestedAt'],['claimedAt','taskClaimedAt'],['finishedAt','taskFinishedAt'],
  ]) if (task[property] !== null) parts.push(t(key,utc(task[property])))
  return parts.join(' · ')
}

export async function taskCommand(args, vault, {home,principal,ask,t,lang,approveTask}) {
  if (!validTaskArgs(args)) throw new CliError(t('invalid'))
  const [verb,first,second,operation,minutes] = args
  const confirm = async word => {
    let input
    try { input = await ask(t(word === 'grant' ? 'taskGrantConfirm' : 'taskCancelConfirm'),true) }
    catch { throw new CliError(t('cancel')) }
    if (input !== word) throw new CliError(t('cancel'))
  }
  async function post(path,body,version) {
    try {
      const reply = await vault.request(path,'POST',body,version ? {'if-match':version} : undefined)
      check(exact(reply,['ok']) && reply.ok === true)
    } catch (error) {
      if ([400,401,403,404,409,413,422,428,429].includes(error?.httpStatus) || error?.code==='SESSION_ENDED')
        throw new CliError(t('taskDenied'))
      throw new CliError(t('taskWriteUnknown'))
    }
  }

  if (verb === 'grant') {
    let target
    try {
      const team = await vault.team()
      target = grantTarget(await team.overview({history:false}),first,second)
    } catch {
      throw new CliError(t('taskGrantDenied'))
    }
    const {orgId,resource,member,members} = target
    const id = randomUUID()
    console.error(t('taskId',id))
    console.error(scopeLine(t,orgId,resource,first,second,operation))
    console.error(t('taskDuration',minutes))
    await confirm('grant')
    const now = Date.now()
    if (!active(member,members,now)) throw new CliError(t('taskGrantDenied'))
    await post(root,{id,memberId:second,resourceId:first,version:resource.version,
      action:operation,expiresAt:now + Number(minutes)*60000})
    console.log(t('taskGranted',id))
    return
  }

  let rows
  try { rows = checkedTasks(await vault.request(root,'GET')) }
  catch { throw new CliError(t('taskListError')) }
  if (verb === 'list') {
    if (!rows.length) console.log(t('taskEmpty'))
    for (const row of rows) console.log(taskLine(t,row))
    return
  }
  const task = rows.find(row => row.id === first)
  if (!task || task.expiresAt <= Date.now()) throw new CliError(t('taskDenied'))
  if (verb === 'bind') {
    console.error(taskLine(t,task))
    const {bindTask} = await import('./task-runner.mjs')
    await bindTask(home,principal,vault,task,args.slice(3),{ask,t})
    console.log(t('taskBound',task.id))
    return
  }
  if (verb === 'cancel') {
    if (!['ready','requested'].includes(task.state)) throw new CliError(t('taskDenied'))
    console.error(taskLine(t,task))
    await confirm('cancel')
    if (task.expiresAt <= Date.now()) throw new CliError(t('taskDenied'))
    await post(root+'/'+first+'/cancel',undefined,task.version)
    console.log(t('taskCanceledId',first))
    return
  }

  if (task.state !== 'requested') throw new CliError(t('taskDenied'))
  let approve
  try { approve = approveTask ?? (await import('./task-runner.mjs')).approveTask }
  catch { throw new CliError(t('taskDenied')) }
  if (typeof approve !== 'function') throw new CliError(t('taskDenied'))
  try {
    const result = await approve(home,{origin:principal.origin,email:principal.email},vault,task,{ask,t,lang})
    check(result === undefined)
  } catch (error) {
    if (error instanceof CliError && ['taskDenied','taskFailed','taskStopped','taskUnknown','cancel']
      .some(key => t(key) === error.message)) throw error
    throw new CliError(t('taskUnknown'))
  }
  console.log(t('taskApproved',first))
}

// The requester never needs the owner's local profile or master password.
// Ask for the expected destination separately and before reading the link.
export function validMemberTaskArgs(args) {
  return Array.isArray(args) && ((args.length===1 && args[0]==='inbox') ||
    (args.length===2 && args[0]==='request' && uuid(args[1])))
}
export async function memberTaskCommand(args,{ask,t}) {
  if (!validMemberTaskArgs(args)) throw new CliError(t('invalid'))
  const {parseMemberLink,memberTasks,requestMemberTask}=await import('../ui/team-client.js')
  let origin,credentials,tasks,rows
  try {
    origin=await ask(t('taskServer'),true)
    const url=new URL(origin)
    check(url.origin===origin && (url.protocol==='https:' ||
      (url.protocol==='http:' && url.hostname==='127.0.0.1')))
    const link=await ask(t('taskLink'),true)
    const prefix=origin+'/team'
    check(link.startsWith(prefix+'#v1.'))
    credentials=parseMemberLink(link.slice(prefix.length))
    check(credentials)
    tasks=await memberTasks(origin,credentials)
    rows=checkedTasks({orgId:credentials.orgId,tasks})
  } catch { throw new CliError(t('taskListError')) }
  if (args[0]==='inbox') {
    if (!rows.length) console.log(t('taskEmpty'))
    for (const row of rows) console.log(taskLine(t,row))
    return
  }
  const index=rows.findIndex(row=>row.id===args[1])
  const target=rows[index]
  if (!target || target.state!=='ready' || target.expiresAt<=Date.now()) throw new CliError(t('taskDenied'))
  console.error(taskLine(t,target))
  if (await ask(t('taskRequestConfirm'),true)!=='request') throw new CliError(t('cancel'))
  if (target.expiresAt<=Date.now()) throw new CliError(t('taskDenied'))
  try {
    await requestMemberTask(origin,credentials,tasks[index])
  } catch (error) {
    if ([400,401,403,404,409,428,429].includes(error?.status)) throw new CliError(t('taskDenied'))
    throw new CliError(t('taskWriteUnknown'))
  }
  console.log(t('taskSubmitted',target.id))
}
