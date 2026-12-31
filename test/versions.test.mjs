import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fixture } from './local.mjs'
import { versionsRoute } from '../worker/versions.js'
import { digest, register } from '../worker/auth.js'
import worker from '../worker/index.js'

const status = (code) => (error) => error === code
const iso = '2026-01-01T00:00:00.000Z'
const opaque = (n) => '2.' + Buffer.alloc(16, n).toString('base64') + '|' +
  Buffer.alloc(80, n).toString('base64') + '|' + Buffer.alloc(32, n).toString('base64')
async function setup(t) {
  const { db, env } = fixture()
  t.after(() => db.close())
  const currentHash = Buffer.alloc(32, 1).toString('base64')
  const token = crypto.randomUUID()
  const access = await digest(token)
  const run = (sql, ...args) => db.prepare(sql).run(...args)
  const first = (sql, ...args) => db.prepare(sql).get(...args)
  const count = (table) => first('SELECT COUNT(*) AS n FROM ' + table).n
  await register((sql, ...args) => env.DB.prepare(sql).bind(...args), env.PEPPER, {
    email: 'demo@example.invalid', kdf: 0, kdfIterations: 600000, masterPasswordHash: currentHash,
    key: opaque(0), keys: { encryptedPrivateKey: opaque(0), publicKey: 'opaque' },
  }, env.SETUP, env.SETUP)
  const user = first('SELECT id, stamp FROM owner')
  run("INSERT INTO sessions VALUES (?, ?, unixepoch('now')+1000)", access, crypto.randomUUID())
  const session = {
    authorized: (sql, ...args) => env.DB.prepare(sql +
      " AND EXISTS (SELECT 1 FROM owner o JOIN sessions s ON s.access=? WHERE o.id=? AND o.stamp=? AND s.expires>unixepoch('now'))")
      .bind(...args, access, user.id, user.stamp),
    read: (sql, ...args) => session.authorized('SELECT * FROM (' + sql + ') WHERE 1', ...args),
  }
  const route = (...args) => versionsRoute(session, user, ...args)
  const request = (path, method = 'GET', version, data) => {
    const headers = new Headers({ authorization: 'Bearer ' + token })
    if (version) headers.set('if-match', version)
    const body = data ? JSON.stringify(data) : undefined
    return worker.fetch(new Request('https://example.invalid' + path, { method, body, headers }), env)
  }
  const add = () => {
    const id = crypto.randomUUID()
    run('INSERT INTO entries VALUES(?,?,?,?)', id, JSON.stringify({ type: 1, name: opaque(1), key: opaque(2) }), iso, iso)
    return id
  }
  const save = async (id, revision, label = 3, prefix = '/v1/items/') => {
    const response = await request(prefix + id, 'PUT', revision, { type: 1, name: opaque(label), key: opaque(2) })
    assert.equal(response.status, 200)
    return response.json()
  }
  return { db, env, run, first, count, session, route, request, add, save, currentHash }
}

