// The scheduler enters here with an ID only. Programs and fixed arguments are
// accepted exclusively by the interactive owner's issue/rotate commands.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { join } from 'node:path'
import { checkLocation, validRunArgs } from './agent.mjs'
import { CliError } from './language.mjs'

const root = '/v1/team/machines'
const uuid = s => typeof s === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s)
const scope = s => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(s)
const action = s => typeof s === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(s)
const count = (n,max) => Number.isSafeInteger(n) && n >= 1 && n <= max
const decimal = (s,max) => /^[1-9][0-9]{0,4}$/.test(s) && count(Number(s),max)
const time = n => Number.isSafeInteger(n) && n >= 0 && n <= 253402300799999
const utc = n => new Date(n).toISOString()
const exact = (row,keys) => row && typeof row === 'object' && !Array.isArray(row) &&
  Object.keys(row).length === keys.length && keys.every(k => Object.hasOwn(row,k))

function check(ok) {
  if (!ok) throw Error()
}

export function validMachineArgs(args) {
  if (!Array.isArray(args) || !args.every(s => typeof s === 'string')) return false
  const [verb,id] = args
  if (verb === 'list') return args.length === 1
  if (!uuid(id)) return false
  if (['run','revoke','history'].includes(verb)) return args.length === 2
  if (verb !== 'rotate' && verb !== 'issue') return false
  if (verb === 'issue' && !(uuid(args[2]) && action(args[3]))) return false
  const i = verb === 'issue' ? 4 : 2
  return decimal(args[i],43200) && decimal(args[i+1],100) && validRunArgs([id,...args.slice(i+2)])
}

// Reject links, unsafe ancestors, a replaced profile, and a file accessible
// to another user. The noninteractive path never runs setup or reads a vault.
export function machineProfile(home,t) {
  let fd, data
  try {
    const path = join(home,'profile.json')
    check(process.getuid && constants.O_NOFOLLOW && constants.O_NONBLOCK)
    checkLocation(path,true)
    const original = lstatSync(path)
    const verify = st => check(st.isFile() && st.nlink === 1 && st.uid === process.getuid() &&
      (st.mode & 0o7777) === 0o600 && st.size > 0 && st.size <= 65536 &&
      st.dev === original.dev && st.ino === original.ino && st.size === original.size &&
      st.mtimeMs === original.mtimeMs && st.ctimeMs === original.ctimeMs)
    verify(original)
    fd = openSync(path,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    verify(fstatSync(fd))
    data = new Uint8Array(original.size)
    let offset = 0
    while (offset < data.length) {
      const n = readSync(fd,data,offset,data.length-offset)
      check(n > 0)
      offset += n
    }
    verify(fstatSync(fd))
    verify(lstatSync(path))
    const row = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))
    check(exact(row,['origin','email']) && typeof row.origin === 'string' && typeof row.email === 'string')
    const {origin,email} = row
    const url = new URL(origin)
    check(url.origin === origin && (url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname))))
    check(email === email.trim().toLowerCase() && /^[^\s@]+@[^\s@]+$/.test(email) &&
      !/[\p{Cc}\p{Cf}]/u.test(email))
    return {origin,email}
  } catch {
    throw new CliError(t('machineFile'))
  } finally {
    data?.fill(0)
    if (fd !== undefined) {
      try { closeSync(fd) } catch { throw new CliError(t('machineFile')) }
    }
  }
}

const grantStates = {
  active:'machineActive', revoked:'machineRevoked', expired:'machineExpired', invalid:'machineInvalid',
  exhausted:'machineExhausted', running:'machineRunning', unknown:'machineUncertain',
}
export function machineState(state,t) {
  check(Object.hasOwn(grantStates,state))
  return t(grantStates[state])
}
const runStates = {
  claimed:'machineClaimed', started:'machineStarted', stopped:'machineNotStarted',
  succeeded:'machineSucceeded', failed:'machineFailure', unknown:'machineUncertain',
}
const grantKeys = [
  'id','memberId','resourceId','version','vaultId','environment','action',
  'createdAt','expiresAt','limit','used','state',
]

function grants(result) {
  check(exact(result,['orgId','grants']) && uuid(result.orgId) &&
    Array.isArray(result.grants) && result.grants.length <= 200)
  const seen = new Set()
  for (const row of result.grants) {
    check(exact(row,grantKeys) && uuid(row.id) && !seen.has(row.id))
    seen.add(row.id)
    check(uuid(row.resourceId) && uuid(row.memberId) && uuid(row.version) &&
      action(row.action) && scope(row.vaultId) && scope(row.environment))
    check(typeof row.state === 'string' && Object.hasOwn(grantStates,row.state))
    check(time(row.createdAt) && time(row.expiresAt) && row.expiresAt > row.createdAt)
    check(count(row.limit,100) && Number.isSafeInteger(row.used) && row.used >= 0 && row.used <= row.limit)
  }
  return result.grants.map(row => ({...row,orgId:result.orgId}))
}

