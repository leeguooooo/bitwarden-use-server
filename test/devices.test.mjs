import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fixture } from './local.mjs'
import { digest, register } from '../worker/auth.js'
import { devicesRoute } from '../worker/devices.js'
import worker from '../worker/index.js'

const status = (code) => (error) => error === code
async function rejectedGrant(response) {
  assert.equal(response.status, 400)
  assert.equal((await response.json()).error, 'invalid_grant')
}
const schema = readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8')
async function setup(t) {
  const { env, db } = fixture()
  t.after(() => db.close())
  const email = 'synthetic@example.invalid'
  const password = Buffer.alloc(32, 7).toString('base64')
  const envelope = '2.' + Buffer.alloc(16).toString('base64') + '|' +
    Buffer.alloc(80).toString('base64') + '|' + password
  await register((sql, ...params) => env.DB.prepare(sql).bind(...params), env.PEPPER, {
    email, kdf: 0, kdfIterations: 600000, masterPasswordHash: password,
    key: envelope, keys: { encryptedPrivateKey: envelope, publicKey: 'opaque' },
  }, env.SETUP, env.SETUP)
  const owner = db.prepare('SELECT id,stamp FROM owner').get()
  const request = (path, token, method = 'GET', body) => {
    const headers = new Headers({ 'cf-connecting-ip': '192.0.2.42', 'user-agent': 'synthetic-agent' })
    if (token) headers.set('authorization', 'Bearer ' + token)
    return worker.fetch(new Request('https://demo.invalid' + path, { method, headers, body }), env)
  }
  const grant = (fields) =>
    request('/identity/connect/token', null, 'POST', new URLSearchParams(fields))
  async function login() {
    const response = await grant({ grant_type: 'password', username: email, password })
    assert.equal(response.status, 200)
    return response.json()
  }
  const refresh = (auth) => grant({ grant_type: 'refresh_token', refresh_token: auth.refresh_token })
  async function actor(auth) {
    const access = await digest(auth.access_token)
    const sql = {
      authorized: (text, ...args) => env.DB.prepare(text +
        " AND EXISTS (SELECT 1 FROM owner o JOIN sessions s ON s.access=? WHERE o.id=? AND o.stamp=? AND s.expires>unixepoch('now'))")
        .bind(...args, access, owner.id, owner.stamp),
      read: (text, ...args) => sql.authorized('SELECT * FROM (' + text + ') WHERE 1', ...args),
    }
    return {
      sql,
      invoke: (m, id, user = owner) => devicesRoute(sql, user, access, m, id),
      list: async () => (await devicesRoute(sql, owner, access, 'GET')).data,
    }
  }
  return { login, refresh, actor, request, db, owner }
}

test('only independent public IDs and session times are returned; callers identify themselves', async (t) => {
  const { login, actor, db } = await setup(t)
  const a = await login(), b = await login()
  const caller = await actor(a)
  const rows = await caller.list()
  const other = await (await actor(b)).list()
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.map((r) => r.current), [true, false])
  assert.equal(rows[0].id, other[1].id)
  assert.equal(rows[1].id, other[0].id)
  assert.notEqual(rows[0].id, rows[1].id)
  const text = JSON.stringify(rows)
  for (const r of rows) {
    assert.deepEqual(Object.keys(r).sort(),
      ['accessExpiresAt', 'current', 'id', 'refreshExpiresAt', 'refreshedAt', 'signedInAt'])
    assert.match(r.id, /^[a-f0-9]{32}$/)
    assert.equal(new Date(r.signedInAt).toISOString(), r.signedInAt)
    assert.equal(r.refreshedAt, null)
    assert.equal(Date.parse(r.refreshExpiresAt) - Date.parse(r.accessExpiresAt), 604800000)
  }
  const privateRows = db.prepare('SELECT s.access,s.refresh,c.channel FROM sessions s JOIN session_channels c ON s.access=c.access').all()
  for (const value of ['192.0.2.42', 'synthetic-agent', 'synthetic@example.invalid', a.access_token, b.access_token,
    a.refresh_token, b.refresh_token, ...privateRows.flatMap((r) => Object.values(r))]) {
    assert.ok(!text.includes(value))
  }
  await assert.rejects(caller.invoke('DELETE', rows[0].id), status(409))
  await assert.rejects(caller.invoke('DELETE', rows[1].id, { id: 'other' }), status(401))
  await assert.rejects(caller.invoke('GET', null, { id: 'other' }), status(401))
  await assert.rejects(caller.invoke('DELETE', 'invalid'), status(404))
  await assert.rejects(caller.invoke('POST'), status(405))
  assert.deepEqual(await caller.list(), rows)
})

