import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { parseMemberLink, memberResources, memberRead, memberTasks, requestMemberTask } from '../ui/team-client.js'
import { teamCommand, validTeamArgs, teamHelp } from '../cli/team.mjs'
import { CliError } from '../cli/language.mjs'

const token = 'c'.repeat(64)
const credential = invite => parseMemberLink(new URL(invite.link).hash)
const http = code => error => error.httpStatus === code
async function setup(t) {
  const { db, env, server } = fixture()
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  const owner = new Vault(origin), email = 'owner@example.org', pass = randomUUID()
  t.after(async () => { await owner.lock(); server.close(); db.close() })
  await owner.setup(email,pass,env.SETUP)
  await owner.unlock(email,pass)
  const team = await owner.team()
  const direct = credential(await team.invite({label:'Direct reader'}))
  const grouped = credential(await team.invite({label:'Group reader'}))
  const runner = credential(await team.invite({label:'Runner'}))
  const fields = [['KEY','synthetic-leaked-value']]
  const a = await team.put({vaultId:'app',environment:'production',fields,memberIds:[direct.memberId]})
  const b = await team.put({vaultId:'app',environment:'staging',fields,memberIds:[]})
  await team.overview()
  await team.putGroup({label:'Both',memberIds:[grouped.memberId],resourceIds:[a.id,b.id]})
  await team.overview()
  await team.putGroup({label:'Only leaked',memberIds:[grouped.memberId],resourceIds:[a.id]})
  const state = await team.overview()
  const find = id => state.resources.find(r => r.id === id)
  const leaked = find(a.id), other = find(b.id)
  const task = async (r) => {
    const id = randomUUID()
    await owner.request('/v1/team/tasks','POST',{id,memberId:runner.memberId,resourceId:r.id,version:r.version,
      action:'check-status',expiresAt:Date.now()+600000})
    return id
  }
  const machine = async (r, tokenHash) => {
    const id = randomUUID()
    await owner.request('/v1/team/machines','POST',{id,memberId:runner.memberId,resourceId:r.id,version:r.version,
      action:'nightly',expiresAt:Date.now()+600000,limit:5,tokenHash,envelope:'A'.repeat(60),previousId:null})
    return id
  }
  const row = (table,id) => db.prepare('SELECT * FROM ' + table + ' WHERE id=?').get(id)
  return {db,owner,team,origin,direct,grouped,runner,fields,leaked,other,state,task,machine,row}
}
const digest = async text => Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))).toString('base64url')

test('one stop removes readers, groups, tasks and machine grants without touching sibling resources', async t => {
  const f = await setup(t)
  const {team,origin,leaked,other,direct,grouped,runner,db,owner} = f
  assert.deepEqual(await memberRead(origin,direct,leaked),f.fields)
  const waiting = await f.task(leaked), kept = await f.task(other)
  const claimed = await f.task(leaked), attemptId = randomUUID()
  const [mine] = (await memberTasks(origin,runner)).filter(x => x.id === claimed)
  await requestMemberTask(origin,runner,mine)
  const post = (id,op,body) => owner.request('/v1/team/tasks/'+id+'/'+op,'POST',body,{'if-match':leaked.version})
  await post(claimed,'claim',{attemptId,protocol:'start-v1'})
  const grant = await f.machine(leaked,await digest(token)), spare = await f.machine(other,await digest('d'.repeat(64)))
  const call = (op,runId) => fetch(origin+'/v1/machine/'+grant+'/'+op,{method:'POST',
    headers:{authorization:'Machine '+token,'if-match':leaked.version,'content-type':'application/json'},
    body:JSON.stringify({runId})})
  const first = randomUUID(), second = randomUUID()
  assert.equal((await call('claim',first)).status,200)
  assert.equal((await call('start',first)).status,200)

  const saved = await team.stop(leaked)
  assert.deepEqual(saved.memberIds,[])
  assert.equal(saved.directIds,undefined)
  // The runner had claimed the task, but had not been allowed to start it.
  await assert.rejects(post(claimed,'start',{attemptId}),http(409))
  assert.equal((await call('claim',second)).status,409)
  assert.equal(f.row('team_tasks',waiting).state,'canceled')
  assert.equal(f.row('team_tasks',kept).state,'ready')
  assert.ok(f.row('team_machines',grant).revoked_at)
  assert.equal(f.row('team_machines',grant).envelope,null)
  assert.equal(f.row('team_machines',spare).revoked_at,null)
  for (const member of [direct,grouped]) await assert.rejects(memberRead(origin,member,leaked))
  assert.deepEqual(await memberResources(origin,direct),[])
  // The sibling keeps its version, so its readers and grants are undisturbed.
  assert.deepEqual((await memberResources(origin,grouped)).map(r => [r.id,r.version]),[[other.id,other.version]])
  assert.deepEqual(await memberRead(origin,grouped,other),f.fields)

  const after = await team.overview()
  const stopped = after.resources.find(r => r.id === leaked.id)
  assert.deepEqual(stopped,{...stopped,memberIds:[],version:saved.version})
  assert.equal(stopped.directIds,undefined)
  assert.deepEqual(after.groups.map(g => [g.label,g.resourceIds]).sort(),[['Both',[other.id]],['Only leaked',[]]])
  assert.deepEqual(await team.read(stopped),f.fields)
  const change = after.changes.at(-1)
  assert.deepEqual([change.kind,change.resourceId,new Set(change.removed)],
    ['update',leaked.id,new Set([direct.memberId,grouped.memberId])])
  // Normal administration still works with the re-signed groups.
  await team.put({...stopped,fields:[['KEY','rotated']],memberIds:[direct.memberId],previous:stopped})
  const now = await team.overview()
  await team.removeGroup(now.groups.find(g => g.label === 'Both'))
  assert.deepEqual(await memberResources(origin,grouped),[])
  assert.equal(db.prepare('SELECT count(*) n FROM team_group_guard').get().n,0)
})