function runs(result,id) {
  check(exact(result,['orgId','id','runs']) && uuid(result.orgId) && result.id === id &&
    Array.isArray(result.runs) && result.runs.length <= 100)
  const seen = new Set()
  for (const row of result.runs) {
    check(exact(row,['id','claimedAt','startedAt','finishedAt','state']) && uuid(row.id) && !seen.has(row.id))
    seen.add(row.id)
    check(typeof row.state === 'string' && Object.hasOwn(runStates,row.state) && time(row.claimedAt))
    if (row.startedAt !== null) check(time(row.startedAt) && row.startedAt >= row.claimedAt)
    if (row.finishedAt !== null) check(time(row.finishedAt) && row.finishedAt >= (row.startedAt ?? row.claimedAt))
  }
  return result.runs
}

function summary(row,t) {
  return [
    t('machineId',row.id), machineState(row.state,t),
    t('taskScope',row.orgId,row.vaultId,row.environment,row.resourceId,row.version,row.memberId,row.action),
    t('machineCount',row.used,row.limit), t('taskWindow',utc(row.createdAt),utc(row.expiresAt)),
  ].join(' · ')
}

function runSummary(row,t) {
  const values = [t('machineRunId',row.id), t(runStates[row.state]), t('machineClaimedAt',utc(row.claimedAt))]
  if (row.startedAt !== null) values.push(t('machineStartedAt',utc(row.startedAt)))
  if (row.finishedAt !== null) values.push(t('machineFinishedAt',utc(row.finishedAt)))
  return values.join(' · ')
}

export async function machineCommand(args,vault,{home,principal,ask,t,lang,runner}) {
  if (!validMachineArgs(args)) throw new CliError(t('invalid'))
  const [verb,id] = args
  const denied = () => { throw new CliError(t('machineDenied')) }
  const load = async () => {
    try { return runner ?? await import('./machine-runner.mjs') }
    catch { throw new CliError(t('machineFile')) }
  }
  const dispatch = async operation => {
    try { return await operation() }
    catch (e) {
      for (const key of ['machineDenied','machineUnknown','machineFailed','machineStopped','machineFile','cancel'])
        if (e instanceof CliError && e.message === t(key)) throw new CliError(t(key))
      throw new CliError(t('machineUnknown'))
    }
  }

  if (verb === 'run') {
    if (vault !== null) denied()
    const {runMachine} = await load()
    if (typeof runMachine !== 'function') denied()
    await dispatch(async () => check(await runMachine(home,principal,id,{t,lang}) === undefined))
    console.log(t('machineCompleted',id))
    return
  }
  if (!vault || vault.offline || vault.origin !== principal.origin) denied()
  if (verb === 'history') {
    let history
    try { history = runs(await vault.request(root+'/'+id+'/runs','GET'),id) }
    catch { throw new CliError(t('machineListError')) }
    if (!history.length) console.log(t('machineEmptyRuns'))
    for (const row of history) console.log(runSummary(row,t))
    return
  }
  let previous = null
  if (verb !== 'issue') {
    let rows
    try { rows = grants(await vault.request(root,'GET')) }
    catch { throw new CliError(t('machineListError')) }
    if (verb === 'list') {
      if (!rows.length) console.log(t('machineEmpty'))
      for (const row of rows) console.log(summary(row,t))
      return
    }
    previous = rows.find(row => row.id === id)
    if (!previous || previous.state === 'revoked') denied()
  }
  if (verb === 'revoke') {
    console.error(summary(previous,t))
    let answer
    try { answer = await ask(t('machineConfirmRevoke'),true) }
    catch { throw new CliError(t('cancel')) }
    if (answer !== 'revoke') throw new CliError(t('cancel'))
    try {
      const response = await vault.request(root+'/'+id+'/revoke','POST',undefined,{'if-match':previous.version})
      check(exact(response,['ok']) && response.ok === true)
    } catch { throw new CliError(t('machineWriteUnknown')) }
    console.log(t('machineRevokeDone',id))
    return
  }
  if (previous?.state === 'running') denied()
  const {issueMachine} = await load()
  if (typeof issueMachine !== 'function') denied()
  const index = previous ? 2 : 4
  const options = {
    resourceId:previous?.resourceId ?? args[1],
    memberId:previous?.memberId ?? args[2],
    action:previous?.action ?? args[3],
    minutes:Number(args[index]),limit:Number(args[index+1]),program:args.slice(index+3),previous,
  }
  const issued = await dispatch(async () => {
    const result = await issueMachine(home,principal,vault,options,{ask,t,lang})
    check(uuid(result) && result !== previous?.id)
    return result
  })
  console.log(t(previous ? 'machineRotated' : 'machineIssued',issued))
}
