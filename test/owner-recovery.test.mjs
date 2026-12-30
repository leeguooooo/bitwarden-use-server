// P13 acceptance. Disposable, loopback-only SQLite vaults; no filesystem secrets.
import test from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import assert from 'node:assert/strict'
import worker from '../worker/index.js'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { totp } from '../ui/totp.js'
import { sealShare } from '../ui/share.js'
import { memberRead, parseMemberLink } from '../ui/team-client.js'
import { checkRecovery, recoveryStatus, enrollRecovery, revokeRecovery, restoreRecovery } from '../cli/recovery-protocol.mjs'

const user = 'owner@example.invalid'
const unavailable = (e) => e.httpStatus === 404
const readKit = (bytes) => JSON.parse(new TextDecoder().decode(bytes))

async function setup(t, { preview = true, mfa = true } = {}) {
  const { server, env, db } = fixture()
  if (preview) env.KEYTOMO_RECOVERY_PREVIEW = '1'
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = 'http://127.0.0.1:' + server.address().port
  const clients = []
  const device = () => {
    const v = new Vault(url)
    clients.push(v)
    return v
  }
  t.after(async () => {
    for (const client of clients) await client.lock()
    server.close()
    db.close()
  })

  const requests = []
  const send = globalThis.fetch
  const faults = { lose: '', disconnects: 0 }
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const req = new Request(input, init)
    const endpoint = new URL(req.url)
    if (endpoint.origin !== url) throw Error('Non-fixture request refused')
    const path = endpoint.pathname
    if (path.startsWith('/v1/recovery/')) {
      requests.push({
        path,
        wire: [req.url, JSON.stringify([...req.headers]), await req.clone().text()].join('\n'),
      })
    }
    if (path === '/v1/recovery/complete' && faults.beforeComplete) await faults.beforeComplete()
    if (path === '/v1/recovery/complete' && faults.streamComplete) {
      const bytes = new Uint8Array(await req.arrayBuffer())
      const body = new ReadableStream({
        async pull(controller) {
          controller.enqueue(bytes.slice(0,1))
          await faults.streamComplete()
          controller.enqueue(bytes.slice(1))
          controller.close()
        },
      }, {highWaterMark:0})
      return worker.fetch(new Request(req.url, {method:'POST',headers:req.headers,body,duplex:'half'}),env)
    }
    const result = await send(req)
    if (faults.lose === path && result.ok) {
      faults.disconnects++
      await result.arrayBuffer()
      throw new TypeError('Synthetic lost response after commit')
    }
    return result
  })

  let time = Date.now()
  t.mock.method(Date, 'now', () => time)
  const pass = crypto.randomUUID()
  const owner = device()
  await owner.setup(user, pass, env.SETUP)
  await owner.unlock(user, pass)
  const seed = await owner.beginTotp()
  const current = async () => (await totp(seed.uri)).code
  async function nextCode() {
    const previous = await current()
    do {
      time += 30_000
    } while ((await current()) === previous)
    return current()
  }
  const fresh = async () => {
    const code = await nextCode()
    return async () => code
  }
  if (mfa) {
    await owner.enableTotp(pass, seed, await current())
    await owner.unlock(user, pass, await nextCode())
  }

  const account = () => db.prepare('SELECT * FROM owner').get()
  const count = (table) => db.prepare('SELECT COUNT(*) AS n FROM ' + table).get().n
  const copies = []
  const save = (bytes) => {
    assert.ok(bytes instanceof Uint8Array)
    copies.push(Uint8Array.from(bytes))
    return Uint8Array.from(bytes)
  }
  const enroll = async () => {
    const n = copies.length
    await enrollRecovery(owner, user, pass, save, await fresh())
    assert.equal(copies.length, n + 1)
    return copies[n]
  }
  const restore = async (kit, next, v = device()) =>
    restoreRecovery(v, user, next, kit.slice(), await fresh())
  const attempts = (path) => requests.filter((r) => r.path === '/v1/recovery/' + path).length
  return {
    env,
    db,
    device,
    url,
    owner,
    pass,
    seed,
    current,
    nextCode,
    fresh,
    account,
    count,
    advance: (ms) => {
      time += ms
    },
    save,
    copies,
    enroll,
    restore,
    attempts,
    requests,
    faults,
  }
}

