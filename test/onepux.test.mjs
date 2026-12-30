import assert from 'node:assert/strict'
import { test } from 'node:test'
import { crc32, deflateRawSync } from 'node:zlib'
import { parseOnePux } from '../ui/onepux.js'
import { documentFor } from '../ui/import-documents.js'
import { preview } from '../ui/tools.js'

// Synthetic ZIP writer independent of the parser; zlib never ships in the UI.
function zip(parts) {
  let offset = 0
  const local = [],
    directory = []
  for (const [name, body, method = 0, opt = {}] of parts) {
    const src = Buffer.from(body),
      raw = Buffer.from(name)
    const encoded = method === 8 ? deflateRawSync(src) : src
    const flags = opt.flags ?? 0x800
    const descriptor = flags & 8
    const values = Buffer.alloc(12)
    values.writeUInt32LE(opt.crc ?? crc32(src))
    values.writeUInt32LE(encoded.length, 4)
    values.writeUInt32LE(opt.size ?? src.length, 8)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(flags, 6)
    header.writeUInt16LE(method, 8)
    if (!descriptor) values.copy(header, 14)
    header.writeUInt16LE(raw.length, 26)
    const index = Buffer.alloc(46)
    index.writeUInt32LE(0x02014b50)
    header.copy(index, 6, 4, 14)
    values.copy(index, 16)
    index.writeUInt16LE(raw.length, 28)
    index.writeUInt32LE(offset, 42)
    const trailer = descriptor ? Buffer.concat([Buffer.from([0x50, 0x4b, 7, 8]), values]) : Buffer.alloc(0)
    const section = Buffer.concat([header, raw, encoded, trailer])
    local.push(section)
    directory.push(index, raw)
    offset += section.length
  }
  const table = Buffer.concat(directory)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50)
  eocd.writeUInt16LE(parts.length, 8)
  eocd.writeUInt16LE(parts.length, 10)
  eocd.writeUInt32LE(table.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, table, eocd])
}

const attrs = [
  'export.attributes',
  JSON.stringify({ version: 3, createdAt: 1700000000, description: '1Password Unencrypted Export' }),
]
function data(items, method = 8, opts = {}) {
  return [
    'export.data',
    JSON.stringify({ accounts: [{ vaults: [{ attrs: { name: 'Private' }, items }] }] }),
    method,
    opts,
  ]
}
function item(code, details = {}, title = 'Example') {
  return {
    categoryUuid: code,
    favIndex: 1,
    state: 'active',
    overview: { title, tags: ['work', 'a/b'] },
    details,
  }
}
const login = item('001', {
  notesPlain: 'line\n**markdown**',
  loginFields: [
    { designation: 'password', fieldType: 'P', value: 'synthetic' },
    { designation: 'username', fieldType: 'E', value: 'person@example.test' },
    { name: 'second', fieldType: 'P', value: 'extra' },
  ],
  sections: [
    {
      title: '安全',
      fields: [
        { title: '动态', value: { totp: 'otpauth://totp/test?secret=TEST' } },
        { title: 'pin', value: { concealed: '0000' } },
        { title: '辅助网址', value: { url: 'https://other.test' } },
      ],
    },
  ],
  passwordHistory: [{ time: 1700000000, value: 'before' }],
})
login.overview.url = 'https://example.test'
login.overview.urls = [
  { label: '', url: 'https://example.test' },
  { label: 'office', url: 'https://work.example.test' },
]

