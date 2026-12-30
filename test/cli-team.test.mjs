import test from 'node:test'
import assert from 'node:assert/strict'
import tty from 'node:tty'
import { teamCommand, validTeamArgs, teamHelp } from '../cli/team.mjs'
import { CliError } from '../cli/language.mjs'
import { teamClient, parseMemberLink } from '../ui/team-client.js'
import { random } from '../ui/crypto.js'

const id = () => crypto.randomUUID()
const orgId = id(), employee = id(), guest = id(), retired = id(), removed = id()
const record = id(), version = id(), original = id(), invited = id()
const origin = 'https://cli.team.test'
const token = 'a'.repeat(64), key = 'B'.repeat(42) + 'A'
const link = origin + '/team#v1.' + [orgId,invited,token,key].join('.')
const secret = 'test-hidden-content'
const stored = [['TOKEN',secret],['OTHER','synthetic-original']]
const resource = {id:record, version, vaultId:'demo', environment:'staging', memberIds:[employee]}
const events = [
  {memberId:employee, resourceId:record, at:1700000000000, version:original},
  {memberId:employee, resourceId:removed, at:1700000000010, version:id()},
  {memberId:guest, resourceId:removed, at:1700000000020, version:id()},
]
const members = [
  {id:employee, label:'Alex', kind:'employee', sponsorId:null, active:true, expiresAt:null},
  {id:guest, label:'Guest', kind:'guest', sponsorId:employee, active:true, expiresAt:Date.now()+86400000},
  {id:retired, label:'Past', kind:'employee', sponsorId:null, active:false, expiresAt:null},
]

function setup(t) {
  const snapshot = structuredClone({orgId,members,resources:[resource],events})
  const writes = [], logs = [], prompts = []
  const log = (...args) => logs.push(args.join(' '))
  t.mock.method(console,'log',log)
  t.mock.method(console,'error',log)
  const api = {
    overview: async () => snapshot,
    invite: async input => { writes.push(input); return {id:invited, link} },
    revoke: async memberId => writes.push(memberId),
    read: async () => stored,
    put: async input => { writes.push(input); return {id:input.previous?.id || record} },
    remove: async previous => writes.push(previous),
  }
  const vault = {origin,team:async () => api}
  async function run(args, answers = [], lang = 'en') {
    await teamCommand(args,vault,{
      lang,
      ask: async (prompt, hidden) => {
        prompts.push({prompt, hidden})
        if (!answers.length) throw Error('unexpected prompt')
        return answers.shift()
      },
    })
  }
  t.after(() => {
    const output = logs.concat(prompts.map(row => row.prompt)).join('\n')
    for (const text of [secret,token,key,'synthetic-original','#v1.','TOKEN','untrusted']) {
      assert.ok(!output.includes(text),'secret or untrusted output')
    }
    assert.ok(prompts.every(row => row.hidden === true))
  })
  return {snapshot,api,writes,logs,prompts,run,vault}
}

test('strict grammar rejects values, names, links, pasted options and partial IDs', async t => {
  const {run,api} = setup(t)
  let reads=0
  api.overview=async () => { reads++ }
  for (const args of [
    [], ['help'], ['list',secret], ['create',key], ['grant',record,link],
    ['grant',record], ['grant',record,employee,guest], ['revoke',employee.slice(0,8)],
    ['review','Alex'], ['set',record,secret], ['invite','employee','Alex'],
    ['invite','guest'], ['invite','guest',employee,'1'], ['remove',record,'--yes'],
  ]) {
    assert.equal(validTeamArgs(args),false)
    await assert.rejects(run(args),CliError)
  }
  assert.equal(reads,0)
})

test('localized overview separates configured grants from effective access, no body reads', async t => {
  const {run,api,snapshot,logs} = setup(t)
  snapshot.resources[0].memberIds = [employee,guest,retired]
  snapshot.members[0].label = link
  snapshot.members[1].label = 'untrusted\x1b[31m'
  snapshot.members[0].expiresAt = Date.now()-1
  snapshot.resources[0].fields = stored
  api.read = async () => { throw Error(secret) }
  for (const [lang,title,read] of [['en','Members','Can read'],['zh','成员','当前可读'],['ja','メンバー','閲覧可能']]) {
    assert.ok(teamHelp(lang).includes('team review'))
    await run(['list'],[],lang)
    assert.ok(logs.includes(title))
    assert.equal(logs.at(-1),read + ' —')
  }
  assert.ok(logs.some(row => row.includes(guest) && row.includes(retired)))
  assert.ok(logs.every(row => !row.includes('\x1b')))
})

