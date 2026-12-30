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
  const guestStart = logs.findIndex(row => row.startsWith('Sponsored guest') && row.includes(guest))
  const guestReceipt = logs.findIndex(row => row.includes(events[2].version))
  assert.ok(guestStart > logs.findIndex(row => row.includes(original)) && guestReceipt > guestStart)
  assert.equal(logs.filter(row => row.includes('Earlier grants and removals are unknown')).length,2)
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

const memberChange = (seq, kind, memberId) => ({
  seq, kind, memberId, at: 1700000000000 + seq, resourceId:null, version:null, granted:[], removed:[],
})
const resourceChange = (seq, kind, resourceId, granted, removed) => ({
  seq, kind, memberId:null, at: 1700000000000 + seq, resourceId, version:id(), granted, removed,
})

test('changes cursor grammar and one-page output preserve the snapshot and strip extra fields', async t => {
  const {run,logs,api}=setup(t)
  const cursors=[]
  const data=[memberChange(1,'baseline',employee),memberChange(2,'invite',guest),
    resourceChange(3,'create',record,[guest],[]),resourceChange(4,'update',record,[],[guest]),
    resourceChange(5,'delete',record,[],[]),memberChange(6,'revoke',guest)]
  api.overview=async()=>assert.fail('overview unnecessary')
  api.changesPage=async cursor=>{
    cursors.push(cursor)
    return {orgId,through:6,next:null,link,data:data.filter(row=>row.seq>cursor.after).map(row=>({...row,token}))}
  }
  for (const suffix of [['-1'],['1e2'],['00'],['01'],['2','1'],['0','1','2'],['9007199254740992'],[key]])
    await assert.rejects(run(['changes',...suffix]),/Invalid/)
  assert.deepEqual(cursors,[])
  await run(['changes'])
  await run(['changes','3','6'])
  await run(['changes','6'])
  assert.deepEqual(cursors,[{after:0,through:undefined},{after:3,through:6},{after:6,through:undefined}])
  assert.deepEqual(JSON.parse(logs[0]),{orgId,through:6,next:null,data})
  assert.deepEqual(JSON.parse(logs[1]).data,data.slice(3))
  assert.deepEqual(JSON.parse(logs[2]).data,[])
  assert.ok(teamHelp('ja').includes('team changes [AFTER [THROUGH]]'))
})

test('both audit commands use real team-client paging without reading a resource body', async t => {
  const {run,logs,vault}=setup(t)
  const history=Array.from({length:101},(_,i)=>memberChange(i+1,'invite',id()))
  const requests=[]
  vault.request=async (path,method)=>{
    requests.push([method,path])
    if (path==='/v1/team/changes?after=0')
      return {orgId,through:101,next:100,data:history.slice(0,100)}
    if (path==='/v1/team/changes?after=100&through=101')
      return {orgId,through:101,next:null,data:history.slice(100)}
    if (path==='/v1/team/events?after=0')
      return {orgId,through:1,next:null,data:[{seq:1,...events[0],secret}]}
    throw Error()
  }
  vault.team=async()=>teamClient(vault,()=>true)
  await run(['changes'])
  const first=JSON.parse(logs[0])
  assert.equal(first.data.length,100)
  await run(['changes',String(first.next),String(first.through)])
  const last=JSON.parse(logs[1])
  assert.equal(last.next,null)
  assert.deepEqual([...first.data,...last.data],history)
  await run(['events'])
  assert.deepEqual(JSON.parse(logs[2]).data,[{seq:1,...events[0]}])
  assert.equal(requests.length,3)
  assert.ok(requests.every(([method])=>method==='GET'))
})

test('malformed changes cannot leak untrusted values, go backwards or change the snapshot', async t => {
  const {api,run,logs}=setup(t)
  const change=resourceChange(2,'update',record,[guest],[employee])
  for (const patch of [
    {kind:secret},{resourceId:link},{memberId:guest},{version:token},{granted:[key]},
    {granted:[guest,guest]},{removed:[guest]},{seq:1},{seq:4},{at:-1},
  ]) {
    api.changesPage=async()=>({orgId,through:3,next:null,data:[{...change,...patch}]})
    await assert.rejects(run(['changes','1','3']),/not confirmed/)
  }
  api.changesPage=async()=>({orgId,through:4,next:null,data:[change]})
  await assert.rejects(run(['changes','1','3']),/not confirmed/)
  api.changesPage=async()=>({orgId,through:3,next:1,data:[change]})
  await assert.rejects(run(['changes','1','3']),/not confirmed/)
  assert.deepEqual(logs,[])
})

