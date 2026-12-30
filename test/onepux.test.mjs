import assert from 'node:assert/strict'
import { test } from 'node:test'
import { crc32, deflateRawSync } from 'node:zlib'
import { parseOnePux } from '../ui/onepux.js'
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
    const values=row.fields.filter(f=>!['1Password Category','1Password Tag','1Password Vault'].includes(f.name))
    assert.ok(values.every(f=>f.type===1))
    assert.deepEqual(values.map(f=>f.value),['sub','https://vault.example.org','example-'+row.name.slice(-3),
      'synthetic-'+row.name.slice(-3),'1700000000'])
  }
  assert.deepEqual(dataSet.skipped,{unsupported:2,attachments:1,passkeys:1})
  assert.equal(preview(dataSet,plan.items).duplicates,15)
})
