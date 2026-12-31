import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { createBackup, previewBackup, restoreBackup, verifyBackup } from '../ui/backup.js'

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

test('folder paths round-trip exactly at the storage byte limit, including non-ASCII names', async t => {
  const name = '工作室/' + '界'.repeat(166) + '📚'
  assert.equal(Buffer.byteLength(name), 512)
  const source = await fresh(t)
  const target = await fresh(t)
  const folder = await source.storage().createFolder(name)
  await source.save({ ...entry, folderId: folder.id })
  const backup = await createBackup(await source.list(), password, source)
  assert.ok(!backup.includes(name))
  const plan = await previewBackup(backup, password, [], target)
  assert.equal(new Date(plan.createdAt).toISOString(), plan.createdAt)
  assert.equal(await restoreBackup(target, plan), 1)
  assert.equal((await target.storage().folders())[0].name, name)
  assert.equal((await previewBackup(backup, password, await target.list(), target)).duplicates, 1)
})

test('nonportable source paths stop export without disclosing their names or blocking unrelated restores', async () => {
  const item = { ...entry, folderId: 'source' }
  const unrelated = await createBackup([entry], password)
  for (const name of ['', '   ', ' private-path', 'private-path\u3000', '界'.repeat(171)]) {
    const vault = { storage: () => ({ folders: async () => [{id: 'source', name}] }) }
    await assert.rejects(createBackup([item], password, vault), error => {
      assert.match(error.message, /512/)
      assert.doesNotMatch(error.message, /private-path|界/)
      return true
    })
    const plan = await previewBackup(unrelated, password, [item], vault)
    assert.equal(plan.items.length, 1)
  }
})

test('version 1 backups with a space-padded folder fail before any restore', async () => {
  // Generated with f0e6ea6 and a synthetic account whose folder was " Work ".
  const legacy = '{"format":"bwu-backup","version":1,"salt":"5lOxCtnRr3anY9AwUM5wzw==","iv":"WAgQHE4+LU6XiAkz","ciphertext":"hKUDaL6OpNDeUCc9QhFZ7n8CdnD75rGOhmg1+opAXLnIRwIiY4oB2dvOYh69r8L1wz05QNoOFnioBxvpjasb++z4TDbLWXlsTUk9WzWds9YiNV0OhYJTVZCPpqWlrtkKoYuNwWf1vtr9zga6J7gN0yXp4NatNBr4z7eZtEwhydOWyw=="}'
  await assert.rejects(previewBackup(legacy, 'synthetic-only-backup', []), /文件夹名/)
})

test('cyclic references survive new IDs, repeated previews and independent copies without redirecting', async t => {
  const { structuredField, itemLinks, structure, linkKey } = await import('../ui/fields.js')
  const { duplicateItem } = await import('../ui/backup.js')
  const a = await fresh(t), b = await fresh(t)
  const first = await a.save({type:2,name:'Same',notes:'A',secureNote:{type:0}})
  const second = await a.save({type:2,name:'Same',notes:'B',secureNote:{type:0},
    fields:[structuredField('section','Billing'),structuredField('related',first.id)]})
  const original = (await a.list()).find(item => item.id === first.id)
  await a.save({...original,fields:[structuredField('related',second.id)]})
  const source = await a.list()
  const data = await createBackup(source,password,a)
  assert.ok(!data.includes(first.id) && !data.includes('Billing'))
  assert.equal((await previewBackup(data,password,source,a)).duplicates,2)
  const plan = await previewBackup(data,password,[],b)
  assert.equal(await restoreBackup(b,plan),2)
  const all = await b.list()
  assert.equal((await previewBackup(data,password,all,b)).duplicates,2)
  const one = all.find(i => i.notes === 'A')
  const two = all.find(i => i.notes === 'B')
  assert.notEqual(one.id,first.id)
  assert.equal(linkKey(one),first.id)
  assert.equal(structure(two.fields[0]).value,'Billing')
  assert.equal(itemLinks(all,one.id).get(structure(one.fields[0]).value),two)
  assert.equal(itemLinks(all,two.id).get(structure(two.fields[1]).value),one)
  const copyId = await duplicateItem(b,two,'Copy')
  const withCopy = await b.list()
  assert.equal(linkKey(withCopy.find(i=>i.id===copyId)),copyId)
  assert.equal(itemLinks(withCopy,one.id).get(second.id).id,two.id)
  const roundTrip = await createBackup(withCopy,password,b)
  assert.equal((await previewBackup(roundTrip,password,withCopy,b)).duplicates,3)
})

test('offline backup check validates all files and returns only counts and time',async t=>{
  t.mock.method(globalThis,'fetch',()=>assert.fail('unexpected network'))
  const files=[0,1,2,3,4].map(size=>({fileName:'same.bin',size}))
  const source={...entry,attachments:files}
  const storage={download:async(_,file)=>new Uint8Array(file.size).fill(9)}
  const backup=await createBackup([source,entry],password,{storage:()=>storage})
  const result=await verifyBackup(backup,password)
  assert.equal(new Date(result.createdAt).toISOString(),result.createdAt)
  assert.deepEqual(result,{createdAt:result.createdAt,total:2,attachments:5,bytes:10})
  await assert.rejects(verifyBackup(backup,password+'x'))
  await assert.rejects(verifyBackup(backup.slice(0,-3),password))
  await assert.rejects(restoreBackup({},result))
})
