import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { fixture } from './local.mjs'
import { digest } from '../worker/auth.js'
import { createDocument } from '../worker/entries.js'
import { open, seal, transform } from '../ui/crypto.js'
import worker from '../worker/index.js'

const status = (code) => (error) => error === code
const bytes = (text) => new TextEncoder().encode(text)
const text = (data) => new TextDecoder().decode(data)
const iso = '2026-01-01T00:00:00.000Z'

async function setup(t) {
  const { db, env } = fixture()
  t.after(() => db.close())
  const user = { id: randomUUID(), stamp: randomUUID() }
  const token = randomUUID()
  const access = await digest(token)
  db.prepare('INSERT INTO owner VALUES(1,?,?,?,?,?,?,?,?,NULL)').run(
    user.id, 'demo@example.invalid', 'x', 'x', 'x', 'x', user.stamp, iso,
  )
  db.prepare("INSERT INTO sessions VALUES (?, ?, unixepoch('now')+3600)").run(access, randomUUID())
  const sql = (query, ...args) => env.DB.prepare(query).bind(...args)
  sql.authorized = (query, ...args) => sql(query +
    " AND EXISTS (SELECT 1 FROM owner o JOIN sessions s ON s.access=? WHERE o.id=? AND o.stamp=? AND s.expires>unixepoch('now'))",
    ...args, access, user.id, user.stamp)
  sql.read = (query, ...args) => sql.authorized('SELECT * FROM (' + query + ') WHERE 1', ...args)
  sql.batch = (statements) => env.DB.batch(statements)
  const request = (path, method = 'GET', data, revision) => {
    const headers = new Headers({ authorization: 'Bearer ' + token })
    if (revision) headers.set('if-match', revision)
    const body = data && JSON.stringify(data)
    return worker.fetch(new Request('https://demo.invalid' + path, { method, headers, body }), env)
  }
  const master = randomBytes(64), itemKey = randomBytes(64), fileKey = randomBytes(64)
  const plain = {
    type: 2, secureNote: { type: 0 }, favorite: true, name: 'exercise-title', notes: 'exercise-notes',
    fields: [{ name: 'field-name', type: 1, value: 'exercise-field', linkedId: null }],
    passwordHistory: [{ password: 'exercise-history', lastUsedDate: iso }],
  }
  const item = await transform(itemKey, plain, false)
  item.key = await seal(master, itemKey)
  const file = {
    fileName: await seal(itemKey, bytes('exercise.txt')), key: await seal(itemKey, fileKey),
    data: await seal(fileKey, bytes('exercise-body')),
  }
  const payload = { item, file }
  const save = (input = payload) => createDocument(sql, user, input)
  function empty() {
    assert.equal(db.prepare('SELECT count(*) n FROM entries').get().n, 0)
    assert.equal(db.prepare('SELECT count(*) n FROM files').get().n, 0)
  }
  return { db, env, sql, user, request, master, itemKey, fileKey, plain, payload, save, empty }
}

test('one commit creates a readable document with the post-attachment revision and standard metadata', async (t) => {
  const { db, save, payload, request, master, plain } = await setup(t)
  const folderId = randomUUID()
  db.prepare('INSERT INTO folders VALUES(?,?,?)').run(folderId, payload.item.name, iso)
  payload.item.folderId = folderId
  const result = await save()
  assert.ok(result.revisionDate > result.creationDate)
  assert.equal(result.folderId, folderId)
  assert.equal(result.attachments.length, 1)
  const [file] = result.attachments
  assert.ok(!Object.hasOwn(file, 'data'))
  assert.deepEqual(await (await request('/api/ciphers/' + result.id)).json(), result)
  assert.deepEqual((await (await request('/api/sync')).json()).ciphers, [result])
  const key = await open(master, result.key)
  const card = await transform(key, result, true)
  for (const [name, value] of Object.entries(plain)) assert.deepEqual(card[name], value)
  assert.equal(text(await open(key, file.fileName)), 'exercise.txt')
  const { data } = await (await request('/v1/items/' + result.id + '/attachments/' + file.id)).json()
  assert.equal(text(await open(await open(key, file.key), data)), 'exercise-body')
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM entries JOIN files ON entry_id=entries.id').get()).includes('exercise-'))
  assert.equal((await request('/v1/items/' + result.id, 'DELETE', null, result.creationDate)).status, 409)
  assert.equal((await request('/v1/items/' + result.id, 'DELETE', null, result.revisionDate)).status, 200)
})

