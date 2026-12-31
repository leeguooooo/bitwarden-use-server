import { totp } from '../ui/totp.js'
import { review } from '../ui/review.js'
import assert from 'node:assert/strict'
import test from 'node:test'
test('RFC 6238 time boundaries and URI handling', async () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
  const uri = 'otpauth://totp/demo?secret=' + secret + '&digits=8'
  assert.deepEqual(await totp(uri, 59000), { code: '94287082', expires: 60000 })
  assert.equal((await totp(secret, 59000)).code, '287082')
  assert.equal((await totp(uri, 1111111109000)).code, '07081804')
  assert.equal((await totp(uri, 20000000000000)).code, '65353130')
  await assert.rejects(totp('otpauth://hotp/x?secret=' + secret))
  await assert.rejects(totp(uri + '&period=0'))
  await assert.rejects(totp('secret://example'))
})
test('password review only returns IDs', () => {
  const items = ['short', 'short', 'a-longer-example'].map((password, id) => ({ id, login: { password } }))
  const report = review([...items, { id: 4, type: 2 }])
  assert.deepEqual([...report.reused], [0, 1])
  assert.deepEqual([...report.short], [0, 1])
})
test('review flags plain HTTP without visiting URLs, and understands card expiration months', () => {
  const items = [
    { id: 'unsafe', login: { uris: [{ uri: 'https://safe.example' }, { uri: 'HTTP://example.org' }] } },
    { id: 'safe', login: { uris: [{ uri: 'https://safe.example/http:' }, { uri: 'not a url' }] } },
    { id: 'dec', card: { expYear: '26', expMonth: '12' } },
    { id: 'jan', card: { expYear: '2027', expMonth: '01' } },
    { id: 'next', card: { expYear: 2027, expMonth: 2 } },
    { id: 'no', card: { expYear: '2026', expMonth: '00' } },
  ]
  const result = review(items, new Date(2027, 0, 31))
  assert.deepEqual([...result.alerts], ['unsafe', 'dec', 'jan'])
  assert.deepEqual([...result.http], ['unsafe'])
  assert.deepEqual([...result.expired], ['dec'])
  assert.deepEqual([...result.due], ['jan'])
  items[0].login.uris.pop()
  assert.deepEqual([...review(items, new Date(2027, 1, 1)).alerts], ['dec', 'jan', 'next'])
})

test('local review distinguishes duplicate records from reused secrets, attachments, different rules and folders', () => {
  const login = { username: 'sample', password: 'synthetic-secret', uris: [{uri:'https://example.org',match:3}] }
  const base = { type:1,name:'example',login,folderId:'a',favorite:false,notes:null,fields:[] }
  const items = [
    { ...base, id:'a', key:'one', object:'cipherDetails', edit:true, viewPassword:true },
    { ...base, id:'b', key:'two', fields:null },
    { ...base, id:'c', folderId:'b' },
    { ...base, id:'d', notes:'different' },
    { ...base, id:'e', login:{...login,uris:[{uri:'https://example.org',match:5}]} },
    { ...base, id:'f', attachments:[{}] },
    { ...base, id:'g', viewPassword:false },
    { ...base, id:'h', passwordHistory:[{password:'another'}] },
    { ...base, id:'i', login:{username:'test-fixture',password:'test-fixture'} },
    { ...base, id:'j', login:{password:'aaaaaaaaaaaaaaaa'} },
  ]
  const report = review(items)
  assert.deepEqual([...report.duplicate],['a','b'])
  assert.deepEqual([...report.predictable],['i','j'])
  assert.equal(report.reused.size,8)
  assert.deepEqual([...report.alerts],['a','b','i','j'])
  assert.equal(review(items.slice(1)).duplicate.size,0)
  for (const ids of Object.values(report)) for (const id of ids) assert.ok(items.some(item => item.id === id))
})

