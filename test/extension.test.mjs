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
        return [{ documentId: 'd1', frameId: 0, result: opts.args ? true : tab.url }]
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
  assert.equal(calls[0].args, undefined)
  assert.deepEqual(calls[0].target, { tabId: 8, frameIds: [0] })
  assert.deepEqual(calls[1].target, { tabId: 8, documentIds: ['d1'] })
  assert.deepEqual(calls[1].args, [tab.url, 'sam', 'fake-sam'])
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
  assert.equal(calls[0].args, undefined)
})
