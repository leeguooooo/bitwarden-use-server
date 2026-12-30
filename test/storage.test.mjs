import test from 'node:test'
import { identity } from '../ui/crypto.js'
import assert from 'node:assert/strict'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { createBackup, previewBackup, restoreBackup } from '../ui/backup.js'
async function setup(t) {
  const { env, server, db } = fixture()
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const v = new Vault('http://127.0.0.1:' + server.address().port)
  t.after(async () => {
    await v.lock()
    server.close()
    db.close()
  })
  const pass = crypto.randomUUID(),
    email = 'test@example.org'
  await v.setup(email, pass, env.SETUP)
  await v.unlock(email, pass)
  return { v, db, email, pass }
}
const sample = { name: 'Document', type: 2, secureNote: { type: 0 } }
const source = new File(['test file content'], 'report.txt')
test('encrypted folders, deletion without losing entries, stale edits rejected', async (t) => {
  const { v, db } = await setup(t)
  const s = v.storage()
  const folder = await s.createFolder('team/project')
  assert.deepEqual(await s.folders(), [folder])
  assert.ok(!JSON.stringify(db.prepare('select * from folders').all()).includes('project'))
  const renamed = await s.renameFolder(folder, 'new name')
  await assert.rejects(s.removeFolder(folder))
  const result = await v.save({ ...sample, folderId: folder.id })
  assert.equal(result.folderId, folder.id)
  const [old] = await v.list()
  const sync = await v.request('/api/sync')
  assert.equal(sync.folders[0].id, folder.id)
  assert.notEqual(sync.folders[0].name, 'new name')
  await s.removeFolder(renamed)
  const [current] = await v.list()
  assert.equal(current.folderId, null)
  assert.notEqual(old.revisionDate, current.revisionDate)
  await assert.rejects(v.save(old))
  await assert.rejects(v.save({ ...sample, folderId: folder.id }))
  await assert.rejects(v.request('/api/folders', 'POST', { name: 'plaintext' }))
  await v.lock()
  await assert.rejects(s.folders())
})
test('attachment ciphertext, parent isolation, stale writes, ticket scope and deletion', async (t) => {
  const { v, db, email, pass } = await setup(t)
  const s = v.storage()
  await v.save(sample)
  const [old] = await v.list()
  await assert.rejects(s.upload(old, { size: 1048577 }), /1 MiB/)
  await s.upload(old, source)
  await assert.rejects(s.upload(old, source))
  await assert.rejects(v.remove(old))
  const [current] = await v.list()
  const [file] = current.attachments
  assert.equal(file.fileName, source.name)
  assert.doesNotMatch(JSON.stringify(db.prepare('select * from files').all()), /report.txt|test file content/)
  assert.equal(new TextDecoder().decode(await s.download(current, file)), await source.text())
  const other = await v.save({ ...sample, name: 'other' })
  await assert.rejects(s.download(other, file))
  await assert.rejects(s.removeAttachment(other, file))
  const base = '/api/ciphers/' + old.id + '/attachment/'
  const metadata = await v.request(base + file.id)
  const bytes = await fetch(metadata.url)
  assert.equal(bytes.status, 200)
  const encrypted = new Uint8Array(await bytes.arrayBuffer())
  assert.equal(encrypted.length, Number(file.size))
  assert.equal((await fetch(metadata.url)).status, 404)
  await s.removeAttachment(current, file)
  await assert.rejects(s.download(current, file))
  const reservation = await v.request(base + 'v2', 'POST', {
    fileName: metadata.fileName,
    key: metadata.key,
    fileSize: encrypted.length,
  })
  assert.equal(reservation.fileUploadType, 0)
  const raw = await v.request('/api/ciphers/' + old.id)
  assert.equal(raw.attachments.length, 0)
  const login = await v.request(
    '/identity/connect/token',
    'POST',
    new URLSearchParams({
      grant_type: 'password',
      username: email,
      password: (await identity(email, pass)).hash,
      deviceIdentifier: crypto.randomUUID(),
    }),
  )
  const form = new FormData()
  form.append('data', new Blob([encrypted]), 'encrypted')
  const send = () =>
    fetch(v.origin + base + reservation.attachmentId, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + login.access_token },
      body: form,
    })
  assert.equal((await send()).status, 200)
  assert.equal((await send()).status, 409)
  const stored = (await v.list()).find((i) => i.id === old.id)
  assert.equal(new TextDecoder().decode(await s.download(stored, stored.attachments[0])), await source.text())
  const ticket = await v.request(base + reservation.attachmentId)
  db.exec('UPDATE file_tickets SET expires=0')
  assert.equal((await fetch(ticket.url)).status, 404)
  db.exec("UPDATE files SET data=substr(data,1,length(data)-8)||'AAAAAAA='")
  await assert.rejects(s.download(stored, stored.attachments[0]))
  await v.remove((await v.list()).find((i) => i.id === old.id))
  assert.equal(db.prepare('select count(*) n from files').get().n, 0)
})
test('cross-account restore preserves encrypted names and contents, duplicate restore skips', async (t) => {
  const { v } = await setup(t),
    { v: target } = await setup(t)
  const folder = await v.storage().createFolder('中文/工作室')
  const item = await v.save({ ...sample, folderId: folder.id })
  await v.storage().upload(item, source)
  await v.storage().upload((await v.list())[0], new File([], 'empty'))
  const password = crypto.randomUUID()
  const backup = await createBackup(await v.list(), password, v)
  assert.doesNotMatch(backup, /工作室|report.txt|test file content/)
  const plan = await previewBackup(backup, password, [], target)
  assert.equal(await restoreBackup(target, plan), 1)
  const [restored] = await target.list()
  assert.equal((await target.storage().folders())[0].name, '中文/工作室')
  assert.equal(restored.attachments.length, 2)
  const file = restored.attachments.find((f) => f.fileName === 'report.txt')
  assert.equal(new TextDecoder().decode(await target.storage().download(restored, file)), await source.text())
  assert.equal((await previewBackup(backup, password, await target.list(), target)).duplicates, 1)
})

