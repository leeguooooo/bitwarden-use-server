import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fixture } from './local.mjs'
import { shelfRoute } from '../worker/shelf.js'
import { digest, register } from '../worker/auth.js'
import worker from '../worker/index.js'

const status = (code) => (error) => error === code
const iso = '2026-01-01T00:00:00.000Z'
async function setup(t) {
  const { db, env } = fixture()
  t.after(() => db.close())
  const currentHash = Buffer.alloc(32, 1).toString('base64')
  const token = crypto.randomUUID()
  const access = await digest(token)
  const run = (sql, ...args) => db.prepare(sql).run(...args)
  const first = (sql, ...args) => db.prepare(sql).get(...args)
  const count = (table) => first('SELECT COUNT(*) AS n FROM ' + table).n
  const opaque = '2.' + Buffer.alloc(16).toString('base64') + '|' +
    Buffer.alloc(80).toString('base64') + '|' + currentHash
  await register((sql, ...args) => env.DB.prepare(sql).bind(...args), env.PEPPER, {
    email: 'demo@example.invalid', kdf: 0, kdfIterations: 600000, masterPasswordHash: currentHash,
    key: opaque, keys: { encryptedPrivateKey: opaque, publicKey: 'opaque' },
  }, env.SETUP, env.SETUP)
  const user = first('SELECT id, stamp FROM owner')
  run("INSERT INTO sessions VALUES (?, ?, unixepoch('now')+1000)", access, crypto.randomUUID())
  const session = {
    authorized: (sql, ...args) => env.DB.prepare(sql +
      " AND EXISTS (SELECT 1 FROM owner o JOIN sessions s ON s.access=? WHERE o.id=? AND o.stamp=? AND s.expires>unixepoch('now'))")
      .bind(...args, access, user.id, user.stamp),
    read: (sql, ...args) => session.authorized('SELECT * FROM (' + sql + ') WHERE 1', ...args),
  }
  const route = (...args) => shelfRoute(session, user, ...args)
  const request = (path, method = 'GET', version, body) => {
    const headers = new Headers({ authorization: 'Bearer ' + token })
    if (version) headers.set('if-match', version)
    return worker.fetch(new Request('https://example.invalid' + path, { method, body, headers }), env)
  }
  function add(folderId = null, attachment = true) {
    const id = crypto.randomUUID()
    const body = JSON.stringify({ name: 'encrypted-name', key: 'encrypted-key', type: 1, folderId, notes: 'private' })
    run('INSERT INTO entries VALUES(?,?,?,?)', id, body, iso, iso)
    const fileId = crypto.randomUUID()
    if (attachment) {
      run("INSERT INTO files VALUES (?,?,'file-name','file-key',128,'opaque-data',NULL,NULL)", fileId, id)
      run("INSERT INTO file_tickets VALUES (?,?,?,unixepoch('now')+60)", crypto.randomUUID(), fileId, access)
    }
    return { id, body, fileId, version: first('SELECT updated FROM entries WHERE id=?', id).updated }
  }
  return { db, run, first, count, session, route, request, currentHash, add }
}