test('review keeps historical and deleted deliveries separate from current grants and sponsor relationships', async t => {
  const {run,logs,writes,snapshot} = setup(t)
  await run(['review',employee])
  assert.ok(logs.some(row => row.includes(guest)))
  assert.ok(logs.some(row => row.includes(original)))
  assert.ok(logs.some(row => row.includes(removed) && row.includes('removed')))
  assert.ok(!logs.some(row => row.includes(events[2].version)))
  assert.ok(logs.some(row => row.includes('Can read')))
  assert.ok(logs.some(row => row.includes('does not prove')))
  snapshot.members[0].active=false
  snapshot.resources[0].memberIds=[guest]
  logs.length=0
  await run(['review',guest])
  assert.ok(!logs.some(row => row.includes('Can read')))
  assert.ok(logs.includes('No recorded delivery'))
  assert.equal(writes.length,0)
})

test('invitation requires all three terminal descriptors, sponsor eligibility and two distinct approvals', async t => {
  const {run,writes} = setup(t)
  let blocked=0
  t.mock.method(tty,'isatty',fd => fd !== blocked)
  const terminal=[]
  t.mock.method(process.stderr,'write',line => { terminal.push(line); return true })
  for (blocked=0; blocked<3; blocked++)
    await assert.rejects(run(['invite','employee']),/terminal/)
  for (const sponsor of [retired,guest]) await assert.rejects(run(['invite','guest',sponsor]),/unique/)
  await assert.rejects(run(['invite','guest',employee],['Temp','0']),/Invalid/)
  await assert.rejects(run(['invite','employee'],['Alex','no']),/Canceled/)
  await assert.rejects(run(['invite','employee'],['Alex','invite','no']),/Canceled/)
  assert.equal(writes.length,0)
  assert.equal(terminal.length,0)
  await run(['invite','employee'],['Alex','invite','reveal'])
  assert.deepEqual(writes[0],{label:'Alex',kind:'employee',sponsorId:null,expiresAt:null})
  assert.equal(terminal.length,1)
  assert.ok(terminal[0]===link+'\n')
  const before=Date.now()
  await run(['invite','guest',employee],['Temp','3','invite','reveal'],'zh')
  assert.equal(writes[1].sponsorId,employee)
  assert.equal(writes[1].kind,'guest')
  assert.ok(writes[1].expiresAt >= before+3*86400000 && writes[1].expiresAt <= Date.now()+3*86400000)
  assert.equal(terminal.length,2)
})

test('link origin and member binding required, no raw service failures or late redirects', async t => {
  const {run,api}=setup(t)
  let connected=true
  t.mock.method(tty,'isatty',() => connected)
  const terminal=t.mock.method(process.stderr,'write',() => true)
  for (const value of [
    link.replace(origin,'https://another.test'),link.replace(orgId,id()),
    link.replace(invited,id()),link+'\n',null,
  ]) {
    api.invite=async()=>({id:invited,link:value})
    await assert.rejects(run(['invite','employee'],['Alex','invite','reveal']),/not confirmed/)
  }
  api.invite=async()=>{connected=false; return {id:invited,link}}
  await assert.rejects(run(['invite','employee'],['Alex','invite','reveal']),/not confirmed/)
  assert.equal(terminal.mock.callCount(),0)
})