test('attachment metadata edits require a full versioned set and roll back with the parent', async (t) => {
  const { v, db } = await setup(t)
  const s = v.storage()
  const item = await v.save(sample)
  await s.upload(item, source)
  await s.upload((await v.list())[0], new File(['second'], 'second.txt'))
  const path = '/api/ciphers/' + item.id
  const raw = await v.request(path)
  const [a, b] = raw.attachments
  const edit = (changes) => v.request(path, 'PUT', {
    ...raw, lastKnownRevisionDate: raw.revisionDate, ...changes,
  })
  const set = { [a.id]: a, [b.id]: b }
  const before = () => db.prepare('SELECT id,name,wrapped FROM files ORDER BY id').all()
  const initial = before()
  for (const changes of [
    { key: a.key },
    { attachments2: { [a.id]: a } },
    { attachments2: { [a.id]: a, [crypto.randomUUID()]: b } },
    { attachments2: { ...set, [b.id]: { ...b, fileName: 'plain' } } },
    { attachments2: { ...set, [b.id]: { ...b, key: a.fileName } } },
    { attachments2: set, lastKnownRevisionDate: null },
    { attachments2: set, lastKnownRevisionDate: item.revisionDate },
    { attachments2: { [a.id]: b, [b.id]: a }, folderId: crypto.randomUUID() },
  ]) {
    await assert.rejects(edit(changes))
    assert.deepEqual(before(), initial)
    assert.equal((await v.request(path)).revisionDate, raw.revisionDate)
  }
  db.exec("CREATE TRIGGER reject_edit BEFORE UPDATE ON entries BEGIN SELECT RAISE(ABORT,'rollback'); END")
  await assert.rejects(edit({ attachments2: { [a.id]: b, [b.id]: a } }))
  db.exec('DROP TRIGGER reject_edit')
  assert.deepEqual(before(), initial)
  const saved = await edit({ attachments2: set, favorite: true })
  assert.notEqual(saved.revisionDate, raw.revisionDate)
  await assert.rejects(edit({ attachments2: set }))
  const [current] = await v.list()
  assert.equal(current.favorite, true)
  for (const f of current.attachments) {
    const expected = f.fileName === source.name ? await source.text() : 'second'
    assert.equal(new TextDecoder().decode(await s.download(current, f)), expected)
  }
})