async function populate({ owner, url }) {
  const folder = await owner.storage().createFolder('Synthetic folders')
  const record = await owner.save({
    type: 1,
    name: 'Test login',
    folderId: folder.id,
    login: { username: 'demo', password: 'fixture-only', uris: [{ uri: 'https://example.invalid' }] },
  })
  await owner.storage().upload(record, new File(['test attachment'], 'fixture.txt'))
  const [full] = await owner.list()
  const ticket = await owner.request('/api/ciphers/' + record.id + '/attachment/' + full.attachments[0].id)
  const note = await owner.save({ type: 2, name: 'Archive', notes: 'fixture', secureNote: { type: 0 } })
  await owner.shelve(note, 'archive')
  const { ciphertext } = await sealShare(url, [['example', 'fixture']])
  const share = await owner.request('/v1/shares', 'POST', { ciphertext, ttlSeconds: 600, maxViews: 2 })
  const team = await owner.team()
  const member = await team.invite({ label: 'Sponsor' })
  const guest = await team.invite({
    label: 'Guest',
    kind: 'guest',
    sponsorId: member.id,
    expiresAt: Date.now() + 600_000,
  })
  const links = [member, guest].map((m) => parseMemberLink(new URL(m.link).hash))
  const fields = [['demo', 'synthetic']]
  const resource = await team.put({
    vaultId: 'example',
    environment: 'test',
    fields,
    memberIds: links.map((l) => l.memberId),
  })
  for (const link of links) assert.ok(isDeepStrictEqual(await memberRead(url, link, resource), fields), 'member data mismatch')
  return { record, folder, note, ticket, share, resource, fields, links }
}

test('P13 is disabled by default and requires active owner, MFA and a verified saved file', async (t) => {
  const f = await setup(t, { preview: false, mfa: false })
  const { owner, pass, env, account, save, count } = f
  await assert.rejects(owner.request('/v1/recovery/status'), unavailable)
  for (const op of ['enroll', 'revoke', 'challenge', 'authorize', 'complete'])
    await assert.rejects(owner.request('/v1/recovery/' + op, 'POST', {}), unavailable)
  env.KEYTOMO_RECOVERY_PREVIEW = '1'
  const before = account()
  assert.equal((await recoveryStatus(owner)).twoFactorEnabled, false)
  await assert.rejects(enrollRecovery(owner, user, pass, save, f.current))
  await assert.rejects(recoveryStatus(f.device()))
  assert.equal(count('owner_recovery'), 0)
  assert.ok(before.stamp === account().stamp)
})