test('Store, Deflate and streaming descriptor preserve login data without granting alternate custom URLs', async () => {
  for (const [method, flags] of [
    [0, 0],
    [8, 0x800],
    [8, 0x808],
  ]) {
    const bytes = zip([
      attrs,
      data([login], method, { flags }),
      ['files/', ''],
      ['files/icon_📎', 'fixture', 8],
    ])
    const result = await parseOnePux(bytes)
    assert.equal(result.source, '1Password 1PUX')
    assert.deepEqual(result.skipped, {})
    const plan = preview(result, [])
    assert.equal(plan.unsupported, 0)
    const [entry] = plan.items
    assert.equal(entry.favorite, true)
    assert.equal(entry.notes, login.details.notesPlain)
    assert.equal(entry.login.username, 'person@example.test')
    assert.equal(entry.login.password, 'synthetic')
    assert.equal(entry.login.totp, 'otpauth://totp/test?secret=TEST')
    assert.deepEqual(
      entry.login.uris.map((u) => u.uri),
      ['https://example.test', 'https://work.example.test'],
    )
    const heading = entry.fields.findIndex(f => f.name === 'KeyTomo Section')
    assert.ok(heading >= 0)
    assert.equal(entry.fields[heading].value, 'kt:v1:安全')
    const prior = structuredClone(entry)
    prior.fields.splice(heading, 1)
    assert.equal(preview(result, [prior]).duplicates, 1)
    prior.fields.find(f => f.name === '安全 / pin').value = 'changed'
    assert.equal(preview(result, [prior]).duplicates, 0)
    assert.ok(entry.fields.some((f) => f.name === '安全 / pin' && f.type === 1 && f.value === '0000'))
    assert.ok(entry.fields.some((f) => f.value === 'extra' && f.type === 1))
    assert.ok(entry.fields.some((f) => f.value === 'https://other.test'))
    assert.deepEqual(
      entry.fields.filter((f) => f.name === '1Password Tag').map((f) => f.value),
      ['work', 'a/b'],
    )
    assert.ok(entry.fields.some((f) => f.value === 'Private'))
    assert.ok(entry.fields.some((f) => f.value === 'Login'))
    assert.deepEqual(entry.passwordHistory, [
      { password: 'before', lastUsedDate: '2023-11-14T22:13:20.000Z' },
    ])
  }
})
test('map personal types and preserve unmapped supported values as fields', async () => {
  const sections = (fields) => ({ sections: [{ fields }] })
  const all = [
    item(
      '002',
      sections([
        { id: 'ccnum', value: { creditCardNumber: 'fake' } },
        { id: 'expiry', value: { monthYear: 203011 } },
        { id: 'cvv', value: { concealed: '000' } },
      ]),
    ),
    item('003', { notesPlain: 'note' }),
    item(
      '004',
      sections([
        { id: 'firstname', value: { string: 'Test' } },
        { id: 'email', value: { email: { email_address: 'a@example.org' } } },
        { id: 'address', value: { address: { city: 'Kyoto', zip: '123' } } },
      ]),
    ),
    item('005', { password: 'test-only' }),
    item(
      '114',
      sections([
        { value: { sshKey: { privateKey: 'fixture', metadata: { publicKey: 'demo', fingerprint: 'fp' } } } },
      ]),
    ),
  ]
  const result = await parseOnePux(zip([data(all), attrs]))
  const plan = preview(result, [])
  assert.deepEqual(
    plan.items.map((x) => x.type),
    [3, 2, 4, 1, 5],
  )
  const [card, note, person, pass, key] = plan.items
  assert.deepEqual(card.card, { number: 'fake', expYear: '2030', expMonth: '11', code: '000' })
  assert.equal(note.notes, 'note')
  assert.deepEqual(person.identity, {
    firstName: 'Test',
    email: 'a@example.org',
    city: 'Kyoto',
    postalCode: '123',
  })
  assert.equal(pass.login.password, 'test-only')
  assert.equal(key.sshKey.privateKey, 'fixture')
})
test('skip whole unsupported, archived, attached, passkey and malformed records', async () => {
  const details = (val) => item('001', { password: 'synthetic', sections: [{ fields: [{ value: val }] }] })
  const result = await parseOnePux(
    zip([
      attrs,
      data([
        { ...login, state: 'archived' },
        item('100'),
        details({ newField: 'unknown' }),
        item('003', { documentAttributes: { fileName: 'example' } }),
        item('006'),
        details({ file: { path: 'demo' } }),
        details({ passkey: {} }),
        { ...login, details: { passkeys: [{}] } },
        null,
        item('001', { loginFields: 'unexpected' }),
        item('003', { notesPlain: 42 }),
        item('003', { notesPlain: 'good' }),
      ]),
    ]),
  )
  assert.equal(result.items.length, 1)
  assert.deepEqual(result.skipped, { unsupported: 3, attachments: 3, passkeys: 2, invalid: 3 })
})
test('reject corrupt, mismatched, oversized, encrypted, duplicate or ambiguous archives with sanitized errors', async () => {
  const d = data([login])
  const original = zip([attrs, d])
  const mismatched = Buffer.from(original)
  mismatched[30] ^= 1
  const damaged = Buffer.from(original)
  damaged[48] ^= 1
  const malformed = [
    damaged,
    mismatched,
    original.subarray(0, -1),
    Buffer.from('1PUX'),
    zip([attrs]),
    zip([attrs, d, attrs]),
    zip([attrs, d, ['files/../export.data', 'x']]),
    zip([attrs, d, ['files/x', 'xyz', 8, { crc: 0 }]]),
    zip([attrs, d, ['files/x', '', 0, { flags: 1 }]]),
    zip([attrs, d, ['files/x', '', 99]]),
    zip([attrs, d, ['files/X', ''], ['files/x', '']]),
    zip([attrs, data([login], 8, { size: 1 })]),
    zip([attrs, data([], 8, { size: 17 * 1024 * 1024 })]),
    zip([attrs, ['export.data', '{"secrets":"do-not-report" BROKEN']]),
    zip([['export.attributes', '{"version":4}'], d]),
    zip([attrs, ['export.data', '{}']]),
  ]
  for (const bytes of malformed)
    await assert.rejects(parseOnePux(bytes), { message: 'Invalid or unsupported 1PUX archive' })
})