test('target refresh keeps its public ID; deleting that ID invalidates old and rotated access and refresh', async (t) => {
  const { login, refresh, actor, request, db } = await setup(t)
  const a = await login(), b = await login()
  const caller = await actor(a)
  const [, target] = await caller.list()
  const rotated = await (await refresh(b)).json()
  const [current] = await (await actor(rotated)).list()
  assert.equal(current.id, target.id)
  assert.equal(current.signedInAt, target.signedInAt)
  assert.equal(new Date(current.refreshedAt).toISOString(), current.refreshedAt)
  assert.deepEqual(await caller.invoke('DELETE', target.id), { revoked: true })
  await assert.rejects(caller.invoke('DELETE', target.id), status(404))
  for (const credentials of [b, rotated]) {
    assert.equal((await request('/v1/security', credentials.access_token)).status, 401)
    await rejectedGrant(await refresh(credentials))
  }
  assert.equal((await request('/v1/security', a.access_token)).status, 200)
  for (const table of ['sessions', 'session_channels', 'session_devices']) {
    assert.equal(db.prepare('SELECT COUNT(*) n FROM ' + table).get().n, 1)
  }
})

test('refreshable sessions are listed after access expiry; stale callers cannot delete another session', async (t) => {
  const { login, refresh, actor, db } = await setup(t)
  const a = await login(), b = await login(), c = await login()
  const caller = await actor(a), stale = await actor(b)
  db.prepare("UPDATE sessions SET expires=unixepoch('now')-60 WHERE access=?").run(await digest(b.access_token))
  db.prepare("UPDATE sessions SET expires=unixepoch('now')-604800 WHERE access=?").run(await digest(c.access_token))
  const rows = await caller.list()
  assert.equal(rows.length, 2)
  assert.ok(Date.parse(rows[1].accessExpiresAt) < Date.now())
  await assert.rejects(stale.invoke('DELETE', rows[0].id), status(401))
  await assert.rejects(stale.list(), status(401))
  assert.deepEqual(await caller.invoke('DELETE', rows[1].id), { revoked: true })
  await rejectedGrant(await refresh(b))
  await rejectedGrant(await refresh(c))
})