test('P13 keeps the Bitwarden account, encrypted records, attachments, shelf and team owner data', async (t) => {
  const f = await setup(t)
  const { owner, pass, url, device, account, count, db, requests } = f
  const peer = device()
  await peer.unlock(user, pass, await f.nextCode())
  const kit = await f.enroll()
  const beforeAlerts=(await peer.security()).recoveryAlerts
  assert.deepEqual(beforeAlerts.map(x=>x.kind),['enabled'])
  assert.equal(beforeAlerts[0].delivery,'unconfigured')
  const material = readKit(kit)
  assert.equal(material.format, 'keytomo-recovery-v1')
  assert.equal(material.origin, url)
  assert.equal(material.ownerId, account().id)
  assert.equal(material.email, user)
  assert.deepEqual(Object.keys(material).sort(), [
    'email',
    'format',
    'generation',
    'origin',
    'ownerId',
    'publicKey',
    'signingKey',
    'wrappingKey',
  ])
  const status = await recoveryStatus(owner)
  assert.equal(status.enabled, true)
  assert.equal(status.generation, material.generation)
  assert.equal(status.ownerId, material.ownerId)
  assert.equal(status.twoFactorEnabled, true)
  assert.equal(count('sessions'), 2)
  const { record, folder, note, ticket, share, resource, fields, links } = await populate(f)
  assert.equal((await peer.list()).length, 1)
  const before = account()
  const encrypted = db.prepare('SELECT body FROM entries').get().body
  const stored = JSON.stringify(db.prepare('SELECT * FROM owner_recovery').all())
  const next = crypto.randomUUID()
  const clean = device()
  const signals = []
  f.env.EVENTS = {
    idFromName: id => id,
    get: id => ({fetch: async (url,init) => {
      signals.push([id,url,init])
      throw Error('Synthetic notification outage')
    }}),
  }
  await f.restore(kit, next, clean)
  assert.deepEqual(signals,[[before.id,'https://events.local/change',{method:'POST'}]])
  delete f.env.EVENTS
  assert.equal(f.attempts('complete'), 1)
  assert.equal(count('owner_recovery'), 0)
  for (const table of [
    'sessions',
    'session_channels',
    'session_devices',
    'recovery_sessions',
    'shares',
    'file_tickets',
    'team_active_members',
  ])
    assert.equal(count(table), 0, table)
  const after = account()
  for (const k of ['id', 'key_id', 'private_key', 'public_key', 'email']) assert.ok(before[k] === after[k], k)
  for (const k of ['verifier', 'wrapped', 'stamp']) assert.ok(before[k] !== after[k], k)
  assert.ok(encrypted === db.prepare('SELECT body FROM entries').get().body)
  await assert.rejects(clean.list())
  await assert.rejects(owner.list())
  await assert.rejects(peer.list())
  for (const link of links) await assert.rejects(memberRead(url, link, resource))
  assert.equal((await fetch(ticket.url)).status, 404)
  assert.equal((await fetch(url + '/v1/shares/' + share.id + '/claim', { method: 'POST' })).status, 404)
  await assert.rejects(clean.unlock(user, pass))
  await assert.rejects(clean.unlock(user, next), (e) => e.code === 'MFA_REQUIRED')
  await clean.unlock(user, next, await f.nextCode())
  assert.equal((await recoveryStatus(clean)).enabled, false)
  const afterAlerts=(await clean.security()).recoveryAlerts
  assert.deepEqual(afterAlerts.map(x=>x.kind),['recovered','authorized','enabled'])
  for (const row of afterAlerts) assert.deepEqual(Object.keys(row).sort(),['at','delivery','id','kind'])
  assert.equal((await clean.security()).twoFactorEnabled, true)
  assert.equal((await clean.request('/api/accounts/profile')).id, before.id)
  assert.equal((await clean.request('/api/sync')).ciphers[0].id, record.id)
  const [restored] = await clean.list()
  assert.ok(restored.login.password === 'fixture-only', 'restored login mismatch')
  assert.equal(restored.folderId, folder.id)
  assert.equal((await clean.storage().folders())[0].name, 'Synthetic folders')
  const [file] = restored.attachments
  assert.equal(file.fileName, 'fixture.txt')
  assert.equal(new TextDecoder().decode(await clean.storage().download(restored, file)), 'test attachment')
  assert.equal((await clean.shelf('archive'))[0].id, note.id)
  const team = await clean.team()
  assert.ok(isDeepStrictEqual(await team.read(resource), fields), 'owner data mismatch')
  assert.equal((await team.overview()).changes.filter((e) => e.kind === 'revoke').length, 2)
  await assert.rejects(f.restore(kit, crypto.randomUUID()))
  assert.equal(f.attempts('complete'), 1)
  for (const value of [
    material.signingKey,
    material.wrappingKey,
    Buffer.from(kit).toString('base64'),
    pass,
    next,
  ]) {
    assert.ok(typeof value === 'string' && value.length > 15)
    assert.ok(!stored.includes(value))
    assert.ok(!requests.some((r) => r.wire.includes(value)))
  }
})