test('off by default, opt-in saves only future edits through both native and compatible routes', async (t) => {
  const { route, add, save, db, run, first, count } = await setup(t)
  const id = add(), other = add()
  const item = await save(id, iso, 4)
  db.exec(readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8'))
  assert.deepEqual(await route('GET', id), { enabled: false, revisionDate: item.revisionDate, data: [] })
  assert.equal(count('entry_versions'), 0)
  await assert.rejects(route('POST', id), status(428))
  await assert.rejects(route('POST', id, null, iso), status(409))
  const enabled = await route('POST', id, null, item.revisionDate)
  assert.ok(enabled.enabled && enabled.revisionDate > item.revisionDate)
  await assert.rejects(route('POST', id, null, enabled.revisionDate), status(409))
  run("INSERT INTO files VALUES (?,?,'opaque-name','opaque-key',65,'opaque-file',NULL,NULL)", crypto.randomUUID(), id)
  assert.equal(count('entry_versions'), 0)
  const active = first('SELECT * FROM entries WHERE id=?', id)
  const edited = await save(id, active.updated, 5, '/api/ciphers/')
  await save(id, edited.revisionDate, 6)
  await save(other, iso, 6)
  assert.equal(count('entry_versions'), 2)
  const { data } = await route('GET', id)
  assert.deepEqual(data.map((v) => v.revisionDate), [edited.revisionDate, active.updated])
  for (const v of data) {
    assert.deepEqual(Object.keys(v).sort(), ['id', 'revisionDate', 'savedAt'])
    assert.match(v.id, /^[a-f0-9]{32}$/)
    assert.equal(new Date(v.savedAt).toISOString(), v.savedAt)
  }
  const old = await route('GET', id, data[1].id)
  assert.deepEqual(old, { ...JSON.parse(active.body), id, creationDate: iso, revisionDate: active.updated })
  assert.doesNotMatch(JSON.stringify(old), /opaque-file|attachments/)
  await assert.rejects(route('GET', other, data[1].id), status(404))
  await assert.rejects(route('DELETE', id, data[1].id, edited.revisionDate), status(405))
  await assert.rejects(route('DELETE', id, null, edited.revisionDate), status(409))
  const current = await route('GET', id)
  const disabled = await route('DELETE', id, null, current.revisionDate)
  assert.equal(disabled.enabled, false)
  assert.ok(disabled.revisionDate > current.revisionDate)
  assert.equal(count('version_policies') + count('entry_versions'), 0)
  await assert.rejects(route('GET', id, data[1].id), status(404))
  await save(id, disabled.revisionDate, 7)
  assert.equal(count('entry_versions'), 0)
})

test('shelved histories disappear from reads, survive restore and vanish at permanent deletion', async (t) => {
  const { route, request, add, save, count } = await setup(t)
  for (const bucket of ['archive', 'trash']) {
    const id = add()
    const enabled = await route('POST', id, null, iso)
    const edited = await save(id, enabled.revisionDate)
    const [before] = (await route('GET', id)).data
    const path = '/v1/shelf/' + bucket
    const move = async (revision) => {
      assert.equal((await request(path + '/' + id + '/move', 'POST', revision)).status, 200)
      return (await (await request(path)).json()).data[0]
    }
    const item = await move(edited.revisionDate)
    await assert.rejects(route('GET', id), status(404))
    await assert.rejects(route('GET', id, before.id), status(404))
    await assert.rejects(route('DELETE', id, null, item.revisionDate), status(404))
    assert.equal((await request(path + '/' + id + '/restore', 'POST', item.revisionDate)).status, 200)
    const restored = await route('GET', id)
    assert.deepEqual(restored.data, [before])
    assert.equal((await route('GET', id, before.id)).name, opaque(1))
    const second = await move(restored.revisionDate)
    assert.equal((await request(path + '/' + id, 'DELETE', second.revisionDate)).status, 200)
    assert.equal(count('entry_versions') + count('version_policies'), 0)
  }
})

test('account deletion, active deletion and expired trash cleanup purge prior versions', async (t) => {
  const { route, add, request, save, run, count, currentHash } = await setup(t)
  for (const action of ['active', 'expired', 'account']) {
    const id = add()
    const enabled = await route('POST', id, null, iso)
    const edited = await save(id, enabled.revisionDate)
    assert.equal(count('entry_versions'), 1)
    if (action === 'active') {
      assert.equal((await request('/api/ciphers/' + id, 'DELETE', edited.revisionDate)).status, 200)
    } else if (action === 'expired') {
      assert.equal((await request('/v1/shelf/trash/' + id + '/move', 'POST', edited.revisionDate)).status, 200)
      run("UPDATE shelf_entries SET expires_at='2000-01-01T00:00:00.000Z'")
      assert.equal((await request('/v1/shelf/trash')).status, 200)
    } else {
      assert.equal((await request('/v1/security/delete', 'POST', null, { currentHash, confirmation: 'DELETE' })).status, 200)
    }
    assert.equal(count('entry_versions') + count('version_policies'), 0)
  }
})

test('stale session and concurrent edit cannot toggle the policy or retrieve historical bodies', async (t) => {
  const { route, session, add, save, run, count } = await setup(t)
  const id = add()
  await assert.rejects(versionsRoute(session, { id: 'other' }, 'GET', id), status(401))
  const enabled = await route('POST', id, null, iso)
  const edit = await save(id, enabled.revisionDate)
  const [before] = (await route('GET', id)).data
  const original = session.authorized
  session.authorized = (sql, ...args) => {
    if (sql.startsWith('UPDATE version_policies')) run("UPDATE entries SET updated='2035-01-01T00:00:00.000Z'")
    return original(sql, ...args)
  }
  await assert.rejects(route('DELETE', id, null, edit.revisionDate), status(409))
  assert.equal(count('entry_versions'), 1)
  session.authorized = (sql, ...args) => {
    if (sql.startsWith('UPDATE version_policies')) run('DELETE FROM sessions')
    return original(sql, ...args)
  }
  await assert.rejects(route('DELETE', id, null, '2035-01-01T00:00:00.000Z'), status(409))
  await assert.rejects(route('GET', id, before.id), status(401))
  assert.equal(count('entry_versions'), 1)
})

test('bounded history, no duplicate snapshots on unchanged body, failed captures roll back edits', async (t) => {
  const { route, add, run, db, count, first } = await setup(t)
  const id = add()
  const enabled = await route('POST', id, null, iso)
  run('UPDATE entries SET body=body')
  assert.equal(count('entry_versions'), 0)
  db.exec("CREATE TRIGGER fail_capture BEFORE INSERT ON entry_versions BEGIN SELECT RAISE(ABORT,'storage failure'); END")
  assert.throws(() => run('UPDATE entries SET body=?', JSON.stringify({ type: 1, name: opaque(5) })), /storage failure/)
  assert.equal(first('SELECT updated FROM entries').updated, enabled.revisionDate)
  assert.equal(JSON.parse(first('SELECT body FROM entries').body).name, opaque(1))
  db.exec('DROP TRIGGER fail_capture')
  for (let i = 1; i <= 53; i++) {
    run('UPDATE entries SET body=?,updated=?',
      JSON.stringify({ type: 1, name: opaque(i + 1) }), new Date(Date.parse(enabled.revisionDate) + i * 1000).toISOString())
  }
  const { data } = await route('GET', id)
  assert.equal(data.length, 50)
  assert.equal((await route('GET', id, data[0].id)).name, opaque(53))
  assert.equal((await route('GET', id, data.at(-1).id)).name, opaque(4))
})

test('HTTP history refuses caller-supplied snapshots, emits metadata separately, and accepts only the current revision', async (t) => {
  const { add, request, save, env } = await setup(t)
  const id = add()
  const path = '/v1/items/' + id + '/versions'
  assert.equal((await worker.fetch(new Request('https://example.invalid' + path), env)).status, 401)
  assert.equal((await request(path + '?now=0')).status, 400)
  assert.equal((await request(path, 'POST', iso, { body: 'invented' })).status, 400)
  assert.equal((await request(path, 'POST')).status, 428)
  const optedIn = await (await request(path, 'POST', iso)).json()
  assert.ok(optedIn.enabled)
  const saved = await save(id, optedIn.revisionDate, 5, '/api/ciphers/')
  const response = await request(path)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const result = await response.json()
  assert.equal(result.revisionDate, saved.revisionDate)
  assert.ok(!JSON.stringify(result).includes(opaque(1)))
  const entryPath = path + '/' + result.data[0].id
  assert.equal((await (await request(entryPath)).json()).name, opaque(1))
  assert.equal((await request(path, 'DELETE', optedIn.revisionDate)).status, 409)
  assert.equal((await request(path, 'DELETE', saved.revisionDate)).status, 200)
  assert.equal((await request(entryPath)).status, 404)
})

test('compatible writes cannot flatten restricted records into personal ciphers',async t=>{
  const {request,add,first,count,run,route}=await setup(t)
  const id=add()
  const {revisionDate}=await route('POST',id,null,iso)
  run("INSERT INTO files VALUES (?,?,'opaque-file','opaque-key',65,'opaque-data',NULL,NULL)",crypto.randomUUID(),id)
  const original=first('SELECT * FROM entries WHERE id=?',id)
  const payload={name:opaque(3),key:opaque(2),type:1,reprompt:0,collectionIds:[],organizationId:null,
    viewPassword:true,edit:true,organizationUseTotp:false,deletedDate:null}
  const restricted=[{organizationId:crypto.randomUUID()},{collectionIds:[crypto.randomUUID()]},
    {collectionIds:{}},{collectionIds:'bad'},{viewPassword:false},{viewPassword:0},
    {reprompt:1},{reprompt:'0'},{edit:false},{deletedDate:iso},{organizationUseTotp:true}]
  for(const flags of restricted){
    const item={...payload,...flags}
    for(const [path,method,data] of [
      ['/api/ciphers/create','POST',{...flags,cipher:payload}],
      ['/api/ciphers/create','POST',{collectionIds:[],cipher:item}],
      ['/api/ciphers','POST',item],
      ['/api/ciphers/'+id,'PUT',item],
      ['/v1/items','POST',item],
      ['/v1/items/'+id,'PUT',item],
    ]) {
      const result=await request(path,method,method==='PUT'?original.updated:undefined,data)
      assert.equal(result.status,422,path+' '+Object.keys(flags)[0])
    }
  }
  assert.equal((await request('/api/ciphers/create','POST',null,{cipher:payload,encryptedFor:crypto.randomUUID()})).status,403)
  assert.equal((await request('/api/ciphers/create','POST',null,{collectionIds:[]})).status,422)
  assert.equal(count('entries'),1)
  assert.equal(count('entry_versions'),0)
  assert.deepEqual(first('SELECT * FROM entries WHERE id=?',id),original)
  assert.equal(first('SELECT data FROM files WHERE entry_id=?',id).data,'opaque-data')
  const ok=await request('/api/ciphers/create','POST',null,{collectionIds:[],cipher:payload})
  assert.equal(ok.status,200)
  assert.equal((await ok.json()).name,payload.name)
  assert.equal((await request('/api/ciphers/'+id,'PUT',original.updated,payload)).status,200)
  assert.equal(count('entry_versions'),1)
  assert.ok(revisionDate)
})

test('offline creation accepts the official CLI second precision once and blocks stale edits',async t=>{
  const {request}=await setup(t)
  const clock=Date.now()
  t.mock.timers.enable({apis:['Date'],now:Math.floor(clock/1000)*1000+637})
  const path='/v1/draft-items/'+crypto.randomUUID()
  const data={type:1,name:opaque(6),key:opaque(2)}
  const created=await request(path,'PUT',null,data)
  assert.equal(created.status,200)
  const {id}=await created.json()
  const url='/api/ciphers/'+id
  const item=await (await request(url)).json()
  const lastKnownRevisionDate=item.revisionDate.replace(/\.\d{3}Z$/,'Z')
  const save=()=>request(url,'PUT',null,{...data,name:opaque(7),lastKnownRevisionDate})
  assert.equal((await save()).status,200)
  assert.equal((await save()).status,409)
  assert.equal(item.revisionDate,lastKnownRevisionDate.replace('Z','.000Z'))
  assert.equal((await (await request(path)).json()).id,id)
})

test('schema upgrade fixes only revisions carrying original offline milliseconds once without changing encrypted data',async t=>{
  const {request,add,run,first,count,db}=await setup(t)
  const owner=first('SELECT id FROM owner').id
  const original='2026-12-31T23:59:59.999Z'
  const snapshot=id=>first('SELECT * FROM entries WHERE id=?',id)
  const seed=(created,updated,receipt=true)=>{
    const id=add()
    run('UPDATE entries SET created=?,updated=? WHERE id=?',created,updated,id)
    if(receipt) run('INSERT INTO draft_creations VALUES (?,?,?)',crypto.randomUUID(),owner,id)
    return snapshot(id)
  }
  const old=seed(original,original)
  const rapid=seed(original,'2027-01-01T00:00:01.999Z')
  const protectedRows=[
    seed(original,original,false),seed(iso,iso),seed(iso,original),
    seed(original,'2027-01-01T00:00:02.000Z'),
  ]
  const url='/api/ciphers/'+old.id
  const write=lastKnownRevisionDate=>request(url,'PUT',null,{name:opaque(9),type:1,key:opaque(2),lastKnownRevisionDate})
  assert.equal((await write('2026-12-31T23:59:59Z')).status,409)
  const schema=readFileSync(new URL('../worker/schema.sql',import.meta.url),'utf8')
  db.exec(schema)
  const repaired={...old,updated:'2027-01-01T00:00:00.000Z'}
  assert.deepEqual({...snapshot(old.id)},repaired)
  assert.deepEqual({...snapshot(rapid.id)},{...rapid,updated:'2027-01-01T00:00:02.000Z'})
  const stamp=first('SELECT updated FROM owner').updated
  db.exec(schema)
  assert.equal(first('SELECT updated FROM owner').updated,stamp)
  assert.deepEqual({...snapshot(old.id)},repaired)
  for(const item of protectedRows) assert.deepEqual(snapshot(item.id),item)
  assert.equal(count('entry_versions'),0)
  assert.equal(count('draft_creations'),5)
  assert.equal((await write(original)).status,409)
  assert.equal((await write('2027-01-01T00:00:00Z')).status,200)
  assert.equal((await write('2027-01-01T00:00:00Z')).status,409)
})

test('same-second edits and tracking changes on legacy fractional rows return whole-second revisions',async t=>{
  const {request,route,add,run}=await setup(t)
  const epoch=Math.floor(Date.now()/1000)*1000
  t.mock.timers.enable({apis:['Date'],now:epoch+977})
  const created=new Date(epoch+637).toISOString()
  for(const tracking of [false,true]){
    const id=add()
    run('UPDATE entries SET created=?,updated=? WHERE id=?',created,created,id)
    const path='/api/ciphers/'+id
    const edit=version=>request(path,'PUT',null,{name:opaque(7),type:1,key:opaque(2),lastKnownRevisionDate:version})
    const latest=tracking?await route('POST',id,null,created):await (await edit(created)).json()
    assert.match(latest.revisionDate,/[.]000Z$/)
    assert.ok(Date.parse(latest.revisionDate)>epoch+637)
    const version=latest.revisionDate.replace('.000Z','Z')
    assert.equal((await edit(version)).status,200)
    assert.equal((await edit(version)).status,409)
  }
})
