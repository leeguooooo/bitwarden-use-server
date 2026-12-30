import test from 'node:test'
import assert from 'node:assert/strict'
import { search } from '../ui/tools.js'

test('nested tags, exact type, title, user, attachment and favorite filters compose', () => {
  const rows = [
    { type: 1, name: 'Café Cloud', favorite: true, attachments: [{}],
      fields: [{ type: 0, name: '1Password Tag', value: 'Work Areas/東京' }],
      login: { username: 'Demo', uris: [{ uri: 'https://example.com' }] } },
    { type: 2, name: 'Cloud', fields: [{ type: 0, name: 'KeyTomo Tag', value: 'Work Areas2' }] },
  ]
  assert.deepEqual(search(rows,'tag:"Work Areas" type:login user:demo is:favorite has:file title:café'),[rows[0]])
  assert.deepEqual(search(rows,'tag:"work areas/東京"'), [rows[0]])
  assert.deepEqual(search(rows,'https://example.com'),[rows[0]])
  assert.deepEqual(search(rows,'type:note'), [rows[1]])
})

test('search never matches hidden, untagged or linked values, private notes or passwords', () => {
  const fields = [
    {type:1,name:'KeyTomo Tag',value:'hidden'},
    {type:0,name:'KeyTomo Tag',value:'linked',linkedId:7},
    {type:0,name:'other',value:'unrelated'},
  ]
  const rows = [{name:'demo',fields,notes:'sensitive',login:{password:'credential'}}]
  for (const q of ['tag:hidden','tag:linked','unrelated','sensitive','credential'])
    assert.deepEqual(search(rows,q),[])
})
