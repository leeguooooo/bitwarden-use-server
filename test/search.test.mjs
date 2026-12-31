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

test('exact hostname, IDN, filenames and presence filters compose without permission changes',()=>{
  const rows=[
    {name:'Alpha',type:1,login:{username:'demo',password:'sensitive',totp:'secretsample',
      uris:[{uri:'https://BÜCHER.example:8443/a?key=privatequery#privatefragment',match:5}]},
      attachments:[{fileName:'Report 42.pdf'}]},
    {name:'Beta',type:1,login:{uris:[{uri:'https://sub.xn--bcher-kva.example/'}]},
      fields:[{name:'KeyTomo Tag',type:0,value:'team'}]},
    {name:'Gamma',type:1,login:{uris:[{uri:'https://test:privateuser@bücher.example/'}]}},
  ]
  for (const q of ['site:bücher.example','site:xn--bcher-kva.example. file:"report 42" has:otp is:untagged'])
    assert.deepEqual(search(rows,q),[rows[0]])
  for (const q of ['site:example','site:bücher.example/','site:wrong@bücher.example','privateuser',
    'privatefragment','privatequery','secretsample','Report 42','sensitive','-site:bad/'])
    assert.deepEqual(search(rows,q),[])
  assert.deepEqual(search(rows,'-has:otp -is:untagged'),[rows[1]])
  assert.deepEqual(search(rows,'-tag:team -has:file'),[rows[2]])
})

test('UTC ranges, exclusion and explicit sorting keep undated records last',()=>{
  const old={name:'B',revisionDate:'2026-01-01T00:00:00.000Z'}
  const recent={name:'A',revisionDate:'2026-01-02T09:00:00+09:00'}
  const none={name:'C',favorite:true}
  const rows=[old,recent,none]
  assert.deepEqual(search(rows,'after:2026-01-01 before:2026-01-02'),[old])
  assert.deepEqual(search(rows,'before:2026-02-29'),[])
  assert.deepEqual(search(rows,'-after:bad'),[])
  assert.deepEqual(search(rows,'sort:recent'),[recent,old,none])
  assert.deepEqual(search(rows,'sort:oldest'),[old,recent,none])
  assert.deepEqual(search(rows,'sort:title'),[recent,old,none])
  assert.deepEqual(search(rows,'-is:favorite -title:A'),[old])
  assert.deepEqual(rows,[old,recent,none])
})

test('opening the filter builder retains free text, unknown filters and repeated predicates',async()=>{
  const {searchControls}=await import('../ui/tools.js')
  const parsed=searchControls('Demo user:"First User" user:Second -tag:archive has:otp tag:"Team A" title:日本 sort:recent')
  assert.deepEqual(parsed.options,{user:'First User',withotp:'otp',tag:'Team A',title:'日本',sort:'recent'})
  assert.equal(parsed.rest,'Demo user:Second -tag:archive')
  assert.equal(searchControls('before:invalid unknown:one -is:favorite').rest,'before:invalid unknown:one -is:favorite')
})

test('native package search keeps app IDs separate from website filters and ignores certificate metadata',()=>{
  const entry={name:'Saved',login:{uris:[
    {uri:'keytomo-app://org.example.demo/sha256/'+'b'.repeat(64)},
    {uri:'android://testhash@org.example.other/'},
  ]}}
  for (const q of ['org.example.demo','org.example.other']) assert.deepEqual(search([entry],q),[entry])
  for (const q of ['site:org.example.demo','testhash','b'.repeat(16)]) assert.deepEqual(search([entry],q),[])
})
