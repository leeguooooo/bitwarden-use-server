import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTemplate, listTemplates, templateFields } from '../ui/templates.js'
import { editableField } from '../ui/fields.js'
import { preview, search } from '../ui/tools.js'
import { random, transform } from '../ui/crypto.js'
import { createBackup, previewBackup, restoreBackup } from '../ui/backup.js'

const ids = [
  'password', 'document', 'api', 'bank', 'wallet', 'database', 'driver', 'email', 'medical',
  'membership', 'permit', 'passport', 'rewards', 'server', 'ssn', 'software', 'router',
]

test('all P02 templates are localized fresh drafts, with no example data and sensitive values hidden', () => {
  for (const locale of ['zh-CN', 'en', 'ja']) {
    const list = listTemplates(locale)
    assert.deepEqual(list.map((row) => row.id), ids)
    assert.equal(new Set(list.map((row) => row.name)).size, ids.length)
    for (const { id, name } of list) {
      assert.ok(name.trim())
      const fields = templateFields(id, locale)
      assert.ok(fields.some((field) => field.type === 1))
      assert.ok(fields.every((field) => editableField(field) && field.value === '' && field.name.trim()))
      assert.equal(new Set(fields.map((field) => field.name)).size, fields.length)
      assert.throws(() => buildTemplate(id, { name, fields, notes: 'only notes' }), RangeError)
      fields[0].value = 'synthetic-mutation'
      assert.equal(templateFields(id, locale)[0].value, '')
    }
  }
  assert.deepEqual(listTemplates('fr'), listTemplates('en'))
  assert.equal(templateFields('passport', 'ja-JP')[1].name, '旅券番号')
  assert.equal(templateFields('router', 'zh')[1].name, '无线网络密码')
  const visible = ids.flatMap((id) => templateFields(id, 'en').filter((f) => f.type === 0).map((f) => f.name))
  assert.deepEqual(visible, ['Version', 'Provider', 'Blockchain network', 'Database engine', 'Protocol', 'Software name', 'Version'])
})

function sample(id, name) {
  const fields = templateFields(id, 'en')
  const draft = { id: 'foreign', key: 'ignore', name, fields, notes: '  test only  ', folderId: 'foreign' }
  fields.find((f) => f.type === 1).value = '  SYNTHETIC-HIDDEN-' + id + '  '
  const entry = buildTemplate(id, draft)
  assert.deepEqual(entry, { type: 2, secureNote: { type: 0 }, name, fields, notes: draft.notes })
  assert.notEqual(entry.fields[0], draft.fields[0])
  return entry
}

test('each template supports title search, independent copies, portable import and encrypted field round trips', async () => {
  const key = random(64)
  try {
    for (const { id, name } of listTemplates('en')) {
      const entry = sample(id, name)
      const copy = structuredClone(entry)
      copy.fields[0].name = 'renamed'
      assert.notEqual(entry.fields[0].name, copy.fields[0].name)
      assert.deepEqual(search([entry], 'title:"' + name + '"'), [entry])
      assert.deepEqual(search([entry], 'SYNTHETIC-HIDDEN-'), [])
      const plan = preview({ items: [entry] }, [])
      assert.deepEqual(plan.items, [{ favorite: false, ...entry }])
      assert.equal(plan.unsupported, 0)
      const encrypted = await transform(key, entry, false)
      assert.ok(!JSON.stringify(encrypted).includes('SYNTHETIC-HIDDEN-'))
      assert.ok(encrypted.fields.every((f) => f.name.startsWith('2.') && f.value.startsWith('2.')))
      assert.deepEqual(await transform(key, encrypted, true), entry)
    }
  } finally {
    key.fill(0)
  }
})

test('encrypted backup restores every template with original labels, order and values', async () => {
  const entries = listTemplates('zh-CN').map(({ id, name }) => sample(id, name))
  const password = crypto.randomUUID()
  const backup = await createBackup(entries, password)
  assert.ok(!backup.includes('SYNTHETIC-HIDDEN-'))
  const restored = []
  const plan = await previewBackup(backup, password, restored)
  const target = { list: async () => restored, save: async (entry) => restored.push(entry) }
  assert.equal(await restoreBackup(target, plan), ids.length)
  assert.deepEqual(restored, entries.map((entry) => ({ favorite: false, ...entry })))
})

test('reject unsupported shapes, empty templates and oversized encoded values without exposing input', () => {
  const field = { type: 1, name: 'key', value: 'synthetic-private' }
  const valid = { name: 'Test', fields: [field] }
  assert.throws(() => templateFields('__proto__', 'en'), RangeError)
  assert.throws(() => buildTemplate('unknown', valid), RangeError)
  for (const patch of [
    { name: ' ' }, { name: '界'.repeat(171) }, { fields: [] }, { fields: [null] },
    { fields: Array(513).fill(field) }, { fields: [{ ...field, value: ' ' }] },
    { fields: [{ ...field, value: '\ud800' }] }, { fields: [{ ...field, name: ' ' }] },
    { fields: [{ ...field, type: 2 }] }, { fields: [{ ...field, linkedId: 100 }] },
    { fields: [{ ...field, type: 3 }] }, { fields: [{ ...field, value: '界'.repeat(22000) }] },
    { notes: 'a'.repeat(65535) }, { notes: {} },
  ]) {
    assert.throws(() => buildTemplate('api', { ...valid, ...patch }),
      (error) => error instanceof RangeError && !error.message.includes(field.value))
  }
  const filled = buildTemplate('server', { name: 'Test', fields: Array(512).fill(field) })
  assert.equal(filled.fields.length, 512)
})