test('P13 wrong input or failed read-back leaves the active generation and credentials intact', async (t) => {
  const f = await setup(t)
  const { owner, pass, device, save, account, attempts, seed } = f
  const kit = await f.enroll()
  const state = await recoveryStatus(owner)
  const before = account()
  const truncated = kit.slice(0, 9)
  await assert.rejects(enrollRecovery(owner, user, pass, () => truncated.slice(), await f.fresh()))
  await assert.rejects(enrollRecovery(owner, user, 'not the master password', save, await f.fresh()))
  await assert.rejects(revokeRecovery(owner, user, pass, async () => seed.recoveryCodes[0]))
  const next = crypto.randomUUID()
  await assert.rejects(restoreRecovery(device(), 'other@example.invalid', next, kit.slice(), await f.fresh()))
  await assert.rejects(f.restore(truncated, next))
  await assert.rejects(f.restore(kit, 'short'))
  await assert.rejects(restoreRecovery(device(), user, next, kit.slice(), async () => seed.recoveryCodes[0]))
  await assert.rejects(restoreRecovery(device(), user, next, kit.slice(), async () => ''))
  const freshCode = await f.nextCode()
  const adjacent = await Promise.all([-30000, 30000].map((ms) => totp(seed.uri, Date.now() + ms)))
  const excluded = new Set([freshCode, ...adjacent.map((value) => value.code)])
  const wrongCode = ['000001', '000002', '000003', '000004'].find((value) => !excluded.has(value))
  await assert.rejects(restoreRecovery(device(), user, next, kit.slice(), async () => wrongCode))
  assert.equal(attempts('complete'), 0)
  assert.equal((await recoveryStatus(owner)).generation, state.generation)
  assert.equal((await owner.security()).recoveryCodesRemaining, 8)
  const after = account()
  for (const k of ['stamp', 'wrapped', 'verifier']) assert.ok(before[k] === after[k], k)
  assert.equal(f.count('sessions'), 1)
})

test('P13 replacement and revocation preserve sessions, retire old files, and permit clean re-enrollment', async (t) => {
  const f = await setup(t)
  const { owner, pass, device } = f
  const first = await f.enroll()
  const peer = device()
  await peer.unlock(user, pass, await f.nextCode())
  await peer.lock()
  assert.equal((await recoveryStatus(owner)).generation, readKit(first).generation)
  const second = await f.enroll()
  assert.notEqual(readKit(second).generation, readKit(first).generation)
  assert.equal(await checkRecovery(owner,user,first),false)
  assert.equal(await checkRecovery(owner,user,second),true)
  const next = crypto.randomUUID()
  await assert.rejects(f.restore(first, next))
  assert.equal((await recoveryStatus(owner)).generation, readKit(second).generation)
  await revokeRecovery(owner, user, pass, await f.fresh())
  const state = await recoveryStatus(owner)
  assert.deepEqual((await owner.security()).recoveryAlerts.map(x=>x.kind),['revoked','replaced','enabled'])
  assert.equal(state.generation, null)
  assert.equal(state.enabled, false)
  assert.equal(f.count('sessions'), 1)
  await assert.rejects(f.restore(second, next))
  const third = await f.enroll()
  assert.notEqual(readKit(third).generation, readKit(second).generation)
  await assert.rejects(f.restore(second, next))
  await f.restore(third, next)
  await peer.unlock(user, next, await f.nextCode())
  assert.equal((await recoveryStatus(peer)).enabled, false)
})