test('exposure lists releases for every version, keeps unfinished runs visible and survives deletion', async t => {
  const f = await setup(t)
  const {team,origin,owner,leaked,direct,grouped,runner} = f
  await memberRead(origin,direct,leaked)
  await memberRead(origin,direct,leaked)
  const grant = await f.machine(leaked,await digest(token)), runId = randomUUID()
  for (const op of ['claim','start']) await fetch(origin+'/v1/machine/'+grant+'/'+op,{method:'POST',
    headers:{authorization:'Machine '+token,'if-match':leaked.version,'content-type':'application/json'},
    body:JSON.stringify({runId})})
  const stopped = await team.stop(leaked)
  const report = await team.exposure(leaked.id)
  const by = id => report.rows.find(r => r.memberId === id)
  assert.equal(report.complete,true)
  assert.equal(report.rows.length,3)
  assert.equal(by(direct.memberId).deliveries,2)
  assert.deepEqual([by(grouped.memberId).deliveries,by(grouped.memberId).grants],[0,1])
  assert.deepEqual([by(runner.memberId).machineStarts,by(runner.memberId).unfinished,by(runner.memberId).grants],[1,1,0])
  await team.remove(stopped)
  assert.deepEqual(await team.exposure(leaked.id),report)
  await assert.rejects(team.exposure(randomUUID()),http(404))
  const raw = JSON.stringify(await owner.request('/v1/team/resources/'+leaked.id+'/exposure'))
  assert.ok(!raw.includes('synthetic') && !raw.includes('reader'))
  await assert.rejects(fetch(origin+'/v1/team/resources/'+leaked.id+'/exposure').then(r => {
    if (!r.ok) throw r.status
  }),x => x === 401)
})