test('archive hides active entry and attachment, revokes tickets, restores exact ciphertext atomically', async (t) => {
  const { db, route, request, add, first, count } = await setup(t)
  const { id, version, fileId, body } = add()
  const originalFile = first('SELECT * FROM files')
  assert.equal((await (await request('/api/sync')).json()).ciphers.length, 1)
  assert.deepEqual(await route('POST', 'archive', id, 'move', version), {})
  db.exec(readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8'))
  assert.equal(count('entries'), 0)
  assert.equal(count('files'), 0)
  assert.equal(count('file_tickets'), 0)
  assert.equal(count('shelf_files'), 1)
  assert.deepEqual((await (await request('/api/sync')).json()).ciphers, [])
  assert.equal((await request('/api/ciphers/' + id)).status, 404)
  assert.equal((await request('/api/ciphers/' + id + '/attachment/' + fileId)).status, 404)
  const { data: [item] } = await route('GET', 'archive')
  assert.deepEqual({ ...item }, {
    id, name: 'encrypted-name', key: 'encrypted-key', type: 1, revisionDate: item.revisionDate,
    storedAt: item.storedAt, expiresAt: null,
  })
  assert.equal(new Date(item.storedAt).toISOString(), item.storedAt)
  assert.ok(item.revisionDate > version)
  assert.deepEqual(await route('GET', 'trash'), { data: [] })
  await assert.rejects(route('POST', 'trash', id, 'restore', item.revisionDate), status(404))
  await assert.rejects(route('POST', 'archive', id, 'restore', version), status(409))
  await route('POST', 'archive', id, 'restore', item.revisionDate)
  assert.deepEqual(first('SELECT * FROM files'), originalFile)
  const restored = first('SELECT * FROM entries')
  assert.equal(restored.body, body)
  assert.equal(restored.created, iso)
  assert.ok(restored.updated > item.revisionDate)
  assert.equal(count('shelf_entries') + count('shelf_files') + count('file_tickets'), 0)
  await assert.rejects(route('POST', 'archive', id, 'move', version), status(409))
  assert.equal((await (await request('/api/sync')).json()).ciphers[0].id, id)
})

test('folder deletion invalidates archived revisions without resurrecting the folder', async (t) => {
  const { add, route, run, first } = await setup(t)
  const folder = crypto.randomUUID()
  run("INSERT INTO folders VALUES (?, 'folder', ?)", folder, iso)
  const { id, version } = add(folder)
  await route('POST', 'trash', id, 'move', version)
  const [before] = (await route('GET', 'trash')).data
  assert.equal(Date.parse(before.expiresAt) - Date.parse(before.storedAt), 30 * 86400000)
  run('DELETE FROM folders')
  const [after] = (await route('GET', 'trash')).data
  assert.ok(after.revisionDate > before.revisionDate)
  assert.equal(after.expiresAt, before.expiresAt)
  await assert.rejects(route('DELETE', 'trash', id, null, before.revisionDate), status(409))
  await route('POST', 'trash', id, 'restore', after.revisionDate)
  assert.equal(JSON.parse(first('SELECT body FROM entries').body).folderId, undefined)
})

test('expiry is enforced before reclamation, bounded cleanup skips archive', async (t) => {
  const { add, route, count, run, first } = await setup(t)
  for (let i = 0; i < 7; i++) {
    const { id, version } = add()
    await route('POST', i ? 'trash' : 'archive', id, 'move', version)
  }
  run("UPDATE shelf_entries SET expires_at=? WHERE bucket='trash'", iso)
  const expired = first("SELECT * FROM shelf_entries WHERE bucket='trash'")
  await assert.rejects(route('POST', 'trash', expired.id, 'restore', expired.updated), status(404))
  assert.deepEqual(await route('GET', 'trash'), { data: [] })
  assert.equal(count('shelf_files'), 3)
  assert.deepEqual(await route('GET', 'trash'), { data: [] })
  assert.equal(count('shelf_entries'), 1)
  const [archive] = (await route('GET', 'archive')).data
  await assert.rejects(route('DELETE', 'archive', archive.id, null), status(428))
  await route('DELETE', 'archive', archive.id, null, archive.revisionDate)
  assert.equal(count('shelf_entries') + count('shelf_files'), 0)
})

test('schema rollback on injected failures in each transfer direction', async (t) => {
  const { add, route, db, count } = await setup(t)
  const { id, version } = add()
  db.exec("CREATE TRIGGER stop_move BEFORE DELETE ON entries BEGIN SELECT RAISE(ABORT,'stop_move'); END")
  await assert.rejects(route('POST', 'trash', id, 'move', version), /stop_move/)
  assert.equal(count('shelf_entries') + count('shelf_files'), 0)
  assert.equal(count('entries') + count('files') + count('file_tickets'), 3)
  db.exec('DROP TRIGGER stop_move')
  await route('POST', 'trash', id, 'move', version)
  const [item] = (await route('GET', 'trash')).data
  db.exec("CREATE TRIGGER stop_restore BEFORE INSERT ON files BEGIN SELECT RAISE(ABORT,'stop_restore'); END")
  await assert.rejects(route('POST', 'trash', id, 'restore', item.revisionDate), /stop_restore/)
  assert.equal(count('entries') + count('files'), 0)
  assert.equal(count('shelf_entries') + count('shelf_files'), 2)
  db.exec('DROP TRIGGER stop_restore')
  await route('POST', 'trash', id, 'restore', item.revisionDate)
  assert.equal(count('entries') + count('files'), 2)
})

test('reject invalid route, missing versions, other owner, pending upload and expired session at execution', async (t) => {
  const { add, route, run, count, session } = await setup(t)
  const { id, version } = add()
  await assert.rejects(route('GET', 'other'), status(404))
  await assert.rejects(route('GET', 'archive', id), status(405))
  await assert.rejects(route('DELETE', 'archive', id, 'move', version), status(405))
  await assert.rejects(route('POST', 'archive', id, 'move'), status(428))
  await assert.rejects(shelfRoute(session, { id: 'other' }, 'GET', 'archive'), status(401))
  run("INSERT INTO files VALUES (?,?,'x','y',128,NULL,?,unixepoch('now')+60)", crypto.randomUUID(), id, version)
  await assert.rejects(route('POST', 'archive', id, 'move', version), status(409))
  run('UPDATE files SET reserved_until=0 WHERE data IS NULL')
  const authorized = session.authorized
  session.authorized = (sql, ...args) => {
    if (sql.startsWith('INSERT INTO shelf_entries')) run('DELETE FROM sessions')
    return authorized(sql, ...args)
  }
  await assert.rejects(route('POST', 'archive', id, 'move', version), status(404))
  await assert.rejects(route('GET', 'archive'), status(401))
  assert.equal(count('entries'), 1)
  assert.equal(count('shelf_entries'), 0)
})

test('deleting an owner also removes both buckets and their files', async (t) => {
  const { add, route, request, currentHash, count, db } = await setup(t)
  for (const bucket of ['archive', 'trash']) {
    const { id, version } = add()
    await route('POST', bucket, id, 'move', version)
  }
  assert.equal(count('shelf_entries') + count('shelf_files'), 4)
  const remove = () => request('/v1/security/delete', 'POST', null, JSON.stringify({ currentHash, confirmation: 'DELETE' }))
  db.exec("CREATE TRIGGER block_cleanup BEFORE DELETE ON shelf_files BEGIN SELECT RAISE(ABORT,'rollback'); END")
  assert.equal((await remove()).status, 500)
  assert.equal(count('owner'), 1)
  assert.equal(count('shelf_entries') + count('shelf_files'), 4)
  db.exec('DROP TRIGGER block_cleanup')
  assert.equal((await remove()).status, 200)
  assert.equal((await request('/v1/shelf/archive')).status, 401)
  assert.equal(count('owner'), 0)
  assert.equal(count('shelf_entries') + count('shelf_files'), 0)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('worker HTTP contract requires If-Match and rejects stale operations across both buckets', async (t) => {
  const { add, request } = await setup(t)
  const { id, version } = add(null, false)
  const archive = '/v1/shelf/archive'
  const trash = '/v1/shelf/trash'
  const move = archive + '/' + id + '/move'
  assert.equal((await request(move, 'POST')).status, 428)
  assert.equal((await request(move, 'POST', version)).status, 200)
  const response = await request(archive)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const [stored] = (await response.json()).data
  const restore = archive + '/' + id + '/restore'
  assert.equal((await request(restore, 'POST', version)).status, 409)
  assert.equal((await request(restore, 'POST', stored.revisionDate)).status, 200)
  const active = await (await request('/v1/items/' + id)).json()
  assert.equal((await request(trash + '/' + id + '/move', 'POST', active.revisionDate)).status, 200)
  const [deleted] = (await (await request(trash)).json()).data
  assert.equal((await request(trash + '/' + id, 'DELETE', stored.revisionDate)).status, 409)
  assert.equal((await request(trash + '/' + id, 'DELETE', deleted.revisionDate)).status, 200)
  assert.equal((await request(trash + '/' + id + '/restore', 'POST', deleted.revisionDate)).status, 404)
})