test('structured categories import as hidden secure-note fields, never autofill or partial entries', async () => {
  const codes = Array.from({length:16},(_,i)=>String(i+100)).filter(code=>code!=='114')
  const records=codes.map(code=>({
    ...item(code,{notesPlain:'note',sections:[{title:'Details',fields:[
      {title:'Name',value:{string:'example-'+code}},
      {title:'Value',value:{concealed:'synthetic-'+code}},
      {title:'Date',value:{date:1700000000}},
    ]}]},'Record '+code),
    overview:{title:'Record '+code,subtitle:'sub',url:'https://vault.example.org',tags:['tag']},
  }))
  const dataSet=await parseOnePux(zip([data([...records,
    item('112',{sections:[{fields:[{value:{unknown:'future'}}]}]}),
    item('102',{documentAttributes:{fileName:'not-included'}}),
    item('115',{passkeys:[{}]}),
    item('999',{notesPlain:'unsupported'}),
  ]),attrs]))
  const plan=preview(dataSet,[])
  assert.equal(plan.items.length,15)
  assert.equal(new Set(plan.items.map(i=>i.fields.find(f=>f.name==='1Password Category').value)).size,15)
  for(const row of plan.items) {
    assert.equal(row.type,2)
    assert.equal(row.login,undefined)
    assert.equal(row.notes,'note')
    assert.deepEqual(row.fields.filter(f => f.name === 'KeyTomo Section'),
      [{type:0, name:'KeyTomo Section', value:'kt:v1:Details'}])
    const values=row.fields.filter(f=>!['1Password Category','1Password Tag','1Password Vault','KeyTomo Section'].includes(f.name))
    assert.ok(values.every(f=>f.type===1))
    assert.deepEqual(values.map(f=>f.value),['sub','https://vault.example.org','example-'+row.name.slice(-3),
      'synthetic-'+row.name.slice(-3),'1700000000'])
  }
  assert.deepEqual(dataSet.skipped,{unsupported:2,attachments:1,passkeys:1})
  assert.equal(preview(dataSet,plan.items).duplicates,15)
})

function doc(documentId, fileName, decryptedSize, details = {}) {
  return item('006', { documentAttributes: { documentId, fileName, decryptedSize }, ...details }, 'My document')
}

