import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import https from 'node:https'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const { server, env, db } = fixture()
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const host = 'http://127.0.0.1:' + server.address().port
const dir = mkdtempSync('/tmp/bw-')
const pass = 'test-only-generated-' + crypto.randomUUID(),
  email = 'test@example.org'
const child = {
  PATH: process.env.PATH,
  HOME: dir,
  BITWARDENCLI_APPDATA_DIR: dir,
  BW_TEST_PASS: pass,
  RBW_PROFILE: crypto.randomUUID().slice(0, 8),
  NO_PROXY: '127.0.0.1',
  LANG: 'en_US.UTF-8',
}
const run = async (file, ...args) => {
  try {
    return (await promisify(execFile)(file, args, { env: child, timeout: 20000 })).stdout.trim()
  } catch (e) {
    throw Error(e.stderr?.replaceAll(pass, '***').slice(-550) || 'failed ' + args[0])
  }
}
const bw = (...args) => run(process.env.BW_BIN || '.local/bw', ...args)
const bwu = (...args) => run('bwu', ...args)
let tls
const v = new Vault(host)
try {
  await v.setup(email, pass, env.SETUP)
  await v.unlock(email, pass)
  await v.save({
    type: 1,
    name: 'Sample',
    login: {
      username: 'tester',
      password: 'synthetic-only',
      uris: [{ uri: 'https://example.org', match: null }],
    },
  })
  assert.equal((await v.list())[0].login.password, 'synthetic-only')
  if (process.argv.includes('--bw')) {
    const pem = join(dir, 'ca.pem')
    await run(
      'openssl',
      'req',
      '-x509',
      '-nodes',
      '-newkey',
      'rsa:2048',
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
      '-keyout',
      join(dir, 'key'),
      '-out',
      pem,
    )
    child.NODE_EXTRA_CA_CERTS = pem
    tls = https.createServer(
      { key: readFileSync(join(dir, 'key')), cert: readFileSync(pem) },
      server.listeners('request')[0],
    )
    await new Promise((r) => tls.listen(0, '127.0.0.1', r))
    await bw('config', 'server', 'https://127.0.0.1:' + tls.address().port)
    child.BW_SESSION = await bw('login', email, '--passwordenv', 'BW_TEST_PASS', '--raw')
    await bw('sync')
    assert.equal(await bw('get', 'password', 'Sample'), 'synthetic-only')
    const item = { type: 1, name: 'Official', login: { username: 'other', password: 'other-test', uris: [] } }
    await bw('create', 'item', Buffer.from(JSON.stringify(item)).toString('base64'))
    assert.equal((await v.list()).find((i) => i.name === 'Official')?.login.password, 'other-test')
    console.log('bw bidirectional OK')
    const encode = (data) => Buffer.from(JSON.stringify(data)).toString('base64')
    const storage = v.storage()
    const folder = await storage.createFolder('旅行/出張')
    await bw('sync')
    assert.equal(JSON.parse(await bw('get', 'folder', folder.id)).name, folder.name)
    const created = JSON.parse(await bw('create', 'folder', encode({ name: 'Receipts' })))
    assert.equal((await storage.folders()).find((f) => f.id === created.id)?.name, 'Receipts')
    console.log('bw folder creation and decryption OK')

    for (const [sample, field, key] of [
      [{ type: 2, name: 'Notes', notes: '備忘録', secureNote: { type: 0 } }, 'secureNote', 'type'],
      [{ type: 3, name: 'Test card', card: { cardholderName: 'Example', expMonth: '12' } }, 'card', 'cardholderName'],
      [{ type: 4, name: 'Profile', identity: { firstName: 'テスト', city: '東京' } }, 'identity', 'city'],
    ]) {
      const saved = await v.save({ ...sample, folderId: folder.id })
      await bw('sync')
      const copy = JSON.parse(await bw('get', 'item', saved.id))
      assert.equal(copy.type, sample.type)
      assert.equal(copy.folderId, folder.id)
      assert.equal(copy[field][key], sample[field][key])
      if (sample.notes) assert.equal(copy.notes, sample.notes)
      copy.folderId = created.id
      copy.notes = 'Updated via official CLI'
      await bw('edit', 'item', copy.id, encode(copy))
      const changed = (await v.list()).find((entry) => entry.id === copy.id)
      assert.equal(changed.folderId, created.id)
      assert.equal(changed.notes, copy.notes)
      assert.equal(changed[field][key], sample[field][key])
      console.log('bw round trip OK for type', sample.type)
    }

    const target = () => v.list().then((items) => items.find((entry) => entry.name === 'Official'))
    const data = Uint8Array.from([0, 1, 2, 127, 128, 255])
    const parent = await target()
    await storage.upload(parent, new File([data], 'report.bin'))
    await bw('sync')
    const [file] = JSON.parse(await bw('get', 'item', parent.id)).attachments
    assert.equal(file.fileName, 'report.bin')
    const downloaded = join(dir, 'downloaded.bin')
    // The server advertises a non-Premium personal account. Confirm the
    // official client's boundary without changing the account entitlement.
    await assert.rejects(
      bw('get', 'attachment', file.id, '--itemid', parent.id, '--output', downloaded),
      /Premium status is required/,
    )
    const copy = JSON.parse(await bw('get', 'item', parent.id))
    env.observeEdit = (id, body) => {
      const row = db.prepare('SELECT body,updated FROM entries WHERE id=?').get(id)
      const prev = JSON.parse(row.body)
      const file = db.prepare('SELECT id,wrapped,name FROM files WHERE entry_id=?').get(id)
      const incoming = body.attachments2?.[file.id]
      console.log('Official edit metadata', JSON.stringify({
        revisionMatches: Date.parse(body.lastKnownRevisionDate) === Date.parse(row.updated),
        hasPreviousKey: !!prev.key, hasNextKey: !!body.key, sameEnvelope: prev.key === body.key,
        attachmentCount: Object.keys(body.attachments2 ?? {}).length,
        hasBinding: !!incoming, sameWrapping: file.wrapped === incoming?.key,
        sameName: file.name === incoming?.fileName,
      }))
    }
    copy.notes = 'Keep the encrypted attachment'
    await bw('edit', 'item', copy.id, encode(copy))
    delete env.observeEdit
    const updated = await target()
    assert.equal(updated.notes, copy.notes)
    assert.equal(updated.attachments.length, 1)
    assert.equal(updated.attachments[0].id, file.id)
    assert.deepEqual(new Uint8Array(await storage.download(updated, updated.attachments[0])), data)
    console.log('bw attachment metadata and Premium boundary OK, file preserved after edit')
    if (!process.argv.includes('--bwu')) await bw('logout')
  }
  if (process.argv.includes('--bwu')) {
    const pin = join(dir, 'pin')
    writeFileSync(
      pin,
      '#!/bin/sh\necho OK\nwhile read -r line; do case "$line" in GETPIN*) echo "D ' +
        pass +
        '";; BYE*) exit;; esac; echo OK; done\n',
      { mode: 0o700 },
    )
    for (const [k, val] of Object.entries({ base_url: host, email, pinentry: pin, sync_interval: '0' }))
      await bwu('config', 'set', k, val)
    await bwu('login')
    await bwu('sync')
    assert.equal(await bwu('get', 'Sample', '--reveal'), 'synthetic-only')
    await bwu('set', 'Sample', '--username', 'changed', '--yes')
    assert.equal((await v.list()).find((i) => i.name === 'Sample').login.username, 'changed')
    if (process.argv.includes('--bw')) {
      await bw('sync')
      const shared = JSON.parse(await bw('get', 'item', 'Sample'))
      assert.equal(shared.login.username, 'changed')
      assert.equal(shared.login.password, 'synthetic-only')
      shared.login.username = 'official-change'
      await bw('edit', 'item', shared.id, Buffer.from(JSON.stringify(shared)).toString('base64'))
      await bwu('sync')
      assert.equal((await v.list()).find((i) => i.name === 'Sample').login.username, 'official-change')
      assert.equal(await bwu('get', 'Sample', '--reveal'), 'synthetic-only')
      console.log('Shared record survived edits from all three clients')
      await bw('logout')
    }
    console.log('bwu bidirectional OK')
  }
} finally {
  if (process.argv.includes('--bwu')) await bwu('stop-agent').catch(() => {})
  await v.lock()
  tls?.close()
  server.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
