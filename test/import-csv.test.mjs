import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCsv } from '../ui/import-csv.js'
import { preview, matches } from '../ui/tools.js'

const apple = 'Title,URL,Username,Password,Notes,OTPAuth'
const one = 'Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes'
const chrome = 'name,url,username,password,note'
const firefox =
  '"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"'
const otp = 'otpauth://totp/Example?secret=JBSWY3DPEHPK3PXP&issuer=Example'

test('Apple Passwords preserves BOM-free values, escaped quotes, CRLF, line breaks and OTPAuth', () => {
  const result = parseCsv(
    '\uFEFF' +
      apple +
      ',Group\r\n"Example, ""🪴""",https://example.test,alex,"  a, b""c  ","first\r\nsecond\nthird",' +
      otp +
      ',My devices\r\n',
  )
  assert.equal(result.source, 'Apple Passwords')
  assert.deepEqual(result.skipped, {})
  assert.deepEqual(result.items, [
    {
      name: 'Example, "🪴"',
      type: 1,
      favorite: false,
      notes: 'first\r\nsecond\nthird',
      login: {
        username: 'alex',
        password: '  a, b"c  ',
        totp: otp,
        uris: [{ uri: 'https://example.test', match: 1 }],
      },
      fields: [{ type: 0, name: 'Group', value: 'My devices' }],
    },
  ])
  assert.equal(preview(result, []).items.length, 1)
  assert.equal(
    parseCsv('Title,Url,Username,Password\rExample,https://example.test,test,example').source,
    'Apple Passwords',
  )
})

test('1Password modern + legacy, tags, category, favorites, notes, password-only entry and archive boundary', () => {
  const csv =
    one +
    ',Category\n' +
    'Work,https://example.test/,person,=not-a-formula,' +
    otp +
    ',true,false,"work,travel","a ""quote""",Login\n' +
    'Offline,,,1234,,0,0,,,Password\n' +
    'Previous,https://old.example.test/,alex,old,,0,1,old,history,Login'
  const data = parseCsv(csv)
  assert.equal(data.source, '1Password')
  assert.equal(data.items[0].favorite, true)
  assert.equal(data.items[0].login.password, '=not-a-formula')
  assert.equal(data.items[0].login.totp, otp)
  assert.equal(data.items[0].notes, 'a "quote"')
  assert.deepEqual(data.items[0].fields, [
    { type: 0, name: 'Category', value: 'Login' },
    { type: 0, name: 'Tags', value: 'work,travel' },
  ])
  assert.deepEqual(data.items[1].login.uris, [])
  assert.deepEqual(data.skipped, { unsupported: 1 })
  assert.equal(preview(data, []).items.length, 2)
  assert.equal(parseCsv('title,notes,username,password,url\nx,n,u,p,https://x.test').source, '1Password')
})

test('Chrome and Edge share a format; duplicate filtering remains the job of preview', () => {
  const line = 'Demo,https://example.test/login,alex,p@ss,Important'
  const data = parseCsv(chrome + '\n' + line + '\n' + line + '\n\n')
  assert.equal(data.source, 'Chrome / Edge')
  assert.equal(data.items.length, 2)
  assert.equal(data.items[0].notes, 'Important')
  assert.equal(preview(data, []).duplicates, 1)
  const edge = parseCsv('name,url,username,password\n,https://test.example/,someone,secret')
  assert.equal(edge.items[0].name, 'test.example')
  assert.equal(matches(edge.items[0], 'https://test.example/'), true)
  const android = parseCsv('name,url,username,password\nApp,android://hash@com.example.test/,u,p')
  assert.equal(android.items[0].login.uris[0].match, 5)
})

test('Firefox metadata retained without treating a GUID as a local ID or broadening realm constraints', () => {
  const data = parseCsv(
    firefox +
      '\n"https://example.test","dev","secret","realm","https://example.test","{fake}","1700000000000","1700000000001","1700000000002"',
  )
  assert.equal(data.source, 'Firefox')
  const [item] = preview(data, []).items
  assert.equal(item.name, 'example.test')
  assert.equal(item.id, undefined)
  assert.equal(matches(item, 'https://example.test'), false)
  assert.deepEqual(
    item.fields.map((f) => f.value),
    ['{fake}', 'realm', 'https://example.test', '1700000000000', '1700000000001', '1700000000002'],
  )
})

test('rows with unsupported or unrepresentable data are counted once, never partially imported', () => {
  const data = parseCsv(
    chrome +
      ',Passkey,Attachment,Other\n' +
      [
        'ok,https://example.test,u,p,,,,',
        'p,https://example.test,u,p,,passkey,,',
        'a,https://example.test,u,p,,,file,',
        'u,https://example.test,u,p,,,,unknown',
        'x,javascript:alert(1),u,p,,,,',
        'x,https://u:p@example.test,u,p,,,,',
        'x,https://example.test,u,,,,,',
      ].join('\n'),
  )
  assert.deepEqual(data.skipped, { passkeys: 1, attachments: 1, unsupported: 2, invalid: 2 })
  assert.equal(data.items.length, 1)
  assert.equal(data.items[0].name, 'ok')
  const wrongOtp = parseCsv(apple + '\nDemo,https://demo.test/,u,p,,otpauth://hotp/abc?secret=ABC')
  assert.deepEqual(wrongOtp.skipped, { unsupported: 1 })
})

test('malformed CSV rejects the entire file without including input in the error', () => {
  for (const text of [
    null,
    '',
    '\uFEFF',
    'name,url,password',
    'username,password,url,name,Name',
    'title,name,url,password,username',
    chrome + ',notes',
    chrome + '\nname,https://example.test,u,"secret',
    chrome + '\nname,https://example.test,u,"secret" trailing,',
    chrome + '\nname,https://example.test,u,se"cret,',
    chrome + '\nname,https://example.test,u,secret,\nshort,secret',
    chrome + '\nname,https://example.test,u,secret,note,extra',
    chrome + '\nname,https://example.test,u,secret,\0',
    chrome + '\nname,https://example.test,u,secret,\ufffd',
    chrome + '\nname,https://example.test,u,secret,\ud800',
  ])
    assert.throws(
      () => parseCsv(text),
      (e) => ['Invalid CSV', 'Unsupported CSV headers'].includes(e.message),
    )
})

test('bounds byte sizes, number of columns and logical records before allocating excessive data', () => {
  for (const input of [
    'a'.repeat(20_000_001),
    'x,'.repeat(64),
    chrome + '\n' + '\n'.repeat(10_001),
    chrome + '\nname,https://example.test,u,p,"' + '中'.repeat(22_000) + '"',
    chrome + '\nname,https://example.test,u,p,' + 'x'.repeat(65_536),
  ])
    assert.throws(() => parseCsv(input), /CSV limit exceeded/)
})