test('006 documents preserve metadata and independent binary data in arbitrary ZIP order', async () => {
  const name = '書類___📎 01.bin'
  const content = Buffer.from([0, 1, 0xff, 0x80, 0, 0, 33])
  const record = doc('abc123', name, content.length, {
    notesPlain: 'line one\n**summary**',
    sections: [{ fields: [{ title: 'Reference', value: { string: 'synthetic' } }] }],
  })
  for (const [method, flags] of [[0, 0x800], [8, 0x800], [8, 0x808]]) {
    const bytes = zip([
      ['files/abc123___' + name, content, method, { flags }],
      data([login, record, doc('empty', 'empty.txt', 0)]),
      ['files/empty___empty.txt', ''],
      attrs,
    ])
    const result = await parseOnePux(bytes)
    bytes.fill(0)
    assert.deepEqual(result.skipped, {})
    assert.equal(result.items.length, 3)
    const [other, entry, empty] = result.items
    assert.equal(documentFor(other), undefined)
    assert.equal(entry.type, 2)
    assert.deepEqual(entry.secureNote, { type: 0 })
    assert.equal(entry.name, record.overview.title)
    assert.equal(entry.notes, record.details.notesPlain)
    assert.equal(entry.favorite, true)
    assert.deepEqual(entry.fields, [
      { type: 0, name: '1Password Vault', value: 'Private' },
      { type: 0, name: '1Password Category', value: 'Document' },
      { type: 0, name: '1Password Tag', value: 'work' },
      { type: 0, name: '1Password Tag', value: 'a/b' },
      { type: 1, name: 'Reference', value: 'synthetic' },
    ])
    assert.deepEqual(documentFor(entry), { name, bytes: Uint8Array.from(content) })
    assert.deepEqual(documentFor(empty), { name: 'empty.txt', bytes: new Uint8Array() })
    assert.equal(documentFor(structuredClone(entry)), undefined)
    assert.ok(!JSON.stringify(entry).includes(name))
    assert.equal(entry.attachments, undefined)
  }
})

test('strict 006 matching skips incomplete, unsafe or misbound records without creating empty notes', async () => {
  const body = 'abc'
  const invalid = [
    { fileName: 'A.txt' }, { fileName: 'a.txt ' }, { fileName: ' a.txt' }, { fileName: '.hidden' },
    { fileName: 'file\u202e.txt' }, { fileName: 'file\u007f.txt' }, { fileName: 'a/b.txt' },
    { fileName: 'a\\b.txt' }, { fileName: 'x:stream' }, { fileName: '界'.repeat(86) },
    { fileName: '' }, { fileName: 123 }, { documentId: '' }, { documentId: '../id' },
    { documentId: 'id___nested' }, { decryptedSize: -1 }, { decryptedSize: '3' }, { decryptedSize: 4 },
    { decryptedSize: null }, { decryptedSize: 3.2 }, { future: 'unknown' },
  ]
  const items = invalid.map((patch, i) => doc('bad' + i, 'a.txt', body.length, {
    documentAttributes: { documentId: 'bad' + i, fileName: 'a.txt', decryptedSize: body.length, ...patch },
  }))
  const files = invalid.map((patch, i) => {
    const name = typeof patch.fileName === 'string' && !/[\\/:]/.test(patch.fileName) && patch.fileName !== 'A.txt'
      ? patch.fileName : 'a.txt'
    return ['files/bad' + i + '___' + name, body]
  })
  const result = await parseOnePux(zip([
    attrs, ...files,
    data([...items, doc('missing', 'a.txt', 3), doc('composed', 'é.txt', 3), login]),
    ['files/composed___e\u0301.txt', body],
  ]))
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].type, 1)
  assert.deepEqual(result.skipped, { attachments: invalid.length + 2 })
})