test('stale, partial, forged or unauthenticated stops change nothing', async t => {
  const f = await setup(t)
  const {team,owner,leaked,db,state} = f
  const tables = ['team_resources','team_groups','team_resource_direct','team_changes','team_tasks']
  await f.task(leaked)
  const dump = () => JSON.stringify(tables.map(x => db.prepare('SELECT * FROM ' + x).all()))
  const before = dump()
  const wrapped = db.prepare('SELECT owner_wrapped w FROM team_resources WHERE id=?').get(leaked.id).w
  const resource = () => ({id:leaked.id,version:randomUUID(),vaultId:leaked.vaultId,environment:leaked.environment,
    ownerWrapped:wrapped,envelopes:[]})
  const groups = () => state.groups.map(g => ({id:g.id,previousVersion:g.version,version:randomUUID(),wrapped}))
    .map(g => ({...g,wrapped:db.prepare('SELECT wrapped w FROM team_groups WHERE id=?').get(g.id).w}))
  const stop = (body,version = leaked.version) => owner.request('/v1/team/resources/'+leaked.id+'/stop','POST',body,
    version ? {'if-match':version} : {})
  await assert.rejects(stop({resource:resource(),groups:groups()},null),http(428))
  await assert.rejects(stop({resource:resource(),groups:groups()},randomUUID()),http(409))
  await assert.rejects(stop({resource:resource(),groups:groups().slice(1)}),http(409))
  await assert.rejects(stop({resource:resource(),groups:[...groups(),{...groups()[0],id:randomUUID()}]}),http(409))
  await assert.rejects(stop({resource:resource(),groups:groups().map(g => ({...g,previousVersion:randomUUID()}))}),http(409))
  await assert.rejects(stop({resource:{...resource(),version:leaked.version},groups:groups()}),http(409))
  await assert.rejects(stop({resource:{...resource(),environment:'other'},groups:groups()}),http(409))
  await assert.rejects(stop({resource:{...resource(),id:randomUUID()},groups:groups()}),http(422))
  await assert.rejects(stop({resource:{...resource(),envelopes:[{memberId:f.direct.memberId,ciphertext:'A'.repeat(60)}]},
    groups:groups()}),http(422))
  await assert.rejects(stop({resource:resource()}),http(400))
  assert.equal(dump(),before)
  // A sabotaged step must roll back the whole stop, not leave it half applied.
  db.exec("CREATE TRIGGER skip_direct BEFORE DELETE ON team_resource_direct BEGIN SELECT RAISE(IGNORE); END")
  await assert.rejects(team.stop(leaked),http(409))
  assert.equal(dump(),before)
  db.exec('DROP TRIGGER skip_direct')
  await assert.rejects(team.stop({...leaked,version:randomUUID()}))
  assert.equal(dump(),before)
  // Two racing stops: one wins.
  const race = await Promise.allSettled([team.stop(leaked),team.stop(leaked)])
  assert.equal(race.filter(r => r.status === 'fulfilled').length,1)
})

test('CLI requires the exact word, reports a completed stop even when history is unavailable', async t => {
  const f = await setup(t)
  const {team,leaked,origin,direct} = f
  await memberRead(origin,direct,leaked)
  const logs = []
  for (const kind of ['log','error']) t.mock.method(console,kind,(...args) => logs.push(args.join(' ')))
  const run = (args,answer,api = team,lang = 'en') => teamCommand(args,{origin,team:async () => api},{lang,
    ask:async (prompt,hidden) => { assert.equal(hidden,true); return answer }})
  assert.ok(validTeamArgs(['emergency',leaked.id]) && validTeamArgs(['exposure',leaked.id]))
  assert.ok(!validTeamArgs(['emergency']) && !validTeamArgs(['emergency',leaked.id,'--yes']) && !validTeamArgs(['exposure','app']))
  assert.ok(teamHelp('en').includes('team emergency'))
  for (const [lang,text] of [['en','May already hold'],['zh','可能已经拿到过'],['ja','取得済みの可能性']]) {
    logs.length = 0
    await run(['exposure',leaked.id],null,team,lang)
    assert.ok(logs.some(row => row.includes(text)))
    assert.ok(logs.some(row => row.includes('1 / 0 / 0 / 0')))
  }
  await assert.rejects(run(['emergency',leaked.id],'yes'),CliError)
  assert.equal((await team.overview()).resources.find(r => r.id === leaked.id).version,leaked.version)
  logs.length = 0
  await run(['emergency',leaked.id],'emergency',{...team,exposure:async () => { throw Error('synthetic-leaked-value') }})
  assert.ok(logs.some(row => row.startsWith('Done ' + leaked.id)))
  assert.ok(logs.some(row => row.includes('Stopped here only')))
  assert.ok(logs.some(row => row.includes('Exposure history unavailable')))
  assert.ok(logs.at(-1).startsWith('Next:'))
  assert.ok(!logs.join('\n').includes('synthetic-leaked-value'))
  assert.deepEqual((await team.overview()).resources.find(r => r.id === leaked.id).memberIds,[])
})
