import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { duplicateItem } from '../ui/backup.js'

test('clone creates fresh item and file keys, copies the matching revision and never edits the source', async t => {
  const { db, env, server } = fixture()
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const vault = new Vault('http://127.0.0.1:' + server.address().port)
  t.after(async () => { await vault.lock(); server.close(); db.close() })
  const email = 'synthetic@example.org'
  const pass = crypto.randomUUID()
  await vault.setup(email,pass,env.SETUP)
  await vault.unlock(email,pass)
  const store = vault.storage()
  const { id:folderId } = await store.createFolder('demo')
  const old = await vault.save({name:'site',type:1,folderId,login:{password:'sample',uris:[{uri:'https://example.org',match:3}]},
    fields:[{name:'field',value:'value',type:1}],passwordHistory:[{password:'before',lastUsedDate:new Date(0).toISOString()}]})
  await store.upload(old,new File(['one'],'first'))
  await assert.rejects(duplicateItem(vault,old,'stale'))
  const [source] = await vault.list()
  const id = await duplicateItem(vault,source,'copy')
  const after = await vault.list()
  assert.deepEqual(after.find(i => i.id===old.id),source)
  const copy = after.find(i => i.id===id)
  assert.notEqual(copy.key,source.key)
  assert.notEqual(copy.attachments[0].id,source.attachments[0].id)
  assert.equal(copy.folderId,source.folderId)
  assert.deepEqual(copy.login,source.login)
  assert.deepEqual(copy.fields,source.fields)
  assert.deepEqual(copy.passwordHistory,source.passwordHistory)
  assert.equal(new TextDecoder().decode(await store.download(copy,copy.attachments[0])),'one')
  assert.equal(db.prepare('select count(distinct data) n from files').get().n, 2)
  await assert.rejects(duplicateItem(vault,{...source,login:{fido2Credentials:[{}]}},'unsupported'))
})