test('only an independent 006 binary may accompany a note; secondary files and passkeys skip the item', async () => {
  const records = [
    doc('first', 'f', 1, { attachments: [{}] }),
    doc('second', 'f', 1, { passkeys: [{}] }),
    doc('third', 'f', 1, { sections: [{ fields: [{ value: { document: { fileName: 'f' } } }] }] }),
    { ...doc('fourth', 'f', 1), categoryUuid: '003' },
    { ...doc('fifth', 'f', 1), state: 'archived' },
    { ...doc('sixth', 'f', 1), file: { path: 'f' } },
  ]
  const result = await parseOnePux(zip([
    data(records), attrs, ...records.map(row => ['files/' + row.details.documentAttributes.documentId + '___f', 'x']),
  ]))
  assert.deepEqual(result.items, [])
  assert.deepEqual(result.skipped, { attachments: 4, passkeys: 1, unsupported: 1 })
})

test('only unique document references and unique archive IDs are accepted, up to 1 MiB inclusive', async () => {
  const limit = 1024 * 1024
  const bytes = Buffer.alloc(limit, 123)
  const repeated = Array.from({ length: 64 }, () => doc('shared', 'file.bin', limit))
  const result = await parseOnePux(zip([
    attrs,
    data([...repeated, doc('ambiguous', 'a', 1), doc('exact', 'ok.bin', limit), doc('over', 'x', limit + 1)]),
    ['files/shared___file.bin', bytes, 8], ['files/ambiguous___a', 'A'], ['files/ambiguous___b', 'B'],
    ['files/exact___ok.bin', bytes, 8], ['files/over___x', Buffer.alloc(limit + 1), 8],
  ]))
  assert.deepEqual(result.skipped, { attachments: repeated.length + 2 })
  assert.equal(result.items.length, 1)
  const file = documentFor(result.items[0])
  assert.equal(file.name, 'ok.bin')
  assert.equal(file.bytes.length, limit)
  assert.ok(file.bytes.every(byte => byte === 123))
})

test('document corruption and invalid ZIP paths remain fatal even when documents are skipped', async () => {
  const records = data([doc('test', 'file.bin', 3)])
  const name = 'files/test___file.bin'
  for (const file of [
    [name, 'abc', 0, { crc: 0 }],
    [name, 'abc', 8, { flags: 0x808, crc: 0 }],
    [name, 'abc', 8, { size: 4 }],
    ['files/unused___other', 'not-imported', 8, { crc: 0 }],
    ['files/../test___file.bin', 'abc'],
    ['\ufeff' + name, 'abc'],
  ]) {
    await assert.rejects(parseOnePux(zip([attrs, file, records])), {
      message: 'Invalid or unsupported 1PUX archive',
    })
  }
})

test('document migration keeps same-name different bytes and reconciles a lost create response',async t=>{
  const {fixture}=await import('./local.mjs')
  const {Vault}=await import('../ui/client.js')
  const {compareDocuments,migrate}=await import('../ui/tools.js')
  const {db,server,env}=fixture()
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const v=new Vault('http://127.0.0.1:'+server.address().port)
  t.after(async()=>{await v.lock();server.close();db.close()})
  const email='document@example.org', password=crypto.randomUUID()
  await v.setup(email,password,env.SETUP)
  await v.unlock(email,password)
  const make=async content=>{
    const fileName='example.bin'
    const archive=zip([attrs,data([doc('example',fileName,content.length)]),['files/example___'+fileName,content,8]])
    const parsed=await parseOnePux(archive)
    archive.fill(0)
    const rows=await v.list()
    return compareDocuments(v,preview(parsed,rows),rows)
  }
  const body=Buffer.from([0,1,2,3,255])
  const plan=await make(body)
  assert.equal(plan.documents,1)
  assert.equal(plan.documentBytes,5)
  assert.equal((await v.list()).length,0)
  assert.equal(await migrate(v,plan),1)
  assert.equal(await migrate(v,plan),0)
  const again=await make(body)
  assert.equal(again.duplicates,1)
  assert.equal(again.items.length,0)
  const second=Buffer.from([0,1,2,4,255])
  const next=await make(second)
  assert.equal(next.documents,1)
  const create=v.saveDocument.bind(v)
  v.saveDocument=async(...args)=>{ await create(...args); throw Error('simulated response loss') }
  await assert.rejects(migrate(v,next),/已确认导入 0 条/)
  v.saveDocument=create
  assert.equal((await make(second)).duplicates,1)
  const items=await v.list()
  assert.equal(items.length,2)
  const actual=[]
  for(const item of items) {
    assert.equal(item.attachments.length,1)
    assert.equal(item.attachments[0].fileName,'example.bin')
    actual.push(Buffer.from(await v.storage().download(item,item.attachments[0])).toString('hex'))
  }
  assert.deepEqual(actual.sort(),[body.toString('hex'),second.toString('hex')].sort())
  assert.doesNotMatch(JSON.stringify(db.prepare('select * from files').all()),/example\.bin/)
})

