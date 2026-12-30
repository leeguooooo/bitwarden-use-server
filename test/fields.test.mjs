import test from 'node:test'
import assert from 'node:assert/strict'
import { addField, editField, editableField, moveField, removeField } from '../ui/fields.js'
import { random, transform } from '../ui/crypto.js'
import { preview } from '../ui/tools.js'

const normal = { type: 0, name: 'label', value: '  padded text\n' }
const hidden = { type: 1, name: 'label', value: '000013' }
const toggle = { type: 2, name: 'enabled', value: 'false' }
const linked = { type: 3, name: 'link', value: null, linkedId: 100 }
const future = { type: 17, name: 'future', value: 'opaque', preserved: { item: 'private' } }

test('duplicate labels stay distinct, ordered edits keep opaque metadata and leave originals untouched', () => {
  const first = addField(null, normal)
  const second = addField(first, hidden)
  const source = [{ ...normal, linkedId: null, extra: { label: 'synthetic' } }, hidden, linked, future]
  const initial = structuredClone(source)
  const edited = editField(source, 0, { type: 1, name: 'ラベル' })
  assert.deepEqual(first, [normal])
  assert.deepEqual(second, [normal, hidden])
  assert.deepEqual(edited[0], { ...source[0], type: 1, name: 'ラベル' })
  assert.deepEqual(edited.slice(1), source.slice(1))
  const moved = moveField(edited, 1, -1)
  assert.deepEqual(moved, [hidden, edited[0], linked, future])
  assert.deepEqual(moveField(moved, 0, 1), edited)
  assert.deepEqual(removeField(moved, 0), [edited[0], linked, future])
  assert.deepEqual(removeField(first, 0), [])
  edited[0].extra.label = 'changed'
  edited[3].preserved.item = 'changed'
  assert.deepEqual(source, initial)
})

test('booleans remain canonical strings through Bitwarden portable import and encrypted round trip', async () => {
  let fields = addField([normal, hidden], { ...toggle, value: false })
  assert.deepEqual(fields[2], toggle)
  fields = editField(fields, 2, { value: true })
  assert.equal(fields[2].value, 'true')
  fields.push(linked)
  const entry = { type: 2, name: 'synthetic note', secureNote: { type: 0 }, fields }
  assert.deepEqual(preview({ items: [entry] }, []).items[0].fields, fields)
  const key = random(64)
  try {
    const encrypted = await transform(key, entry, false)
    for (const [i, field] of encrypted.fields.entries()) {
      assert.equal(field.type, fields[i].type)
      assert.match(field.name, /^2\./)
      if (i !== 3) assert.match(field.value, /^2\./)
    }
    assert.equal(encrypted.fields[3].linkedId, 100)
    assert.deepEqual(await transform(key, encrypted, true), entry)
  } finally {
    key.fill(0)
  }
})

test('unsupported and linked fields are preserved read-only, including malformed known types', () => {
  for (const item of [linked, future, { ...hidden, linkedId: 0 }, { ...toggle, value: '0' }, null]) {
    const fields = [normal, item]
    assert.equal(editableField(item), false)
    assert.throws(() => editField(fields, 1, normal), RangeError)
    assert.throws(() => moveField(fields, 1, -1), RangeError)
    assert.throws(() => moveField(fields, 0, 1), RangeError)
    assert.throws(() => removeField(fields, 1), RangeError)
    assert.deepEqual(editField(fields, 0, { value: '' })[1], item)
  }
  assert.deepEqual(editField([{ ...normal, value: null }], 0, { name: 'new' })[0].value, null)
  for (const field of [normal, hidden, toggle]) assert.equal(editableField(field), true)
})

test('reject invalid fields, index coercion and metadata injection without echoing field content', () => {
  for (const patch of [
    { name: '  ' }, { name: null }, { type: '0' }, { type: 3 }, { type: 99 }, { type: 0, value: true },
    { type: 2, value: 'FALSE' }, { type: 2, value: 1 }, { type: 2, value: null }, { value: 42 },
    { linkedId: 101 }, { value: '\uD800' }, { name: '界'.repeat(171) }, { extra: 'private' },
    JSON.parse('{"__proto__":{"type":2}}'),
  ]) {
    assert.throws(() => editField([normal], 0, patch), RangeError)
    assert.throws(() => addField([], { ...normal, ...patch }), RangeError)
  }
  assert.equal(addField([], { ...normal, name: '界'.repeat(170) + 'ab' }).length, 1)
  assert.throws(() => addField(Array(512).fill(normal), normal), RangeError)
  assert.throws(() => addField({}, normal), RangeError)
  assert.throws(() => addField([], { type: 0, name: 'missing' }), RangeError)
  assert.throws(() => editField([hidden], 0, { type: 2 }), (e) =>
    e instanceof RangeError && !e.message.includes(hidden.value))
  for (const index of [-1, '0', 1.5, 1, NaN, Infinity]) {
    assert.throws(() => editField([normal], index, hidden), RangeError)
    assert.throws(() => removeField([normal], index), RangeError)
  }
  for (const direction of [1, -1, 0, 2, '1'])
    assert.throws(() => moveField([normal], 0, direction), RangeError)
})

test('related items never resolve by title, protected fields or ambiguous identifiers', async () => {
  const { structuredField, itemLinks, structure } = await import('../ui/fields.js')
  const id = crypto.randomUUID()
  const related = structuredField('related',id)
  assert.equal(structure({...related,type:1}),null)
  assert.equal(structure({...related,linkedId:0}),null)
  assert.equal(structure({...related,value:'kt:v1:https://example.test/'}),null)
  assert.throws(()=>structuredField('section','heading\nline'))
  const row = {id,name:'Same'}
  const alias = {id:crypto.randomUUID(),name:'Also same',fields:[structuredField('anchor',id)]}
  assert.equal(itemLinks([row],id).get(id),null)
  assert.equal(itemLinks([row,alias]).get(id),null)
  assert.equal(itemLinks([alias,row]).get(id),null)
  assert.equal(itemLinks([{...row,reprompt:1}]).get(id),null)
  assert.equal(itemLinks([{...row,id:crypto.randomUUID()}]).has(id),false)
})

test('inbound links count each active source once and omit self or restricted sources', async () => {
  const {linkGraph,structuredField} = await import('../ui/fields.js')
  const target = {id:crypto.randomUUID()}
  const ref = structuredField('related',target.id)
  const row = {id:crypto.randomUUID(),fields:[ref,ref]}
  target.fields = [ref]
  const other = {id:crypto.randomUUID(),reprompt:1,fields:[ref]}
  assert.deepEqual([...linkGraph([row,other,target]).incoming.get(target)], [row])
  assert.equal(linkGraph([row,other]).incoming.size,0)
})
