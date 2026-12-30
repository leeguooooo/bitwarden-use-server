import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { createBackup, previewBackup, restoreBackup } from '../ui/backup.js'

const password = '测试专用-' + crypto.randomUUID()
const entry = { name: 'private-demo-login', type: 1, login: { username: 'example',
  password: 'synthetic-secret', uris: [{ uri: 'https://example.org', match: 3 }], totp: 'test-only' },
  fields: [{ name: '标签', type: 0, value: '个人/开发' }],
  passwordHistory: [{ password: 'old-value', lastUsedDate: '2025-01-01T00:00:00Z' }] }

test('encrypted backups use fresh randomness and authenticate password and file', async () => {
  const first = await createBackup([entry], password)
  const second = await createBackup([entry], password)
  const raw = JSON.parse(first)
  assert.notEqual(raw.salt, JSON.parse(second).salt)
  assert.notEqual(raw.iv, JSON.parse(second).iv)
  assert.doesNotMatch(first, /private-demo-login|synthetic-secret|example.org|测试专用|标签/)
  const flip = s => (s[0] === 'a' ? 'b' : 'a') + s.slice(1)
  await assert.rejects(previewBackup(first, 'bad password', []), /文件已损坏/)
  for (const patch of [{ version: 2 }, { workFactor: 1 }, { format: 'foreign' },
    { ciphertext: flip(raw.ciphertext) }, { iv: flip(raw.iv) }, { salt: flip(raw.salt) }]) {
    await assert.rejects(previewBackup(JSON.stringify({ ...raw, ...patch }), password, []), /文件已损坏/)
  }
  await assert.rejects(previewBackup('not JSON', password, []), /文件已损坏/)
  await assert.rejects(createBackup([], '              '), /14/)
  await assert.rejects(createBackup([entry, { ...entry, attachments: [{}] }], password), /不受支持/)
  await assert.rejects(createBackup([{ ...entry, futureData: true }], password), /不受支持/)
})

test('explicit preview, changed target and untrusted plan cannot overwrite existing records', async () => {
  const backup = await createBackup([entry, { ...entry, notes: 'different' }], password)
  const current = [entry]
  const plan = await previewBackup(backup, password, current)
  assert.equal(plan.duplicates, 1)
  assert.equal(plan.items.length, 1)
  const vault = { list: async () => [], save: async () => assert.fail('unexpected write') }
  await assert.rejects(restoreBackup(vault, { ...plan }), /重新预览/)
  await assert.rejects(restoreBackup(vault, plan), /已变化/)
  const changed = await previewBackup(backup, password, [])
  changed.items[0].id = 'attacker-supplied'
  await assert.rejects(restoreBackup(vault, changed), /重新预览/)
})

test('response loss and read-back failures require a fresh preview, preserving duplicates', async () => {
  const backup = await createBackup([entry, entry, entry], password)
  const current = []
  const vault = {
    list: async () => current,
    save: async item => {
      current.push(item)
      if (current.length === 2) throw Error('simulated lost response')
    },
  }
  const plan = await previewBackup(backup, password, current)
  await assert.rejects(restoreBackup(vault, plan), /1 条写入/)
  await assert.rejects(restoreBackup(vault, plan), /重新预览/)
  const retry = await previewBackup(backup, password, current)
  assert.equal(retry.duplicates, 2)
  assert.equal(await restoreBackup(vault, retry), 1)
  assert.equal(current.length, 3)
  const lost = await previewBackup(backup, password, [])
  await assert.rejects(restoreBackup({ list: async () => [], save: async () => {} }, lost), /完整核验/)
})

async function fresh(t) {
  const { server, env, db } = fixture()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const vault = new Vault('http://127.0.0.1:' + server.address().port)
  t.after(async () => {
    await vault.lock()
    server.close()
    db.close()
  })
  const master = crypto.randomUUID()
  await vault.setup('test@example.org', master, env.SETUP)
  await vault.unlock('test@example.org', master)
  return vault
}

test('restore into differently keyed vault, then merge without overwrites', async t => {
  const source = await fresh(t)
  const target = await fresh(t)
  for (const item of [
    entry,
    { type: 2, name: 'note', secureNote: { type: 0 }, notes: '隐私' },
    { type: 3, name: 'card', card: { number: 'test-only' } },
    { type: 4, name: 'identity', identity: { firstName: 'demo' } },
    { type: 5, name: 'key', sshKey: { privateKey: 'fixture' } },
  ]) await source.save(item)
  const original = await source.list()
  const backup = await createBackup(original, password)
  const plan = await previewBackup(backup, password, await target.list())
  assert.equal(plan.total, 5)
  assert.ok(plan.items.every(i => !i.key && !i.id))
  assert.equal(await restoreBackup(target, plan), 5)
  const restored = await target.list()
  assert.ok(restored.every(i => original.every(o => i.key !== o.key && i.id !== o.id)))
  assert.deepEqual(restored.find(i => i.type === 1).login, entry.login)
  await source.save({ ...entry, notes: 'different' })
  const more = await createBackup(await source.list(), password)
  const next = await previewBackup(more, password, restored)
  assert.equal(next.duplicates, 5)
  assert.equal(await restoreBackup(target, next), 1)
  assert.equal((await target.list()).length, 6)
  assert.equal(await restoreBackup(target, await previewBackup(more, password, await target.list())), 0)
})