test('1PUX sections respect field limits and never interpret imported values as item links', async () => {
  const create = async sections => (await parseOnePux(zip([data([
    item('001',{password:'synthetic', sections}),
  ]),attrs]))).items[0]
  const one = { title:'Info', fields:[{title:'A',value:{string:'1'}}] }
  const two = { title:'Next', fields:[{title:'B',value:{concealed:'2'}}] }
  const grouped = await create([one,two])
  assert.deepEqual(grouped.fields.slice(-4).map(f=>f.name),
    ['KeyTomo Section','Info / A','KeyTomo Section','Next / B'])
  for (const title of ['', 'x'.repeat(121), 'bad\nheading']) {
    const flat = await create([one,{...two,title}])
    assert.equal(flat.fields.some(f=>f.name==='KeyTomo Section'),false)
    assert.equal(flat.fields.at(-1).value,'2')
  }
  const raw = await create([{fields:[{title:'KeyTomo Related', value:{string:'kt:v1:'+crypto.randomUUID()}}]}])
  assert.equal(raw.fields.at(-1).type,1)
  const count = 512 - grouped.fields.length + 4
  const full = await create([{...one, fields:Array(count).fill(one.fields[0])}])
  assert.equal(full.fields.length,512)
  assert.equal(full.fields.some(f=>f.name==='KeyTomo Section'),false)
})