test('hidden value prompts preserve whitespace, peers and revision; no accidental final unset', async t => {
  const {run,writes,api,snapshot} = setup(t)
  await run(['create'],['demo','staging','TOKEN',secret,secret,'create'])
  assert.deepEqual(writes[0].fields,[['TOKEN',secret]])
  assert.deepEqual(writes[0].memberIds,[])
  assert.equal(writes[0].previous,null)
  const next='  '+secret+'  '
  await run(['set',record],['TOKEN',next,next,'set'])
  assert.equal(writes[1].previous,snapshot.resources[0])
  assert.deepEqual(writes[1].fields,[['TOKEN',next],stored[1]])
  assert.deepEqual(writes[1].memberIds,[employee])
  await run(['set',record],['NEW',secret,secret,'set'])
  assert.deepEqual(writes[2].fields,[...stored,['NEW',secret]])
  await run(['unset',record],['OTHER','unset'])
  assert.deepEqual(writes[3].fields,[stored[0]])
  await assert.rejects(run(['set',record],['TOKEN',secret,'different']),/match/)
  await assert.rejects(run(['set',record],['TOKEN',secret,secret,'cancel']),/Canceled/)
  api.read=async()=>[stored[0],stored[0]]
  await assert.rejects(run(['set',record],['TOKEN']),/unique/)
  api.read=async()=>[stored[0]]
  await assert.rejects(run(['unset',record],['TOKEN']),/last/)
  assert.equal(writes.length,4)
  assert.equal(stored[0][1],secret)
})

test('grants preserve fields and previous version, revocation and deletion require exact consent', async t => {
  const {run,snapshot,writes,logs} = setup(t)
  await assert.rejects(run(['grant',record,retired]),/Invalid/)
  await assert.rejects(run(['grant',record,employee]),/Invalid/)
  await assert.rejects(run(['deny',record,guest]),/unique/)
  await assert.rejects(run(['grant',record,guest],['cancel']),/Canceled/)
  await run(['grant',record,guest],['grant'])
  assert.deepEqual(writes[0].memberIds,[employee,guest])
  assert.deepEqual(writes[0].fields,stored)
  assert.equal(writes[0].previous,snapshot.resources[0])
  snapshot.resources[0].memberIds = [employee,guest,retired]
  await assert.rejects(run(['set',record]),/team deny/)
  await run(['deny',record,guest],['deny'])
  assert.deepEqual(writes[1].memberIds,[employee])
  assert.ok(logs.some(row=>row.includes('invalid assignments') && row.includes(retired)))
  await assert.rejects(run(['revoke',employee],['remove']),/Canceled/)
  await run(['revoke',employee],['revoke'])
  assert.equal(writes[2],employee)
  await assert.rejects(run(['remove',record],['revoke']),/Canceled/)
  await run(['remove',record],['remove'])
  assert.equal(writes[3],snapshot.resources[0])
})

test('failed or ambiguous API replies do not print private server messages or retry writes', async t => {
  const {run,api,snapshot}=setup(t)
  let calls=0
  api.put=async()=>{calls++;throw new CliError(secret)}
  await assert.rejects(run(['grant',record,guest],['grant']),e=>e instanceof CliError && !e.message.includes(secret))
  assert.equal(calls,1)
  snapshot.members.push(snapshot.members[0])
  await assert.rejects(run(['revoke',employee],['revoke']),/not confirmed/)
})

test('real team-client wraps invitation and variables for an in-memory mock transport', async t => {
  const {run,vault}=setup(t)
  t.mock.method(tty,'isatty',()=>true)
  const terminal=[]
  t.mock.method(process.stderr,'write',line=>{terminal.push(line);return true})
  const ownerKey=random(64)
  const state={orgId,members:[],resources:[],events:[]}
  let payload
  vault.request=async (path,method,body)=>{
    if (path==='/v1/team' && method==='GET') return state
    if (path==='/v1/team/members' && method==='POST') {
      state.members.push({...body,active:true})
      return {ok:true}
    }
    if (path==='/v1/team/resources' && method==='POST') {
      payload=body
      state.resources.push({...body,memberIds:[]})
      return {ok:true}
    }
    if (path==='/v1/team/resources/'+payload.id && method==='GET')
      return {...payload, memberIds:payload.envelopes.map(row => row.memberId)}
    if (path==='/v1/team/resources/'+payload.id && method==='PUT') {
      payload=body
      return {ok:true}
    }
    throw Error()
  }
  vault.team=async()=>teamClient(vault,()=>ownerKey)
  try {
    await run(['invite','employee'],['Alex','invite','reveal'])
    assert.equal(terminal.length,1)
    assert.ok(parseMemberLink(new URL(terminal[0].trim()).hash))
    await run(['create'],['demo','staging','TOKEN',secret,secret,'create'])
    await run(['grant',payload.id,state.members[0].id],['grant'])
    assert.equal(payload.envelopes.length,1)
    assert.ok(!JSON.stringify([payload,state.members]).includes(secret))
  } finally { ownerKey.fill(0) }
})
