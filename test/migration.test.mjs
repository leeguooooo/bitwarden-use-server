import test from 'node:test'
import assert from 'node:assert/strict'
import { preview, migrate } from '../ui/tools.js'
import { Vault } from '../ui/client.js'
import { fixture } from './local.mjs'

const sample = {
  type: 1,
  name: 'test',
  login: { username: 'user', password: 'test-value', uris: [{ uri: 'https://example.org', match: 3 }] },
}
const folder = { id: 'folder-id', name: 'Family/Personal' }
const mapped = { ...sample, folderId: folder.id }
const options = { folderMode: 'field' }

test('unsupported exports and duplicate folder identifiers fail before import', () => {
  for (const value of [
    null,
    {},
    [],
    { encrypted: true, items: [] },
    { items: { data: [] } },
    { items: [], folders: [folder, folder] },
    { items: [], folders: [null] },
  ]) {
    assert.throws(() => preview(value, []))
  }
})
test('preview rejects unsupported records whole and reports a count by reason', () => {
  const items = [
    null,
    { ...sample, organizationId: 'org' },
    { ...sample, attachments: [{}] },
    { ...sample, login: { fido2Credentials: [{}] } },
    { ...sample, deletedDate: '2024-12-01' },
    { ...sample, reprompt: 1 },
    { ...sample, unknown: true },
    { ...sample, fields: [null] },
    { ...sample, login: { uris: [{ uri: 1 }] } },
    { ...sample, login: { uris: [{ uri: 'x', match: 9 }] } },
    { ...sample, login: { passwordRevisionDate: 'private' } },
    { ...sample, notes: {} },
    { ...sample, login: { password: {} } },
    { ...sample, key: 'ciphertext' },
  ]
  const plan = preview({ items }, [])
  assert.equal(plan.unsupported, items.length)
  assert.equal(plan.items.length, 0)
  assert.deepEqual(plan.reasons, {
    invalid: 7,
    shared: 1,
    attachment: 1,
    passkey: 1,
    deleted: 1,
    reprompt: 1,
    unknown: 2,
  })
})
test('folder mapping requires opt-in and preserves existing fields and source data', () => {
  const item = { ...mapped, fields: [{ type: 1, name: 'label', value: 'secret' }] }
  const data = { folders: [folder], items: [item] }
  assert.equal(preview(data, []).reasons.folder, 1)
  const plan = preview(data, [], options)
  assert.equal(plan.mappedFolders, 1)
  assert.deepEqual(plan.items[0].fields, [
    item.fields[0],
    { type: 0, name: 'Bitwarden folder', value: folder.name },
  ])
  assert.equal(item.fields.length, 1)
  assert.equal(plan.items[0].folderId, undefined)
  assert.equal(preview({ items: [mapped] }, [], options).reasons.folder, 1)
  assert.equal(
    preview({ ...data, items: [{ ...mapped, fields: plan.items[0].fields }] }, [], options).reasons
      .fieldConflict,
    1,
  )
})
test('changed credentials, notes, URLs and custom fields survive deduplication', () => {
  const variants = [
    { ...sample, login: { ...sample.login, password: 'other' } },
    { ...sample, notes: 'changed' },
    { ...sample, login: { ...sample.login, uris: [...sample.login.uris, { uri: 'second' }] } },
    { ...sample, fields: [{ type: 0, name: 'note', value: 'one' }] },
  ]
  const current = {
    ...sample,
    id: 'existing',
    favorite: false,
    notes: null,
    fields: [],
    login: { password: 'test-value', username: 'user', uris: sample.login.uris, fido2Credentials: [] },
  }
  const plan = preview({ items: [sample, ...variants, ...variants] }, [current])
  assert.equal(plan.duplicates, 5)
  assert.equal(plan.items.length, 4)
})
test('replaying a plan after a lost response neither duplicates nor overwrites', async () => {
  const data = []
  const vault = {
    list: async () => data,
    save: async (item) => {
      assert.equal(item.id, undefined)
      data.push(item)
      if (data.length === 2) throw Error('secret must not leak')
    },
  }
  const plan = preview({ items: ['A', 'B', 'C'].map((name) => ({ ...sample, id: name, name })) }, [])
  await assert.rejects(
    migrate(vault, plan),
    (e) => e.message.includes('1 条') && !e.message.includes('secret'),
  )
  assert.deepEqual(
    data.map((x) => x.name),
    ['A', 'B'],
  )
  assert.equal(await migrate(vault, plan), 1)
  assert.equal(await migrate(vault, plan), 0)
  assert.deepEqual(
    data.map((x) => x.name),
    ['A', 'B', 'C'],
  )
})
test('all five personal item types round-trip through encrypted local storage', async (t) => {
  const { db, env, server } = fixture()
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const vault = new Vault('http://127.0.0.1:' + server.address().port)
  t.after(async () => {
    await vault.lock()
    server.close()
    db.close()
  })
  const pass = crypto.randomUUID()
  await vault.setup('synthetic@example.org', pass, env.SETUP)
  await vault.unlock('synthetic@example.org', pass)
  const json = {
    encrypted: false,
    folders: [folder],
    items: [
      { ...mapped, passwordHistory: [{ password: 'example-old', lastUsedDate: '2025-01-01T00:00:00Z' }] },
      { type: 2, name: 'private note', secureNote: { type: 0 }, notes: 'test-value' },
      { type: 3, name: 'test card', card: { number: 'invalid-number' } },
      { type: 4, name: 'example', identity: { firstName: 'demo' } },
      {
        type: 5,
        name: 'test key',
        sshKey: { publicKey: 'dummy', privateKey: 'dummy', keyFingerprint: 'fake' },
      },
    ],
  }
  const plan = preview(json, [], options)
  assert.equal(await migrate(vault, plan), 5)
  const raw = JSON.stringify(db.prepare('SELECT body FROM entries').all())
  assert.doesNotMatch(raw, /test-value|Family|Personal|example-old|invalid-number|dummy/)
  const current = await vault.list()
  assert.equal(current.find((i) => i.type === 1).fields[0].value, folder.name)
  assert.equal(preview(json, current, options).duplicates, 5)
})