test('review and revoke cover removed assignments, baseline uncertainty and per-guest deliveries', async t => {
  const {run,api,logs,snapshot,writes}=setup(t)
  const former=id(), baseline=id()
  snapshot.changes=[
    memberChange(1,'invite',employee),
    memberChange(2,'baseline',guest),
    resourceChange(3,'create',former,[employee],[]),
    resourceChange(4,'update',former,[],[employee]),
    resourceChange(5,'baseline',baseline,[guest],[]),
    resourceChange(6,'delete',baseline,[],[guest]),
    memberChange(7,'revoke',guest),
  ]
  snapshot.members[1].active=false
  const calls=[]
  api.overview=async options=>{calls.push(options);return snapshot}
  for (const verb of ['review','revoke']) {
    logs.length=0
    await run([verb,employee],verb==='revoke'?['revoke']:[])
    const split=logs.findIndex(line=>line.startsWith('Sponsored guest'))
    assert.ok(split>0)
    const owner=logs.slice(0,split), visitor=logs.slice(split)
    assert.ok(owner.some(line=>line.includes(former)))
    assert.ok(!owner.some(line=>line.includes('unknown') || line.includes(baseline) || line.includes(events[2].version)))
    assert.ok(owner.some(line=>line.startsWith('Access granted') && line.includes(snapshot.changes[2].version)))
    assert.ok(owner.some(line=>line.startsWith('Access removed') && line.includes(snapshot.changes[3].version)))
    assert.equal(owner.filter(line=>line.startsWith('Ciphertext delivered')).length,2)
    assert.ok(owner.includes('No recorded delivery'))
    assert.ok(visitor.some(line=>line.includes('Member observed at migration')))
    assert.ok(visitor.some(line=>line.includes('Earlier grants and removals are unknown')))
    assert.ok(visitor.some(line=>line.includes('Membership revoked')))
    assert.ok(visitor.some(line=>line.includes(baseline)))
    assert.ok(visitor.some(line=>line.includes('Assigned at migration') && line.includes(snapshot.changes[4].version)))
    assert.ok(visitor.some(line=>line.startsWith('Ciphertext delivered') && line.includes(events[2].version)))
    assert.equal(visitor.filter(line=>line.startsWith('Ciphertext delivered')).length,1)
    assert.ok(!visitor.some(line=>line.includes(former) || line.includes('Can read')))
  }
  assert.deepEqual(calls,[{history:true},{history:true}])
  assert.deepEqual(writes,[employee])
})

test('empty permission history remains explicitly unknown in Chinese and Japanese', async t => {
  const {run,logs,snapshot}=setup(t)
  snapshot.changes=[]
  snapshot.events=[]
  await run(['review',guest],[],'zh')
  assert.ok(logs.some(row=>row.includes('未知')))
  assert.ok(logs.includes('未查到交付记录'))
  await run(['review',guest],[],'ja')
  assert.ok(logs.some(row=>row.includes('不明')))
  assert.ok(logs.includes('配信記録なし'))
})

function readerFixture(t) {
  const state = setup(t)
  const {snapshot,api,writes} = state
  const reader = { ...members[0], id:id(), label:'Synthetic reader' }
  const group = {id:id(),version:id(),label:'Team A',memberIds:[guest],resourceIds:[record]}
  snapshot.members.push(reader)
  snapshot.groups = [group]
  snapshot.resources[0].directIds = [employee]
  snapshot.resources[0].memberIds = [employee,guest]
  const calls = []
  api.overview = async options => { calls.push(options); return snapshot }
  api.putGroup = async input => {
    assert.equal(input.previous,input.previous ? group : null)
    writes.push(input)
    return {id:input.previous?.id ?? id(),version:id(),...input}
  }
  api.removeGroup = async previous => {
    assert.equal(previous,group)
    writes.push(previous)
  }
  return {...state,reader,group,calls}
}

test('group grammar allows IDs only; listing shows scoped recipients without decrypting the resource', async t => {
  const {run,logs,api,calls,group,snapshot}=readerFixture(t)
  for (const args of [
    ['group-create','Ops'], ['group-list',secret], ['group-add',group.id,link],
    ['group-delete',group.id,'--yes'], ['group-drop',group.id],
    ['group-attach',group.id,'demo'], ['group-detach',group.id,record,guest],
  ]) await assert.rejects(run(args),/Invalid/)
  assert.equal(calls.length,0)
  api.read=async()=>assert.fail('must not fetch values')
  for (const [lang,label] of [['en','Reader groups'],['zh','读者组'],['ja','閲覧グループ']]) {
    assert.ok(teamHelp(lang).includes('team group-drop'))
    logs.length=0
    await run(['group-list'],[],lang)
    assert.ok(logs[0].includes(label))
    assert.ok(logs.some(row=>row.includes(group.id) && row.includes(group.version)))
    assert.ok(logs.some(row=>row.includes(record) && row.includes('staging')))
    assert.ok(logs.some(row=>row.includes(guest)))
  }
  snapshot.groups[0].label=link
  await assert.rejects(run(['group-list']),/not confirmed/)
  snapshot.groups[0].label=token
  await run(['group-list'])
  await run(['list'])
  assert.ok(logs.some(row=>row.startsWith('Direct recipients') && row.includes(employee) && !row.includes(guest)))
})