test('P13 password, emergency access reset, MFA change and deletion retire the file', async (t) => {
  const f = await setup(t)
  const { owner, pass, env } = f
  let password = pass
  const currentKit = async () => {
    const n = f.copies.length
    await enrollRecovery(owner, user, password, f.save, await f.fresh())
    return f.copies[n]
  }
  const retired = async (kit) => {
    assert.equal((await recoveryStatus(owner)).enabled, false)
    await assert.rejects(f.restore(kit, crypto.randomUUID()))
  }
  const first = await currentKit()
  const next = crypto.randomUUID()
  await owner.changePassword(password, next, await f.nextCode())
  password = next
  await owner.unlock(user, password, await f.nextCode())
  await retired(first)
  assert.equal((await owner.security()).recoveryAlerts[0].kind,'invalidated')
  const second = await currentKit()
  await owner.resetAccess(password, 'RESET', await f.nextCode())
  await owner.unlock(user, password, await f.nextCode())
  await retired(second)
  assert.equal((await owner.security()).recoveryAlerts[0].kind,'invalidated')
  const third = await currentKit()
  await owner.disableTotp(password, await f.nextCode())
  await owner.unlock(user, password)
  await retired(third)
  assert.equal((await owner.security()).recoveryAlerts[0].kind,'invalidated')
  await owner.enableTotp(password, f.seed, await f.nextCode())
  await owner.unlock(user, password, await f.nextCode())
  const last = await currentKit()
  await owner.deleteAccount(password, 'DELETE', await f.nextCode())
  assert.equal(f.count('owner_recovery'), 0)
  await owner.setup(user, password, env.SETUP)
  await owner.unlock(user, password)
  await owner.enableTotp(password, f.seed, await f.nextCode())
  await owner.unlock(user, password, await f.nextCode())
  assert.notEqual((await recoveryStatus(owner)).ownerId, readKit(last).ownerId)
  await retired(last)
  assert.equal((await owner.list()).length, 0)
})

test('P13 lost success responses never auto-replay or create an implicit authenticated session', async (t) => {
  const f = await setup(t)
  const { owner, device, attempts, faults } = f
  faults.lose = '/v1/recovery/enroll'
  await assert.rejects(f.enroll())
  assert.equal(faults.disconnects, 1)
  assert.equal(attempts('enroll'), 1)
  const kit = f.copies[0]
  assert.equal((await recoveryStatus(owner)).generation, readKit(kit).generation)
  faults.lose = '/v1/recovery/complete'
  const pass = crypto.randomUUID()
  const restored = device()
  await assert.rejects(f.restore(kit, pass, restored))
  assert.equal(faults.disconnects, 2)
  assert.equal(attempts('complete'), 1)
  assert.equal(f.count('sessions'), 0)
  assert.equal(f.count('owner_recovery'), 0)
  faults.lose = ''
  await restored.unlock(user, pass, await f.nextCode())
  assert.equal((await recoveryStatus(restored)).enabled, false)
  await assert.rejects(f.restore(kit, crypto.randomUUID()))
  assert.equal(attempts('complete'), 1)
})

test('P13 database failure rolls back the password, revocations and kit consumption', async (t) => {
  const f = await setup(t)
  const { db, owner, account, count, url } = f
  const kit = await f.enroll()
  const { links, resource, fields } = await populate(f)
  const before = account()
  db.exec("CREATE TRIGGER fail_recovery BEFORE DELETE ON shares BEGIN SELECT RAISE(ABORT,'rollback'); END")
  const next = crypto.randomUUID()
  await assert.rejects(f.restore(kit, next))
  assert.equal(f.attempts('complete'), 1)
  const after = account()
  for (const k of ['stamp', 'wrapped', 'verifier']) assert.ok(before[k] === after[k], k)
  assert.equal((await recoveryStatus(owner)).generation, readKit(kit).generation)
  assert.equal((await owner.list()).length, 1)
  assert.equal(count('shares'), 1)
  assert.equal(count('file_tickets'), 1)
  for (const link of links) assert.ok(isDeepStrictEqual(await memberRead(url, link, resource), fields), 'member data mismatch')
  db.exec('DROP TRIGGER fail_recovery')
  await f.restore(kit, next)
  await assert.rejects(owner.list())
  assert.equal(count('owner_recovery'), 0)
})

test('P13 delayed completion cannot outlive the short authorization or an explicit revocation', async (t) => {
  const f = await setup(t)
  const { owner, pass, account, attempts, faults } = f
  const kit = await f.enroll()
  const before = account()
  faults.beforeComplete = () => f.advance(120_000)
  await assert.rejects(f.restore(kit, crypto.randomUUID()))
  assert.equal(attempts('complete'), 1)
  assert.deepEqual((await owner.security()).recoveryAlerts.map(x=>x.kind),['authorized','enabled'])
  assert.ok(account().stamp === before.stamp)
  assert.equal((await recoveryStatus(owner)).generation, readKit(kit).generation)
  faults.beforeComplete = async () => {
    faults.beforeComplete = null
    await revokeRecovery(owner, user, pass, await f.fresh())
  }
  await assert.rejects(f.restore(kit, crypto.randomUUID()))
  assert.equal(attempts('complete'), 2)
  assert.ok(account().stamp === before.stamp)
  assert.equal((await recoveryStatus(owner)).enabled, false)
})

