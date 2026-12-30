import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readImport, importPreview, maxImportBytes } from '../ui/migration.js'
import { migrate } from '../ui/tools.js'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'

const bytes = value => new TextEncoder().encode(value)
const sample = 'Title,URL,Username,Password,Notes,OTPAuth\r\n' +
  'Example,https://example.org,test,fixture-private,"first\nsecond",JBSWY3DPEHPK3PXP\r\n'

test('format sniffing does not trust filenames or metadata supplied by the export', async () => {
  const entry = { type: 2, name: 'Test', secureNote: {type:0} }
  const data = await readImport(bytes('\ufeff'+JSON.stringify({
    source: 'untrusted', skipped:{invalid:800}, items:[entry,entry,{...entry,attachments:[{}]}],
  })))
  const result = importPreview(data, [])
  assert.equal(result.source, 'Bitwarden JSON')
  assert.equal(result.items.length, 1)
  assert.equal(result.duplicates, 1)
  assert.deepEqual(result.reasons,{attachment:1})
  for (const file of [bytes('{"items":["secret-test"'), bytes('{"encrypted":true,"items":[]}'),
    bytes('secret-test'), Uint8Array.of(0xfe,0xff),bytes('PK\x03\x04secret-test'),new Uint8Array(maxImportBytes+1)])
    await assert.rejects(readImport(file), error => !error.message.includes('secret-test'))
})

test('Apple CSV preview, encrypted write and retry preserve notes, OTP, and the original entry', async t => {
  const {env,server,db}=fixture()
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  const v=new Vault('http://127.0.0.1:'+server.address().port)
  t.after(async()=>{await v.lock();server.close();db.close()})
  const email='import@example.org',password=crypto.randomUUID()
  await v.setup(email,password,env.SETUP)
  await v.unlock(email,password)
  const data=await readImport(bytes(sample+'Skip,https://invalid.test,user,,,\r\n'))
  const plan=importPreview(data,await v.list())
  assert.equal(plan.source,'Apple Passwords CSV')
  assert.equal(plan.unsupported,1)
  assert.equal((await v.list()).length,0)
  assert.equal(await migrate(v,plan),1)
  assert.equal(await migrate(v,plan),0)
  const current=await v.list()
  assert.equal(current[0].notes,'first\nsecond')
  assert.equal(current[0].login.totp,'JBSWY3DPEHPK3PXP')
  assert.equal(current[0].login.password,'fixture-private')
  assert.equal(importPreview(data,current).duplicates,1)
  const changed=await readImport(bytes(sample.replace('fixture-private','changed')))
  assert.equal(importPreview(changed,current).items.length,1)
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM entries').all()),/fixture-private|JBSWY3DPEHPK3PXP|first/)
})