test('group mutations confirm the exact verb, use one original snapshot and preserve its contents', async t => {
  const {run,group,reader,snapshot,writes,calls}=readerFixture(t)
  const extra = {...resource,id:id(),version:id(),memberIds:[]}
  snapshot.resources.push(extra)
  const before=structuredClone(snapshot)
  const commands=[
    ['group-create'],['group-add',group.id,reader.id],['group-drop',group.id,guest],
    ['group-attach',group.id,extra.id],['group-detach',group.id,record],['group-delete',group.id],
  ]
  for (const args of commands) {
    const input = args[0]==='group-create'?['Ops']:[]
    await assert.rejects(run(args,[...input,'cancel']),/Canceled/)
    await run(args,[...input,args[0]])
  }
  assert.equal(writes.length,commands.length)
  assert.deepEqual(writes[0],{previous:null,label:'Ops',memberIds:[],resourceIds:[]})
  assert.deepEqual(writes[1].memberIds,[guest,reader.id])
  assert.deepEqual(writes[2].memberIds,[])
  assert.deepEqual(writes[3].resourceIds,[record,extra.id])
  assert.deepEqual(writes[4].resourceIds,[])
  for (const row of writes.slice(1,5)) assert.equal(row.previous,group)
  assert.equal(writes[5],group)
  assert.deepEqual(snapshot,before)
  assert.deepEqual(calls,commands.flatMap(()=>[{history:false},{history:false}]))
})

test('group impact distinguishes membership loss, direct access and overlapping groups', async t => {
  const {run,group,snapshot,logs}=readerFixture(t)
  await run(['group-drop',group.id,guest],['group-drop'])
  assert.ok(logs.some(row=>row.startsWith('Readers losing access') && row.includes(guest)))
  snapshot.resources[0].directIds.push(guest)
  logs.length=0
  await run(['group-detach',group.id,record],['group-detach'])
  assert.ok(logs.some(row=>row.startsWith('Retained via') && row.includes(guest)))
  assert.ok(!logs.some(row=>row.startsWith('Readers losing access') && row.includes(guest)))
  snapshot.resources[0].directIds=[employee]
  snapshot.groups.push({...group,id:id(),version:id(),label:'Other group'})
  logs.length=0
  await run(['group-delete',group.id],['group-delete'])
  assert.ok(logs.some(row=>row.startsWith('Retained via') && row.includes(guest)))
  assert.ok(logs.some(row=>row.includes('resources themselves remain')))
})

test('editing grouped variables never promotes inherited users or falsely claims direct revocation', async t => {
  const {run,reader,snapshot,group,writes,logs}=readerFixture(t)
  const row=snapshot.resources[0]
  await run(['set',record],['TOKEN',secret,secret,'set'])
  await run(['unset',record],['OTHER','unset'])
  await run(['grant',record,reader.id],['grant'])
  await run(['deny',record,employee],['deny'])
  assert.deepEqual(writes.map(w=>w.memberIds),[[employee],[employee],[employee,reader.id],[]])
  assert.ok(writes.every(w=>w.previous===row))
  assert.ok(logs.some(line=>line.startsWith('Remaining recipients') && line.includes(guest)))
  await assert.rejects(run(['grant',record,guest]),/group-list/)
  await assert.rejects(run(['deny',record,guest]),/group-list/)
  row.directIds.push(guest)
  await assert.rejects(run(['deny',record,guest]),/group-list/)
  await assert.rejects(run(['remove',record]),/group-detach/)
  assert.ok(logs.some(line=>line.includes(group.id)))
  delete row.directIds
  await assert.rejects(run(['set',record]),/not confirmed/)
  assert.equal(writes.length,4)
})