test('sign-in guides stay local, separate from alerts, deduplicated and sourced from fixed official hosts',async t=>{
  const {signInOptions}=await import('../ui/review.js')
  const network=t.mock.method(globalThis,'fetch',()=>{throw Error('network forbidden')})
  const row={id:'source',type:1,name:'Example',login:{
    password:'only-a-synthetic-value', username:'example-private',
    uris:[{uri:'https://github.com/login?next=private'},{uri:'https://GITHUB.com:443/other'},
      {uri:'https://accounts.google.com/login#private'}]}}
  const options=signInOptions(row)
  assert.equal(options.length,4)
  assert.deepEqual([...new Set(options.map(s=>new URL(s.url).hostname))],['docs.github.com','support.google.com'])
  assert.equal(review([row]).alerts.size,0)
  assert.doesNotMatch(JSON.stringify(options),/private|synthetic|next=/)
  row.login.totp='external-fixture'
  assert.deepEqual(signInOptions(row).map(s=>s.kind),['passkeyGuide','passkeyGuide'])
  row.login.fido2Credentials=[{}]
  assert.deepEqual(signInOptions(row),[])
  assert.equal(network.mock.callCount(),0)
})

test('site recommendations reject malformed, mismatched, disabled and protected entries',async()=>{
  const {signInOptions}=await import('../ui/review.js')
  const row={id:'x',type:1,login:{password:'example',uris:[{uri:'https://github.com'}]}}
  for(const patch of [{type:2},{reprompt:1},{viewPassword:false},{deletedDate:'today'},{organizationId:'x'}])
    assert.deepEqual(signInOptions({...row,...patch}),[])
  for (const uri of ['http://github.com','https://github.com.local','https://login.github.com','https://notgithub.com',
    'https://github.com@other.test','https://user@github.com','https://git%68ub.com','https://github.com:4433',
    'https:github.com','https://example.org/?service=https://github.com','https://github.com\\path']) {
    row.login.uris=[{uri}]
    assert.deepEqual(signInOptions(row),[])
  }
  for (const match of [4,5,'3',false]) {
    row.login.uris=[{uri:'https://github.com',match}]
    assert.deepEqual(signInOptions(row),[])
  }
  row.login.uris=['gitlab.com','dash.cloudflare.com','account.microsoft.com','www.dropbox.com'].map(host=>({uri:'https://'+host}))
  assert.deepEqual(signInOptions(row).map(o=>o.service).sort(),['Cloudflare','Dropbox','Dropbox','GitLab','GitLab','Microsoft'])
})

test('pattern warnings cover entire sequences and repeated blocks without substring guesses', () => {
  const passwords = [
    '1234567890','zyxwvutsrqpo','QwErTyUiOp','lkjhgfdsa','abcDabcDabcD','🐋日🐋日🐋日',
    'random-1234567890','abcDabcD','keyboard-abc','12345','abbabbabX','🦊'.repeat(12),
  ]
  const report = review(passwords.map((password,id)=>({type:1,id,login:{password}})))
  assert.deepEqual([...report.pattern],[0,1,2,3,4,5])
  assert.deepEqual([...report.predictable],[11])
  assert.deepEqual([...report.alerts],[0,1,2,3,4,5,11])
})

test('local history comparison is exact, restricted to visible personal logins and returns only IDs', () => {
  const old = 'synthetic-Past-201!'
  const current = {type:1,id:'current',login:{password:old}}
  const prior = {type:1,id:'prior',login:{password:'synthetic-Now-04!'},passwordHistory:[null,{password:old}]}
  const report = review([current,prior])
  assert.deepEqual([...report.historical],['current'])
  assert.deepEqual([...report.alerts],['current'])
  assert.equal(report.reused.size,0)
  for (const set of Object.values(report)) for (const id of set) assert.equal(id,'current')
  assert.equal(review([current]).historical.size,0)
  assert.equal(review([{...current,passwordHistory:prior.passwordHistory}]).historical.size,1)
  assert.equal(review([{...current,login:{password:old.toLowerCase()}},prior]).historical.size,0)
  for (const hidden of [{reprompt:1},{organizationId:'org'},{deletedDate:'past'},{viewPassword:false},{type:2}]) {
    assert.equal(review([current,{...prior,...hidden}]).historical.size,0)
    assert.equal(review([{...current,...hidden},prior]).historical.size,0)
  }
})