test('P13 two independently authorized restore attempts can complete only once', async (t) => {
  const f = await setup(t)
  const kit = await f.enroll()
  const first = crypto.randomUUID(),
    second = crypto.randomUUID()
  let committed = false
  f.faults.beforeComplete = async () => {
    f.faults.beforeComplete = null
    await f.restore(kit, second)
    committed = true
  }
  await assert.rejects(f.restore(kit, first))
  assert.ok(committed)
  assert.equal(f.attempts('complete'), 2)
  assert.equal(f.count('owner_recovery'), 0)
  const device = f.device()
  await assert.rejects(device.unlock(user, first), (e) => e.code !== 'MFA_REQUIRED')
  await device.unlock(user, second, await f.nextCode())
  assert.equal((await recoveryStatus(device)).enabled, false)
})

test('local preview is never exposed on a hosted origin or to browser requests',async t=>{
  const {env,url}=await setup(t,{mfa:false})
  for (const op of ['status','enroll','revoke','challenge','authorize','complete']) {
    for (const [host,headers] of [['https://example.invalid',{}],[url,{origin:url}]]) {
      const init=op==='status' ? {headers} : {method:'POST',headers:{...headers,'content-type':'application/json'},body:'{}'}
      const res=await worker.fetch(new Request(host+'/v1/recovery/'+op,init),env)
      assert.equal(res.status,404)
      assert.equal(res.headers.get('cache-control'),'no-store')
    }
  }
})

test('P13 distinguishes registration at another origin from an unused slot',async t=>{
  const f=await setup(t)
  const kit=await f.enroll()
  f.db.exec("UPDATE owner_recovery SET origin='http://127.0.0.1:1'")
  const state=await recoveryStatus(f.owner)
  assert.equal(state.enabled,true)
  assert.equal(state.originMatches,false)
  assert.equal(await checkRecovery(f.owner,user,kit),false)
  const replacement=await f.enroll()
  assert.equal(await checkRecovery(f.owner,user,replacement),true)
})

test('P13 rejects a grant that expires inside the database queue',async t=>{
  const f=await setup(t)
  const kit=await f.enroll()
  const previous=f.account()
  f.faults.beforeComplete=async()=>{
    f.db.function('unixepoch',()=>Math.floor(Date.now()/1000)+120)
  }
  await assert.rejects(f.restore(kit,crypto.randomUUID()))
  assert.equal(f.attempts('complete'),1)
  assert.ok(f.account().verifier===previous.verifier && f.account().stamp===previous.stamp)
  assert.equal(f.count('owner_recovery'),1)
})


test('P13 streamed completion cannot affect a replacement account at the same origin and email',async t=>{
  const f=await setup(t)
  const kit=await f.enroll()
  const original=f.account()
  const replacement=f.device(), password=crypto.randomUUID()
  let created=false
  f.faults.streamComplete=async()=>{
    await f.owner.deleteAccount(f.pass,'DELETE',await f.nextCode())
    await replacement.setup(user,password,f.env.SETUP)
    await replacement.unlock(user,password)
    await replacement.save({type:2,name:'Replacement',secureNote:{type:0}})
    created=true
  }
  await assert.rejects(f.restore(kit,crypto.randomUUID()),e=>e.httpStatus===401)
  assert.ok(created)
  assert.notEqual(f.account().id,original.id)
  assert.equal((await replacement.list())[0].name,'Replacement')
  assert.deepEqual((await replacement.security()).recoveryAlerts,[])
  assert.equal(f.count('owner_recovery'),0)
})