test('inactive, inconsistent, duplicate and over-capacity group requests cannot broaden access', async t => {
  const {run,reader,group,snapshot,writes}=readerFixture(t)
  for (const label of ['',link,'x'.repeat(101),'untrusted\nname'])
    await assert.rejects(run(['group-create'],[label]),/Invalid/)
  await assert.rejects(run(['group-add',group.id,retired]),/Invalid/)
  await assert.rejects(run(['group-add',group.id,guest]),/Invalid/)
  await assert.rejects(run(['group-drop',group.id,employee]),/Invalid/)
  await assert.rejects(run(['group-attach',group.id,record]),/Invalid/)
  await assert.rejects(run(['group-detach',group.id,id()]),/unique/)
  group.memberIds.push(retired)
  await run(['group-add',group.id,reader.id],['group-add'])
  assert.deepEqual(writes[0].memberIds,[guest,reader.id])
  group.memberIds=[guest]
  for (let i=0;i<30;i++) {
    const member={...reader,id:id()}
    snapshot.members.push(member)
    snapshot.resources[0].memberIds.push(member.id)
    snapshot.resources[0].directIds.push(member.id)
  }
  await assert.rejects(run(['group-add',group.id,reader.id]),/32 active readers/)
  group.memberIds.push(guest)
  await assert.rejects(run(['group-delete',group.id]),/not confirmed/)
  assert.equal(writes.length,1)
})

test('real team-client accepts the original group object, rewraps inherited access and leaves no direct grant', async t => {
  const {run,vault}=setup(t)
  const ownerKey=random(64)
  const state={orgId,members:[],groups:[],resources:[],events:[]}
  let body
  function applyResource(input,directIds) {
    body=input
    const {id,version,vaultId,environment,envelopes}=input
    const row={id,version,vaultId,environment,memberIds:envelopes.map(e=>e.memberId)}
    if (directIds) row.directIds=directIds
    state.resources=[row]
  }
  vault.team=async()=>teamClient(vault,()=>ownerKey)
  vault.request=async (path,method,input,headers)=>{
    if (path==='/v1/team' && method==='GET') return structuredClone(state)
    if (path==='/v1/team/members' && method==='POST') {
      state.members.push({...input,active:true})
      return {ok:true}
    }
    if (path==='/v1/team/resources' && method==='POST') {
      applyResource(input)
      return {ok:true}
    }
    if (path==='/v1/team/resources/'+body.id) {
      if (method==='GET') return {...state.resources[0],ownerWrapped:body.ownerWrapped}
      if (method==='PUT') {
        assert.equal(headers['if-match'],body.version)
        applyResource(input,input.directIds)
        return {ok:true}
      }
    }
    if (path==='/v1/team/groups' || path==='/v1/team/groups/'+state.groups[0]?.id) {
      if (method!=='POST') assert.equal(headers['if-match'],state.groups[0].version)
      const {updates,...group}=input
      state.groups=method==='DELETE'?[]:[group]
      for (const update of updates) {
        assert.equal(update.previousVersion,body.version)
        applyResource(update.resource,group.resourceIds?.length ? update.directIds : undefined)
      }
      return {ok:true}
    }
    throw Error()
  }
  try {
    await (await vault.team()).invite({label:'Synthetic'})
    const memberId=state.members[0].id
    await run(['create'],['demo','staging','TOKEN',secret,secret,'create'])
    await run(['group-create'],['Readers','group-create'])
    const groupId=state.groups[0].id
    await run(['group-add',groupId,memberId],['group-add'])
    await run(['group-attach',groupId,body.id],['group-attach'])
    assert.deepEqual(state.resources[0].directIds,[])
    assert.deepEqual(state.resources[0].memberIds,[memberId])
    await run(['set',body.id],['TOKEN',secret,secret,'set'])
    assert.deepEqual(state.resources[0].directIds,[])
    assert.deepEqual(state.resources[0].memberIds,[memberId])
    await run(['group-delete',groupId],['group-delete'])
    assert.deepEqual(state.resources[0].memberIds,[])
    assert.equal(state.resources[0].directIds,undefined)
    assert.equal(state.groups.length,0)
    assert.ok(!JSON.stringify([state,body]).includes(secret))
  } finally { ownerKey.fill(0) }
})

test('review separates machine releases from empty link history in all locales',async t=>{
  const {api,run,logs,snapshot}=setup(t)
  snapshot.events=[]
  const machine=id()
  api.machineReview=async()=>[{id:machine,memberId:guest,vaultId:'demo',environment:'test',
    resourceId:record,version,state:'revoked',used:3,released:2,uncertain:1}]
  for (const [lang,status,heading] of [['en','Revoked','Member link deliveries'],
    ['zh','已撤销','成员链接交付记录'],['ja','取り消し済み','メンバーリンクへの配信']]) {
    logs.length=0
    await run(['review',employee],[],lang)
    const index=logs.findIndex(row=>row.includes(machine))
    assert.ok(index>=0 && logs[index].includes(status) && logs[index].includes('3 / 2 / 1'))
    assert.ok(logs.lastIndexOf(heading)>index)
  }
})