test('old database backfill never fabricates sign-in times, migration is stable and security reset removes mappings', async (t) => {
  const { login, actor, db } = await setup(t)
  const a = await login()
  const caller = await actor(a)
  db.exec('DROP TRIGGER device_registered; DROP TRIGGER device_refreshed; DROP TABLE session_devices')
  db.exec(schema)
  const rows = await caller.list()
  assert.equal(rows[0].signedInAt, null)
  assert.equal(rows[0].refreshedAt, null)
  db.exec(schema)
  assert.deepEqual(await caller.list(), rows)
  db.exec("UPDATE owner SET stamp='changed'")
  assert.equal(db.prepare('SELECT COUNT(*) n FROM session_devices').get().n, 0)
  await assert.rejects(caller.list(), status(401))
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('worker enforces the route contract, rejects anonymous access, and blocks revocation of self', async (t) => {
  const { login, request } = await setup(t)
  const a = await login(), b = await login()
  const path = '/v1/devices'
  assert.equal((await request(path)).status, 401)
  assert.equal((await request(path + '?member=other', a.access_token)).status, 400)
  const response = await request(path, a.access_token)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const { data: [me, other] } = await response.json()
  assert.equal((await request(path + '/' + me.id, a.access_token, 'DELETE')).status, 409)
  const target = path + '/' + other.id
  assert.equal((await request(target, a.access_token, 'DELETE', '{}')).status, 400)
  assert.equal((await request(target, a.access_token, 'POST')).status, 405)
  assert.equal((await request(path, other.id)).status, 401)
  assert.equal((await request(target, a.access_token, 'DELETE', '')).status, 200)
  assert.equal((await request(target, a.access_token, 'DELETE')).status, 404)
  assert.equal((await request(path, b.access_token)).status, 401)
  assert.deepEqual((await (await request(path, a.access_token)).json()).data, [me])
})

test('refresh immediately before delete follows target but denies a rotated caller', async (t) => {
  const { login, request, refresh, actor } = await setup(t)
  const a = await login(), b = await login()
  const caller = await actor(a)
  const [, target] = await caller.list()
  const original = caller.sql.authorized
  let rotatedCaller
  caller.sql.authorized = (sql, ...args) => {
    const stmt = original(sql, ...args)
    if (!sql.startsWith('DELETE')) return stmt
    return { async run() {
      rotatedCaller = await (await refresh(a)).json()
      return stmt.run()
    } }
  }
  await assert.rejects(caller.invoke('DELETE', target.id), status(401))
  assert.equal((await request('/v1/security', b.access_token)).status, 200)
  const retry = await actor(rotatedCaller)
  const authorized = retry.sql.authorized
  let rotatedTarget
  retry.sql.authorized = (sql, ...args) => {
    const stmt = authorized(sql, ...args)
    if (!sql.startsWith('DELETE')) return stmt
    return { async run() {
      rotatedTarget = await (await refresh(b)).json()
      return stmt.run()
    } }
  }
  assert.deepEqual(await retry.invoke('DELETE', target.id), { revoked: true })
  assert.equal((await request('/v1/security', rotatedTarget.access_token)).status, 401)
  await rejectedGrant(await refresh(rotatedTarget))
})

test('owner event history records successful sign-ins, rotations and removal without private data',async t=>{
  const {login,refresh,actor,request,db}=await setup(t)
  const a=await login(), b=await login()
  const caller=await actor(a)
  const [self,other]=await caller.list()
  const path='/v1/session-events'
  assert.equal((await request(path)).status,401)
  for (const q of ['?after=-1','?before=1','?through=0','?after=1&after=2','?until=4&from=4','?from=NaN','?foo=1'])
    assert.equal((await request(path+q,a.access_token)).status,400,q)
  assert.equal((await request(path,a.access_token,'POST','{}')).status,405)
  const newAuth=await (await refresh(b)).json()
  assert.equal((await refresh(b)).status,400)
  await caller.invoke('DELETE',other.id)
  assert.equal((await request(path,newAuth.access_token)).status,401)
  const res=await request(path,a.access_token)
  assert.equal(res.status,200)
  assert.equal(res.headers.get('cache-control'),'no-store')
  const result=await res.json()
  assert.deepEqual(result.data.map(e=>[e.kind,e.sessionId,e.current]),[
    ['removed',other.id,false],['renewed',other.id,false],['signed_in',other.id,false],['signed_in',self.id,true],
  ])
  assert.equal(result.before,null)
  assert.equal(result.droppedThrough,0)
  assert.equal(result.through,result.data[0].seq)
  for(const event of result.data) {
    assert.deepEqual(Object.keys(event).sort(),['at','current','kind','seq','sessionId'])
    assert.ok(Number.isSafeInteger(event.at) && event.at>0)
  }
  const text=JSON.stringify(result)
  for(const forbidden of [a.access_token,b.refresh_token,newAuth.access_token,'192.0.2.42','synthetic-agent','synthetic@example.invalid',
    ...Object.values(db.prepare('SELECT access,refresh FROM sessions').get())]) assert.ok(!text.includes(forbidden))
  const later=await (await request(path+'?after='+result.data[1].seq,a.access_token)).json()
  assert.deepEqual(later.data,result.data.slice(0,1))
  const earlier=await (await request(path+'?until='+result.data.at(-1).at,a.access_token)).json()
  assert.deepEqual(earlier.data,[])
})

test('bounded event history reports retention gaps and prevents a moving page boundary',async t=>{
  const {login,owner,request,db}=await setup(t)
  const a=await login()
  const path='/v1/session-events'
  const read=(suffix='')=>request(path+suffix,a.access_token)
  const add=db.prepare("INSERT INTO session_events(owner_id,kind) VALUES(?,'reset')")
  for(let i=0;i<60;i++) add.run(owner.id)
  const first=await (await read()).json()
  assert.equal(first.data.length,40)
  assert.equal(first.before,first.data.at(-1).seq)
  add.run(owner.id)
  const cursor='?before='+first.before+'&through='+first.through
  const page=await (await read(cursor)).json()
  assert.equal(page.data.length,21)
  assert.ok(page.data.every(row=>row.seq<first.before))
  assert.equal(page.before,null)
  for(let i=0;i<460;i++) add.run(owner.id)
  assert.equal(db.prepare('SELECT count(*) n FROM session_events').get().n,501)
  assert.equal((await read(cursor)).status,409)
  const limited=await (await read()).json()
  assert.equal(limited.droppedThrough,limited.through-500)
  assert.equal((await read('?after='+(limited.through+1))).status,409)
})

test('anonymous password denials aggregate by service without changing public answers or successful history',async t=>{
  const {login,request,db,refresh}=await setup(t)
  const a=await login()
  const url='/v1/login-denials'
  const read=async()=> (await request(url,a.access_token)).json()
  assert.deepEqual((await read()).data,[])
  assert.equal((await request(url)).status,401)
  assert.equal((await request(url+'?anything=1',a.access_token)).status,400)
  assert.equal((await request(url,a.access_token,'POST')).status,405)
  await rejectedGrant(await refresh({refresh_token:'expired-test-token'}))
  const attempt=(username,password)=>request('/identity/connect/token',null,'POST',
    new URLSearchParams({grant_type:'password',username,password}))
  await rejectedGrant(await attempt('synthetic@example.invalid','malformed'))
  assert.deepEqual((await read()).data,[])
  const proof=Buffer.alloc(32,77).toString('base64')
  const first=await attempt('synthetic@example.invalid',proof)
  const unknown=await attempt('unrelated@example.invalid',proof)
  assert.equal(first.status,400)
  assert.equal(unknown.status,400)
  assert.equal(await first.text(),await unknown.text())
  const result=await read()
  assert.equal(result.data.reduce((n,r)=>n+r.credentials,0),2)
  assert.equal(result.data.reduce((n,r)=>n+r.secondFactor,0),0)
  const summary=JSON.stringify(result)
  for (const privateValue of ['example.invalid','192.0.2.42','synthetic-agent',proof,a.access_token])
    assert.ok(!summary.includes(privateValue))
  assert.equal(db.prepare('SELECT count(*) n FROM session_events').get().n,1)
  db.exec('DROP TABLE login_denials')
  await rejectedGrant(await attempt('synthetic@example.invalid',proof))
  assert.equal((await request(url,a.access_token)).status,500)
})

test('denial retention uses service time, caps both categories and is scoped to the current owner',async t=>{
  const {login,request,db,owner}=await setup(t)
  const a=await login()
  const url='/v1/login-denials'
  const read=async()=> (await request(url,a.access_token)).json()
  const bucket=(await read()).currentBucket/1000
  const add=db.prepare('INSERT INTO login_denials VALUES(?,?,?,?)')
  add.run(owner.id,bucket-672*900,1,0)
  add.run(owner.id,bucket-671*900,2,0)
  add.run(owner.id,bucket,63,64)
  assert.equal(db.prepare('SELECT count(*) n FROM login_denials').get().n,2)
  const failed=()=>request('/identity/connect/token',null,'POST',new URLSearchParams({
    grant_type:'password',username:'synthetic@example.invalid',password:Buffer.alloc(32,77).toString('base64')}))
  await rejectedGrant(await failed())
  await rejectedGrant(await failed())
  const result=await read()
  assert.equal(result.currentBucket%900000,0)
  if (result.currentBucket===bucket*1000) {
    assert.deepEqual(result.data.map(row=>row.credentials),[64,2])
    assert.equal(result.data[0].secondFactor,64)
  } else assert.equal(result.data[0].at,result.currentBucket)
  db.exec('DELETE FROM owner')
  assert.equal(db.prepare('SELECT count(*) n FROM login_denials').get().n,0)
})