test('attachment abort and silent ignore both roll back parent and owner revision', async (t) => {
  const { db, save, empty } = await setup(t)
  for (const behavior of ["ABORT,'simulated storage failure'", 'IGNORE']) {
    db.exec('CREATE TRIGGER fail_upload BEFORE INSERT ON files BEGIN SELECT RAISE(' + behavior + '); END')
    await assert.rejects(save(), /simulated storage failure|NOT NULL/)
    empty()
    assert.equal(db.prepare('SELECT updated FROM owner').get().updated, iso)
    db.exec('DROP TRIGGER fail_upload')
  }
  await save()
  assert.equal(db.prepare('SELECT count(*) n FROM files').get().n, 1)
})

test('missing folders, stale session before batch and loss of authorization mid-batch leave no entry', async (t) => {
  const { db, sql, user, save, payload, empty } = await setup(t)
  await assert.rejects(save({ ...payload, item: { ...payload.item, folderId: randomUUID() } }), status(409))
  await assert.rejects(createDocument(sql, { id: randomUUID() }, payload), status(409))
  empty()
  db.exec('CREATE TRIGGER expire_after_parent AFTER INSERT ON entries BEGIN DELETE FROM sessions; END')
  await assert.rejects(save(), /NOT NULL/)
  empty()
  assert.equal(db.prepare('SELECT count(*) n FROM sessions').get().n, 1)
  db.exec('DROP TRIGGER expire_after_parent')
  const batch = sql.batch
  sql.batch = (statements) => {
    db.prepare('UPDATE owner SET stamp=? WHERE id=?').run(randomUUID(), user.id)
    return batch(statements)
  }
  await assert.rejects(save(), status(409))
  empty()
})

test('reject external identifiers, plaintext, noncanonical frames, wrong item types and unwrapped data', async (t) => {
  const { payload, save, empty } = await setup(t)
  const { item, file } = payload
  const badItem = [
    { id: randomUUID() }, { type: 1 }, { encryptedFor: randomUUID() }, { organizationId: randomUUID() },
    { attachments: [] }, { attachments2: {} }, { collectionIds: [] }, { login: {} }, { favorite: 'plain' },
    { key: item.name }, { key: null }, { key: file.key }, { notes: 'plain' }, { notes: { type: 1 } },
    { fields: [{ type: 1, value: 'plain' }] }, { fields: [{ type: 0, name: item.name, extra: 'plain' }] },
    { secureNote: { type: 1 } }, { secureNote: { type: 0, unknown: 'value' } },
    { passwordHistory: [{ password: 'plain', lastUsedDate: iso }] },
    { passwordHistory: [{ password: item.name, lastUsedDate: 'plain' }] },
    { name: item.name.replace(/.==\|/, 'B==|') }, { name: item.name.replace(/\|[^|]+\|/, '|QQ==|') },
  ]
  for (const patch of badItem) {
    await assert.rejects(save({ item: { ...item, ...patch }, file }), status(422))
  }
  for (const patch of [{ id: randomUUID() }, { fileName: 'plain' }, { key: item.name }, { data: 'plain' },
    { data: file.data.replace(/.=$/, 'B=') }, { data: file.data.replace(/\|[^|]+\|/, '|QQ==|') }]) {
    await assert.rejects(save({ item, file: { ...file, ...patch } }), status(422))
  }
  for (const input of [null, {}, { item }, { file }, { item, file, owner: 'other' }]) {
    await assert.rejects(save(input), status(422))
  }
  empty()
})

test('allow the 1 MiB encrypted boundary and reject the next ciphertext block', async (t) => {
  const { fileKey, payload, save, empty } = await setup(t)
  payload.file.data = await seal(fileKey, new Uint8Array(1024 * 1024 + 16))
  await assert.rejects(save(), status(422))
  empty()
  payload.file.data = await seal(fileKey, new Uint8Array(1024 * 1024))
  const item = await save()
  assert.equal(Number(item.attachments[0].size), 1024 * 1024 + 65)
})

test('HTTP contract rejects anonymous clients, unexpected selectors and oversized metadata', async (t) => {
  const { env, request, payload, empty } = await setup(t)
  const path = '/v1/documents'
  const anonymous = new Request('https://demo.invalid' + path, { method: 'POST', body: JSON.stringify(payload) })
  assert.equal((await worker.fetch(anonymous, env)).status, 401)
  assert.equal((await request(path + '?id=other', 'POST', payload)).status, 400)
  const large = { ...payload, item: { ...payload.item, notes: await seal(randomBytes(64), new Uint8Array(196480)) } }
  assert.equal((await request(path, 'POST', large)).status, 413)
  empty()
  const result = await request(path, 'POST', payload)
  assert.equal(result.status, 200)
  assert.equal(result.headers.get('cache-control'), 'no-store')
  const item = await result.json()
  assert.equal(item.attachments.length, 1)
  assert.deepEqual(await (await request('/v1/items/' + item.id)).json(), item)
})
