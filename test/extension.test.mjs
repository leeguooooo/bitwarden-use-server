import test from 'node:test'
import assert from 'node:assert/strict'
import { matches, search } from '../ui/tools.js'
import { fillLogin } from '../ui/extension.js'

const tab = { id: 8, url: 'https://example.org/login' }
const account = (name, uri = 'https://example.org', match = null) => ({
  type: 1,
  name,
  login: { username: name, password: 'fake-' + name, uris: [{ uri, match }] },
})
test('matching is confined to the exact HTTPS origin and respects narrow rules', () => {
  for (const url of ['https://example.org:443', 'https://EXAMPLE.ORG/login'])
    assert.ok(matches(account('a'), url))
  for (const url of [
    'http://example.org',
    'https://example.org:8443',
    'https://app.example.org',
    'https://example.org.evil.test',
    'https://a@example.org',
    'blob:https://example.org/abc',
    'about:blank',
    '',
  ])
    assert.equal(matches(account('a'), url), false)
  for (const match of [4, 5, 8, '3', false])
    assert.equal(matches(account('a', tab.url, match), tab.url), false)
  assert.ok(matches(account('a', 'https://example.org', 3), 'https://example.org/'))
  assert.equal(matches(account('a', tab.url, 3), tab.url + '?x'), false)
  assert.equal(matches(account('a', tab.url, 2), 'https://example.org/signup'), false)
  assert.ok(matches(account('a', tab.url, 2), tab.url + '/start'))
  assert.equal(matches({ ...account('a'), reprompt: 1 }, tab.url), false)
  assert.equal(matches(account('a', 'blob:https://example.org/abc'), tab.url), false)
})
function mock() {
  const calls = []
  const live = { ...tab }
  const api = {
    tabs: { query: async () => [live] },
    scripting: {
      executeScript: async (opts) => {
        calls.push(opts)
        return [{ documentId: 'd1', frameId: 0, result: opts.args[4] ? opts.args[3] : true }]
      },
    },
  }
  return { api, live, calls }
}
test('only selected credentials enter the pinned document', async () => {
  const records = [account('other', 'https://elsewhere.test'), account('amy'), account('sam')]
  assert.deepEqual(
    search(records, '', tab.url).map((i) => i.name),
    ['amy', 'sam', 'other'],
  )
  const { api, calls } = mock()
  await fillLogin(api, tab, records[2], () => true)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0].args, [tab.url,'','','login',true])
  assert.deepEqual(calls[0].target, { tabId: 8, frameIds: [0] })
  assert.deepEqual(calls[1].target, { tabId: 8, documentIds: ['d1'] })
  assert.deepEqual(calls[1].args, [tab.url, 'sam', 'fake-sam','login',false])
  assert.equal(calls[1].world, 'ISOLATED')
})
test('tab change, navigation or locking cancels before injection', async () => {
  for (const change of [{ id: 9 }, { url: tab.url + 'x' }, { pendingUrl: tab.url }]) {
    const { api, calls, live } = mock()
    Object.assign(live, change)
    await assert.rejects(fillLogin(api, tab, account('a'), () => true))
    assert.equal(calls.length, 0)
  }
  const { api, calls } = mock()
  await assert.rejects(fillLogin(api, tab, account('a'), () => !calls.length))
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].args, [tab.url,'','','login',true])
})

test('each explicit step passes only the selected value and never the OTP seed',async t=>{
  const item=account('fixture')
  item.login.totp='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
  t.mock.method(Date,'now',()=>58000)
  for (const mode of ['username','otp']) {
    const {api,calls}=mock()
    await fillLogin(api,tab,item,()=>true,mode)
    assert.deepEqual(calls[0].args,[tab.url,'','',mode,true])
    assert.deepEqual(calls[1].args,mode==='otp'?[tab.url,'','287082','otp',false,60000]:[tab.url,'fixture','',mode,false])
    assert.deepEqual(calls[1].target,{tabId:8,documentIds:['d1']})
    assert.ok(!JSON.stringify(calls).includes(item.login.totp))
    assert.ok(!JSON.stringify(calls).includes(item.login.password))
  }
})

test('preflight failure, stale selection, unexpected response or expiry prevents credential dispatch',async t=>{
  const item=account('fixture')
  item.login.totp='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
  for(const reply of [[],[{frameId:0,documentId:'a',result:false}],[{frameId:1,documentId:'a',result:'login'}],
      [{frameId:0,documentId:'a',result:'otp'}],[{frameId:0,documentId:'a',result:'login',error:'failed'}]]) {
    const {api}=mock()
    let count=0
    api.scripting.executeScript=async()=>{count++;return reply}
    await assert.rejects(fillLogin(api,tab,item,()=>true))
    assert.equal(count,1)
  }
  t.mock.method(Date,'now',()=>59999)
  const {api,calls}=mock()
  await assert.rejects(fillLogin(api,tab,item,()=>true,'otp'),/过期/)
  assert.equal(calls.length,1)
})

test('a page with only a password field receives no username',async()=>{
  const {api,calls}=mock()
  const run=api.scripting.executeScript
  api.scripting.executeScript=async opts=>{
    const reply=await run(opts)
    if(opts.args[4])reply[0].result='password'
    return reply
  }
  await fillLogin(api,tab,account('fixture'),()=>true)
  assert.deepEqual(calls[1].args,[tab.url,'','fake-fixture','password',false])
})

test('browsers without document targeting receive no credentials',async()=>{
  const item=account('synthetic')
  for (const documentId of [null,undefined,'',42,' ']) {
    const { api }=mock()
    const seen=[]
    api.scripting.executeScript=async ({args})=>{
      seen.push(args)
      return [{frameId:0,result:'login',documentId}]
    }
    await assert.rejects(fillLogin(api,tab,item,()=>true),/无法确认目标文档/)
    assert.deepEqual(seen,[[tab.url,'','','login',true]])
  }
})
