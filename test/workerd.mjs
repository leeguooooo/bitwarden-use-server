// Production bindings with disposable Wrangler local storage. No Cloudflare account.
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { execFileSync, spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { exerciseFiles } from './attachment-restore.mjs'
import { totp } from '../ui/totp.js'
import { probe } from '../scripts/deploy.mjs'
import { serverCommand } from '../cli/server.mjs'
import { Vault } from '../ui/client.js'
import { recoveryStatus, enrollRecovery, restoreRecovery } from '../cli/recovery-protocol.mjs'
const drill = process.argv.includes('--recovery')
import config from '../scripts/cloud-config.json' with { type: 'json' }
const wrangler = process.env.WRANGLER_BIN || 'wrangler'
const root = resolve('.local/cloud')
mkdirSync(root, { recursive: true })
const dir = mkdtempSync(join(root, 'test-'))
const setup = crypto.randomUUID() + crypto.randomUUID()
const file = join(dir, 'wrangler.json')
const args = ['--config', file, '--local', '--persist-to', join(dir, 'data')]
const env = { HOME: dir, PATH: process.env.PATH, WRANGLER_SEND_METRICS: 'false', CI: '1' }
const listen = createServer()
await new Promise((r) => listen.listen(0, '127.0.0.1', r))
const port = listen.address().port
await new Promise((r) => listen.close(r))
const host = 'http://127.0.0.1:' + port
let proc
// Only this disposable Wrangler instance has a synthetic mailbox. Read it
// through local D1, without exposing codes on HTTP or requiring outbound I/O.
const localSql=sql=>JSON.parse(execFileSync(wrangler,
  ['d1','execute','DB',...args,'--yes','--json','--command',sql],
  {env,encoding:'utf8',stdio:['ignore','pipe','pipe']}))[0].results
try {
  writeFileSync(join(dir,'entry.mjs'),`
    import app from '../../../worker/index.js'
    export {VaultEvents} from '../../../worker/index.js'
    export default {...app,async fetch(req,env,ctx) {
      const fixture=Object.create(env)
      fixture.SHARE_FROM='test@example.invalid'
      fixture.SHARE_MAIL={send:async mail=>{
        if(mail.to!=='receiver@example.invalid')throw Error('Unexpected recipient')
        await env.DB.prepare('INSERT INTO fixture_inbox(body) VALUES (?)').bind(mail.text).run()
      }}
      return app.fetch(req,fixture,ctx)
    }}`)

  writeFileSync(
    file,
    JSON.stringify({
      ...config,
      main:'entry.mjs',
      name: 'keytomo-local',
      vars: { KEYTOMO_DEPLOY_ID: 'a'.repeat(32), ...(drill ? {KEYTOMO_RECOVERY_PREVIEW:'1'} : {}) },
      d1_databases: [{ binding: 'DB', database_id: crypto.randomUUID(), database_name: 'test-db' }],
      ratelimits: [{ name: 'AUTH_LIMIT', namespace_id: '4201', simple: { limit: 15, period: 60 } }],
    }),
  )
  writeFileSync(
    join(dir, '.dev.vars'),
    'SETUP=' + setup + '\nPEPPER=' + crypto.randomUUID() + crypto.randomUUID() + '\n',
    { mode: 0o600 },
  )
  execFileSync(wrangler, ['d1', 'execute', 'DB', ...args, '--yes', '--file', resolve('worker/schema.sql')], {
    env,
    stdio: 'inherit',
  })
  // A second migration must preserve the schema and all trigger names.
  execFileSync(wrangler, ['d1', 'execute', 'DB', ...args, '--yes', '--file', resolve('worker/schema.sql')], {
    env,
    stdio: 'inherit',
  })
  localSql('CREATE TABLE fixture_inbox(body TEXT NOT NULL)')
  if (drill) {
    // This failure trigger exists only in this throwaway local D1 fixture.
    const fault=join(dir,'rollback.sql')
    writeFileSync(fault,`CREATE TRIGGER recovery_test_rollback BEFORE DELETE ON shares
      WHEN EXISTS(SELECT 1 FROM owner WHERE email='rollback@example.invalid')
        AND NOT EXISTS(SELECT 1 FROM owner_recovery)
      BEGIN SELECT RAISE(ABORT,'synthetic rollback'); END;`)
    execFileSync(wrangler,['d1','execute','DB',...args,'--yes','--file',fault],{env,stdio:'inherit'})
  }
  proc = spawn(
    wrangler,
    [
      'dev',
      ...args,
      '--ip',
      '127.0.0.1',
      '--port',
      String(port),
      '--inspector-port',
      '0',
      '--show-interactive-dev-session=false',
    ],
    { env, stdio: 'inherit', detached: true },
  )
  for (let i = 0; i < 60 && proc.exitCode == null; i++) {
    try {
      if ((await fetch(host + '/v1/info')).ok) break
    } catch {}
    await delay(500)
  }
  const v = new Vault(host)
  const info = await v.request('/v1/info')
  assert.equal(info.registration, true)
  assert.equal(info.deployment, 'a'.repeat(32))
  assert.equal(await probe(host, info.deployment),true)
  assert.match(await (await fetch(host)).text(), /KeyTomo/)
  const pass = crypto.randomUUID(),
    email = 'test@example.org'
  const firstLoginWindow = Date.now()
  await v.setup(email, pass, setup)
  await v.unlock(email, pass)
  await serverCommand('doctor', host, { lang: 'en' })
  assert.equal(await probe(host, info.deployment),false)
  const activity=await v.sessionEvents()
  assert.equal(activity.data[0].kind,'signed_in')
  assert.equal(activity.data[0].current,true)
  assert.equal(activity.gap,false)
  assert.deepEqual((await v.loginDenials()).data,[])
  console.log('D1 sign-in history and current session correlation OK')
  const atomic = await v.saveDocument({type:2,secureNote:{type:0},name:'Document'},
    new File(['document bytes'],'sample.bin'))
  const [documentRow] = await v.list()
  assert.equal(atomic.revisionDate,documentRow.revisionDate)
  assert.equal(new TextDecoder().decode(await v.storage().download(documentRow,documentRow.attachments[0])),'document bytes')
  await v.remove(documentRow)
  assert.equal((await v.request('/v1/attachment-sets')).protocol,'attachment-set-v1')
  await exerciseFiles(v)
  const bundle=await v.saveWithFiles({type:1,name:'Bundle',login:{username:'test',password:'synthetic'}},
    [new File(['sample-a'],'first.txt'),new File([],'empty.bin')])
  const [copy]=await v.list()
  assert.equal(copy.id,bundle.id)
  assert.equal(copy.revisionDate,bundle.revisionDate)
  assert.equal(copy.attachments.length,2)
  assert.equal(copy.login.password,'synthetic')
  for (const file of copy.attachments) {
    const text=new TextDecoder().decode(await v.storage().download(copy,file))
    assert.equal(text,file.fileName==='first.txt'?'sample-a':'')
  }
  await v.remove(copy)
  console.log('D1 multi-file encrypted item commit and read-back OK')
  await v.save({ type: 1, name: 'Workerd', login: { username: 'sample', password: 'synthetic' } })
  const [item] = await v.list()
  assert.equal(item.login.password, 'synthetic')
  const folder = await v.storage().createFolder('test')
  const updated = await v.save({ ...item, folderId: folder.id })
  const attachment = new File(['synthetic'], 'sample.txt')
  await v.storage().upload(updated, attachment)
  const route = '/api/ciphers/' + item.id
  const raw = await v.request(route)
  const createPath='/v1/draft-items/'+crypto.randomUUID()
  const createBody={type:1,key:raw.key,name:raw.name,login:raw.login}
  assert.deepEqual(await v.request(createPath),{status:'absent'})
  const createAttempts=await Promise.all([v.request(createPath,'PUT',createBody),v.request(createPath,'PUT',createBody)])
  assert.equal(createAttempts[0].id,createAttempts[1].id)
  assert.deepEqual(await v.request(createPath),{status:'active',id:createAttempts[0].id})
  const copies=(await v.list()).filter(row=>row.id!==item.id)
  assert.equal(copies.length,1)
  assert.equal(copies[0].id,createAttempts[0].id)
  assert.equal(copies[0].name,'Workerd')
  const legacyId=copies[0].id
  assert.match(legacyId,/^[a-f0-9-]{36}$/)
  assert.match(copies[0].revisionDate,/[.]000Z$/)
  const stamp='2026-02-01T02:03:04.678Z'
  localSql(`UPDATE entries SET created='${stamp}',updated='${stamp}' WHERE id='${legacyId}'`)
  const legacyRoute='/api/ciphers/'+legacyId
  const legacySave=revision=>v.request(legacyRoute,'PUT',{...createBody,lastKnownRevisionDate:revision})
  await assert.rejects(legacySave('2026-02-01T02:03:04Z'),{httpStatus:409})
  execFileSync(wrangler,['d1','execute','DB',...args,'--yes','--file',resolve('worker/schema.sql')],{env,stdio:'inherit'})
  const migrated=await v.request(legacyRoute)
  assert.equal(migrated.creationDate,stamp)
  assert.equal(migrated.revisionDate,'2026-02-01T02:03:05.000Z')
  assert.ok(migrated.key===raw.key && migrated.name===raw.name && migrated.login.password===raw.login.password)
  await legacySave('2026-02-01T02:03:05Z')
  await assert.rejects(legacySave('2026-02-01T02:03:05Z'),{httpStatus:409})
  const migratedCopy=(await v.list()).find(i=>i.id===legacyId)
  assert.ok(migratedCopy.login.password==='synthetic')
  await v.remove(migratedCopy)
  console.log('D1 fractional draft migration, official edit and stale replay denial OK')
  assert.deepEqual(await v.request(createPath),{status:'inactive'})
  await assert.rejects(v.request(createPath,'PUT',createBody))
  assert.equal((await v.list()).length,1)
  console.log('D1 offline creation deduplicated and deleted item not recreated')
  const [metadata] = raw.attachments
  const edit = { ...raw, attachments2: { [metadata.id]: metadata }, lastKnownRevisionDate: raw.revisionDate, favorite: true }
  await v.request(route, 'PUT', edit)
  await assert.rejects(v.request(route, 'PUT', edit))
  const [entry] = await v.list()
  assert.equal(entry.favorite, true)
  assert.equal(entry.folderId, folder.id)
  assert.equal(new TextDecoder().decode(await v.storage().download(entry, entry.attachments[0])), 'synthetic')
  await v.versionTracking(entry,true)
  const [tracked] = await v.list()
  await v.save({ ...tracked, name:'second', folderId:null })
  const [newer] = await v.list()
  const versions = await v.versions(newer)
  assert.equal(versions.data.length,1)
  assert.equal(newer.folderId,null)
  const snapshot=await v.readVersion(newer,versions.data[0].id)
  assert.equal(snapshot.folderId,folder.id)
  await v.restoreVersion(newer,versions.data[0].id,snapshot.folderId)
  const [reverted] = await v.list()
  assert.equal(reverted.name, 'Workerd')
  assert.equal(reverted.folderId, folder.id)
  assert.equal(new TextDecoder().decode(await v.storage().download(reverted,reverted.attachments[0])), 'synthetic')
  console.log('D1 historical folder and current attachment restored together OK')
  assert.equal((await v.versions(reverted)).data.length,2)
  const { verifyBoundShares }=await import('./share-bound.mjs')
  await verifyBoundShares(v)
  console.log('D1 recipient browser binding, denied downgrade and one-view concurrency OK')
  const { sealShare, openShare } = await import('../ui/share.js')
  const {prepareMailShare,parseMailShare}=await import('../ui/share.js')
  const mail=await prepareMailShare(host,[['Test','synthetic']],'receiver@example.invalid')
  const metadataMail=await v.request('/v1/shares','POST',{...mail.body,ttlSeconds:300,maxViews:1})
  const linkMail=parseMailShare(await mail.fragment(metadataMail))
  const mailAction=(verb,payload)=>fetch(host+'/v1/shares/'+linkMail.id+'/'+verb,{
    method:'POST',headers:{authorization:'ShareMail '+linkMail.request,'content-type':'application/json'},
    body:JSON.stringify(payload)})
  const ticketMail=await (await mailAction('request-code',{email:'receiver@example.invalid',language:'en'})).json()
  let mailbox=[]
  for(let i=0;i<4&&!mailbox.length;i++) {
    await delay(250)
    mailbox=localSql('SELECT body FROM fixture_inbox')
  }
  assert.equal(mailbox.length,1)
  const claimMail=()=>mailAction('claim-code',{challenge:ticketMail.challenge,code:mailbox[0].body.slice(0,8)})
  const pair=await Promise.all([claimMail(),claimMail()])
  assert.deepEqual(pair.map(r=>r.status).sort(),[200,404])
  assert.deepEqual(await openShare(host,linkMail.secret,(await pair.find(r=>r.ok).json()).ciphertext),[['Test','synthetic']])
  console.log('D1 mail verification and one-view delivery with disposable local inbox OK')
  const sealed = await sealShare(host, [['Sample', 'test']])
  const shared = await v.request('/v1/shares', 'POST', {ciphertext:sealed.ciphertext, ttlSeconds:60, maxViews:1})
  const claim = () => fetch(host + '/v1/shares/' + shared.id + '/claim', {method:'POST'})
  const response = await claim()
  assert.equal(response.status,200)
  assert.deepEqual(await openShare(host, sealed.secret, (await response.json()).ciphertext), [['Sample','test']])
  assert.equal((await claim()).status,404)
  const team = await v.team()
  const { memberResources, memberRead, parseMemberLink } = await import('../ui/team-client.js')
  const recipient = await team.invite({label:'sample'})
  const auth = parseMemberLink(new URL(recipient.link).hash)
  const fields = [['EXAMPLE', 'fixture']]
  const sharedItem = await team.put({vaultId:'app', environment:'demo', fields, memberIds:[recipient.id]})
  assert.equal((await memberResources(host,auth)).length,1)
  assert.deepEqual(await memberRead(host,auth,sharedItem),fields)
  assert.equal((await team.overview()).events.length,1)
  const deliveryPage = await team.eventsPage()
  assert.equal(deliveryPage.data.length,1)
  assert.equal(deliveryPage.data[0].resourceId, sharedItem.id)
  assert.equal((await team.eventsPage({after:deliveryPage.through})).data.length,0)
  const firstChanges=await team.changesPage()
  assert.deepEqual(firstChanges.data.map(change=>change.kind),['invite','create'])
  assert.deepEqual(firstChanges.data[1].granted,[recipient.id])
  await team.revoke(recipient.id)
  const recentChanges=await team.changesPage({after:firstChanges.through})
  assert.deepEqual(recentChanges.data.map(change=>change.kind),['revoke'])
  await assert.rejects(memberRead(host,auth,sharedItem))
  console.log('Worker team access, encrypted grant, delivery and revocation OK')
  const resetInvite = await team.invite({label:'Reset test'})
  const testItem = await team.put({vaultId:'app',environment:'staging',fields,memberIds:[]})
  const machineId=crypto.randomUUID()
  const tokenBytes=crypto.getRandomValues(new Uint8Array(32))
  const machineToken=Buffer.from(tokenBytes).toString('hex')
  const machineRoot='/v1/team/machines'
  const tokenHash=Buffer.from(await crypto.subtle.digest('SHA-256',Buffer.from(machineToken))).toString('base64url')
  const envelope=Buffer.from(crypto.getRandomValues(new Uint8Array(48))).toString('base64url')
  await v.request(machineRoot,'POST',{id:machineId,memberId:resetInvite.id,resourceId:testItem.id,
    version:testItem.version,action:'nightly',expiresAt:Date.now()+120000,limit:2,tokenHash,envelope,previousId:null})
  const machineCall=(verb,runId,state)=>fetch(host+'/v1/machine/'+machineId+'/'+verb,{
    method:'POST',headers:{authorization:'Machine '+machineToken,'if-match':testItem.version,
      'content-type':'application/json'},body:JSON.stringify({runId,state})})
  const machineIds=[crypto.randomUUID(),crypto.randomUUID()]
  const claims=await Promise.all(machineIds.map(id=>machineCall('claim',id)))
  assert.deepEqual(claims.map(r=>r.status).sort(),[200,409])
  const winner=claims.findIndex(r=>r.ok)
  assert.deepEqual(await claims[winner].json(),{ok:true})
  const receipt=await (await machineCall('start',machineIds[winner])).json()
  assert.equal(receipt.runId,machineIds[winner])
  assert.ok(receipt.envelope===envelope)
  assert.equal((await machineCall('start',receipt.runId)).status,409)
  assert.equal((await machineCall('finish',receipt.runId,'succeeded')).status,200)
  assert.equal((await v.request(machineRoot+'/'+machineId+'/runs')).runs[0].state,'succeeded')
  const {memberTasks,requestMemberTask}=await import('../ui/team-client.js')
  const resetLink = parseMemberLink(new URL(resetInvite.link).hash)
  const taskId=crypto.randomUUID(), staleId=crypto.randomUUID()
  const requestTask=async id=>{
    await v.request('/v1/team/tasks','POST',{id,memberId:resetInvite.id,resourceId:testItem.id,
      version:testItem.version,action:'verify-test',expiresAt:Date.now()+120000})
    const task=(await memberTasks(host,resetLink)).find(row=>row.id===id)
    await requestMemberTask(host,resetLink,task)
  }
  await requestTask(taskId)
  await assert.rejects(memberRead(host,resetLink,testItem))
  const attemptId=crypto.randomUUID()
  const mutate=(id,action,payload)=>v.request('/v1/team/tasks/'+id+'/'+action,'POST',payload,{'if-match':testItem.version})
  await assert.rejects(mutate(taskId,'claim',{attemptId}),err=>err.httpStatus===428)
  const attempts=await Promise.allSettled([mutate(taskId,'claim',{attemptId,protocol:'start-v1'}),mutate(taskId,'claim',{attemptId,protocol:'start-v1'})])
  assert.equal(attempts.filter(row=>row.status==='fulfilled').length,1)
  await mutate(taskId,'start',{attemptId})
  await assert.rejects(mutate(taskId,'start',{attemptId}))
  await mutate(taskId,'finish',{attemptId,state:'succeeded'})
  assert.equal((await memberTasks(host,resetLink))[0].state,'succeeded')
  await requestTask(staleId)
  const beforeGroup=await team.overview({history:false})
  const [taskReview]=await team.taskReview(resetInvite.id,beforeGroup.members.filter(m=>m.id===resetInvite.id))
  assert.equal(taskReview.dispatched,1)
  assert.equal(taskReview.requested,2)
  assert.deepEqual(taskReview.active.map(row=>row.id),[staleId])
  const assigned = await team.putGroup({label:'Readers',memberIds:[resetInvite.id],resourceIds:[testItem.id,sharedItem.id]})
  assert.equal((await machineCall('claim',crypto.randomUUID())).status,409)
  assert.equal((await v.request(machineRoot)).grants.find(g=>g.id===machineId).state,'invalid')
  console.log('Worker machine grant, single debit, receipt and membership change OK')
  const granted = await team.overview()
  assert.equal(granted.groups[0].id,assigned.id)
  assert.equal(granted.resources.filter(r=>r.memberIds.includes(resetInvite.id)).length,2)
  await assert.rejects(mutate(staleId,'claim',{attemptId:crypto.randomUUID(),protocol:'start-v1'}),err=>err.httpStatus===409)
  assert.equal((await memberTasks(host,resetLink)).find(row=>row.id===staleId).state,'invalid')
  console.log('D1 verified task requests, no read access, a single claim and invalidation on group change')
  assert.equal((await memberResources(host,resetLink)).length,2)
  const suspect=granted.resources.find(r=>r.id===testItem.id)
  // Two stops race on real D1 transactions. The sibling variable stays shared.
  const stops=await Promise.allSettled([team.stop(suspect),team.stop(suspect)])
  assert.equal(stops.filter(row=>row.status==='fulfilled').length,1)
  assert.deepEqual((await memberResources(host,resetLink)).map(r=>r.id),[sharedItem.id])
  assert.equal((await v.request(machineRoot)).grants.find(g=>g.id===machineId).state,'revoked')
  assert.equal((await memberTasks(host,resetLink)).find(row=>row.id===staleId).state,'canceled')
  const exposed=(await team.exposure(testItem.id)).rows.find(row=>row.memberId===resetInvite.id)
  assert.deepEqual([exposed.machineStarts,exposed.taskStarts,exposed.unfinished,exposed.deliveries],[1,1,0,0])
  console.log('D1 emergency stop: one winner, grants and tasks closed, sibling access kept')
  await team.removeGroup((await team.overview()).groups[0])
  assert.equal((await memberResources(host,resetLink)).length,0)
  await v.resetAccess(pass, 'RESET')
  await assert.rejects(memberResources(host,resetLink))
  await v.unlock(email, pass)
  assert.equal((await v.list()).length,1)
  const other = new Vault(host)
  await other.unlock(email, pass)
  const currentSessions = await v.sessions()
  const peer = currentSessions.find(row => !row.current)
  assert.ok(peer)
  await v.revokeSession(peer.id)
  await assert.rejects(other.list())
  await other.unlock(email, pass)
  const enrollment = await v.beginTotp()
  await v.enableTotp(pass, enrollment, (await totp(enrollment.secret)).code)
  await assert.rejects(other.list())
  await assert.rejects(v.unlock(email, pass), (e) => e.code === 'MFA_REQUIRED')
  await v.unlock(email, pass, enrollment.recoveryCodes[0])
  await assert.rejects(other.unlock(email, pass, enrollment.recoveryCodes[0]))
  await v.disableTotp(pass)
  await v.unlock(email, pass)
  const next = crypto.randomUUID()
  await v.changePassword(pass, next)
  await assert.rejects(v.unlock(email, pass))
  await v.unlock(email, next)
  // Reuse the preceding spent recovery code and superseded password. The
  // normal MFA challenge must not count, even over a quarter-hour boundary.
  const denied=await v.loginDenials()
  assert.equal(denied.data.reduce((n,row)=>n+row.credentials,0),1)
  assert.equal(denied.data.reduce((n,row)=>n+row.secondFactor,0),1)
  console.log('D1 counted one rejected password and one rejected second factor without counting the MFA challenge')
  assert.equal((await v.list())[0].login.password, 'synthetic')
  await v.shelve(reverted, 'archive')
  assert.deepEqual((await v.request('/api/sync')).ciphers, [])
  const [stored] = await v.shelf('archive')
  assert.equal(stored.name, 'Workerd')
  await v.restoreShelved(stored, 'archive')
  const [restored] = await v.list()
  assert.equal(new TextDecoder().decode(await v.storage().download(restored, restored.attachments[0])), 'synthetic')
  await v.shelve(restored, 'trash')
  assert.equal((await v.shelf('trash')).length, 1)
  console.log(
    'Workerd migration, folder, encrypted attachment, MFA, revoke, replay denial, password rotation OK',
  )
  assert.equal((await v.list()).length, 0)
  assert.equal((await v.security()).canDeleteAccount, true)
  // The combined fixture now reaches the 15 authentication mutations per minute
  // budget. Exercise deletion in a fresh window without increasing the limit.
  const pause = firstLoginWindow + 61000 - Date.now()
  if (pause > 0) await new Promise(resolve => setTimeout(resolve, pause))
  const deleted = await v.deleteAccount(next, 'DELETE')
  assert.equal(deleted.deleted, true)
  assert.equal((await v.request('/v1/info')).registration, true)
  await assert.rejects(v.unlock(email, next))
  console.log('D1 confirmed account deletion and session invalidation')
  await v.lock()
  console.log('Wrangler local Worker + D1 + static assets CRUD OK')
  if (drill) {
    const email='rollback@example.invalid'
    const before=crypto.randomUUID(), after=crypto.randomUUID()
    const owner=new Vault(host,null), replacement=new Vault(host,null)
    await owner.setup(email,before,setup)
    await owner.unlock(email,before)
    await owner.save({name:'Recovery',type:2,secureNote:{type:0},notes:crypto.randomUUID()})
    const [row]=await owner.list()
    const seed=await owner.beginTotp()
    const otp=async()=> {
      const initial=await totp(seed.uri)
      await delay(Math.max(0,initial.expires-Date.now())+1000)
      return (await totp(seed.uri)).code
    }
    await owner.enableTotp(before,seed,(await totp(seed.uri)).code)
    await owner.unlock(email,before,await otp())
    let saved
    try {
      await enrollRecovery(owner,email,before,async bytes=>{
        saved=bytes.slice()
        return saved.slice()
      },otp)
      assert.ok((await recoveryStatus(owner)).enabled)
      const temporary=await owner.request('/v1/shares','POST',{
        ciphertext:sealed.ciphertext,ttlSeconds:600,maxViews:1,
      })
      await assert.rejects(restoreRecovery(replacement,email,after,saved,otp),e=>e.httpStatus===500)
      assert.equal((await owner.list()).length,1)
      assert.ok((await recoveryStatus(owner)).enabled)
      assert.deepEqual((await owner.security()).recoveryAlerts.map(x=>x.kind),['authorized','enabled'])
      assert.equal((await owner.request('/v1/shares')).data.length,1)
      await owner.request('/v1/shares/'+temporary.id,'DELETE')
      console.log('Local D1 rolled back credential replacement, session invalidation and kit consumption')
      // Simulate duplicate delivery at the transport boundary. Production
      // clients issue only one request and never retry a lost response.
      const send=replacement.request.bind(replacement)
      let tested=false
      replacement.request=async (...args)=>{
        if (args[0]!=='/v1/recovery/complete') return send(...args)
        const replies=await Promise.allSettled([send(...args),send(...args)])
        const ok=replies.filter(r=>r.status==='fulfilled')
        const refused=replies.filter(r=>r.status==='rejected')
        assert.equal(ok.length,1)
        assert.equal(refused.length,1)
        assert.ok([401,409].includes(refused[0].reason.httpStatus))
        tested=true
        return ok[0].value
      }
      await restoreRecovery(replacement,email,after,saved,otp)
      assert.ok(tested)
      console.log('Local D1 accepted exactly one concurrent completion')
      await assert.rejects(owner.list())
      await assert.rejects(replacement.list())
      await replacement.unlock(email,after,await otp())
      const current=await recoveryStatus(replacement)
      assert.ok(current.twoFactorEnabled && !current.enabled)
      assert.deepEqual((await replacement.security()).recoveryAlerts.map(x=>x.kind),
        ['recovered','authorized','authorized','enabled'])
      console.log('D1 recovery alerts match committed operations and the earlier rollback')
      const [copied]=await replacement.list()
      assert.ok(copied.id===row.id && copied.notes===row.notes && copied.key===row.key)
      console.log('Local D1 verified recovery, old session retirement, MFA and unchanged item key')
    } finally {
      saved?.fill(0)
      await owner.lock()
      await replacement.lock()
    }
  }
} finally {
  if (proc?.pid && proc.exitCode == null) {
    process.kill(-proc.pid, 'SIGTERM')
    await new Promise((r) => proc.once('exit', r))
  }
  rmSync(dir, { recursive: true, force: true })
}