const fileField=(documentId,fileName='proof.bin',extra={})=>({
  title:'Receipt',value:{file:{documentId,fileName,...extra}},
})
const withFiles=(fields,category='001')=>item(category,{
  ...(category==='001'?{password:'synthetic-only'}:{notesPlain:'synthetic-note'}),
  sections:[{title:'Files',fields}],
},'Synthetic')
test('section files are linked by exact unique ID, not name, order, icon or file category',async()=>{
  const {attachmentsFor}=await import('../ui/import-documents.js')
  const source=zip([attrs,['files/b___proof.bin','bbb',8],data([
    withFiles([fileField('a'),fileField('b','proof.bin',{decryptedSize:3})]),
    withFiles([fileField('c','empty')],'003'),
    doc('d','main',1,{sections:[{fields:[fileField('e')]}]}),
  ]),['files/d___main','x'],['files/c___empty',''],['files/e___proof.bin','extra'],
    ['files/a___proof.bin','aaa'],['files/icon___proof.bin','unrelated']])
  const parsed=await parseOnePux(source)
  source.fill(0)
  assert.deepEqual(parsed.skipped,{})
  const plan=preview(parsed,[])
  assert.equal(plan.items.length,3)
  const [login,note,document]=plan.items
  assert.equal(login.login.password,'synthetic-only')
  assert.equal(login.fields.filter(f=>f.name==='Files / Receipt' && f.type===1).length,2)
  assert.deepEqual(attachmentsFor(login).map(f=>Buffer.from(f.bytes).toString()),['aaa','bbb'])
  assert.equal(attachmentsFor(note)[0].bytes.length,0)
  assert.equal(documentFor(document).name,'main')
  assert.equal(attachmentsFor(document)[0].name,'proof.bin')
  assert.deepEqual(attachmentsFor(structuredClone(login)),[])
  assert.doesNotMatch(JSON.stringify(plan),/aaa|bbb|unrelated/)
})
test('missing, mismatched, shared and ambiguous attachments skip the whole item without stealing another file',async()=>{
  const bad=[
    withFiles([fileField('a'),fileField('missing')]),
    withFiles([fileField('b','wrong')]),
    withFiles([fileField('c','proof.bin',{decryptedSize:9})]),
    withFiles([fileField('d')]),doc('d','proof.bin',1),
    withFiles([fileField('e'),fileField('e')]),
    withFiles([fileField('f')]),
    withFiles([{value:{...fileField('g').value,concealed:'nested'}}]),
    withFiles([fileField('h','proof.bin',{unknown:'ignore'})]),
    withFiles([fileField('i','proof.bin',{decryptedSize:null})]),
  ]
  const passkey=withFiles([fileField('j')])
  passkey.details.passkeys=[{}]
  const parsed=await parseOnePux(zip([attrs,data([...bad,passkey,item('003',{notesPlain:'safe'})]),
    ...[...'abcdefghij'].map(id=>['files/'+id+'___proof.bin','x']),['files/f___ambiguous','z']]))
  assert.deepEqual(parsed.skipped,{attachments:bad.length,passkeys:1})
  assert.equal(parsed.items.length,1)
  assert.equal(parsed.items[0].notes,'safe')
})
test('attached login migration is atomic, reconciles a lost reply, and distinguishes same-name payloads',async t=>{
  const {fixture}=await import('./local.mjs')
  const {Vault}=await import('../ui/client.js')
  const {compareDocuments,migrate}=await import('../ui/tools.js')
  const {attachmentsFor}=await import('../ui/import-documents.js')
  const {db,server,env}=fixture()
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const v=new Vault('http://127.0.0.1:'+server.address().port)
  t.after(async()=>{await v.lock();server.close();db.close()})
  const email='files@example.test',password=crypto.randomUUID()
  await v.setup(email,password,env.SETUP)
  await v.unlock(email,password)
  const build=async(a='AAA',b='BBB')=>{
    const parsed=await parseOnePux(zip([attrs,data([item('003',{notesPlain:'first'}),withFiles([fileField('a'),fileField('b')])]),
      ['files/b___proof.bin',b],['files/a___proof.bin',a]]))
    const rows=await v.list()
    return compareDocuments(v,preview(parsed,rows),rows)
  }
  const plan=await build()
  assert.equal(plan.attached,2)
  assert.equal(plan.attachedBytes,6)
  assert.equal(plan.documents,0)
  const request=v.request.bind(v)
  v.request=async(path,...args)=>{
    if (path==='/v1/attachment-sets') throw Error('legacy')
    return request(path,...args)
  }
  await assert.rejects(migrate(v,plan),/升级服务端/)
  assert.equal((await v.list()).length,0)
  v.request=request
  const bad=await build()
  attachmentsFor(bad.items[1])[0].bytes.fill(0)
  await assert.rejects(migrate(v,bad),/重新预览/)
  await assert.rejects(migrate(v,structuredClone(plan)),/重新预览/)
  assert.equal((await v.list()).length,0)
  const save=v.saveWithFiles.bind(v)
  v.saveWithFiles=async(...args)=>{await save(...args);throw Error('lost reply')}
  await assert.rejects(migrate(v,plan),/已确认导入 1 条/)
  v.saveWithFiles=save
  assert.equal((await build('BBB','AAA')).duplicates,2)
  assert.equal(await migrate(v,await build('AAA','AAA')),1)
  assert.equal((await build('AAA','AAA')).duplicates,2)
  const all=await v.list()
  assert.equal(all.length,3)
  assert.equal(all.filter(i=>i.attachments.length===2).length,2)
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM files').all()),/proof[.]bin/)
  const stale=await build('AAA','CCC')
  await v.lock()
  await v.unlock(email,password)
  await assert.rejects(migrate(v,stale),/重新预览/)
})
