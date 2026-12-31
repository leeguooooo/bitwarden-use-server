import test from 'node:test'
import assert from 'node:assert/strict'
import { itemSites, accountIndex, approval, offerItems } from '../ui/grants.js'

const item = { id: 'AAAAAAAA-2222-4333-8444-555555555555', type: 1, name: 'Example', login: {
  username: 'tester@example.org', password: 'synthetic-pass-1', totp: 'JBSWY3DPEHPK3PXP',
  uris: [{ uri: 'https://login.example.org/start', match: null }, { uri: 'http://old.example.org' }, { uri: 'https://never.example.org', match: 5 },
    { uri: '^https://.*', match: 4 }, { uri: 'androidapp://org.example' }] } }
const request = { requestId: 'r', item: item.id.toLowerCase(), site: 'https://login.example.org' }

test('an item is offered only on the exact https addresses it lists', () => {
  assert.deepEqual(itemSites(item), ['https://login.example.org'])
  assert.deepEqual(itemSites({ ...item, type: 2 }), [])
  assert.deepEqual(itemSites({ ...item, organizationId: 'x' }), [])
})

test('the list for the agent carries no password and no seed', () => {
  const text = JSON.stringify(accountIndex([item]))
  assert.ok(!text.includes('synthetic-pass-1') && !text.includes('JBSWY3DPEHPK3PXP'))
  assert.deepEqual(accountIndex([{ ...item, reprompt: 1 }, { ...item, deletedDate: 'x' }, { ...item, login: { ...item.login, password: '' } }]), [])
})

test('only logins that may be used unattended are kept for the phone', () => {
  assert.deepEqual(offerItems([item, { ...item, reprompt: 1 }, { ...item, deletedDate: 'x' }]).map(o => [o.title, o.sites]), [['Example', ['https://login.example.org']]])
  assert.equal(offerItems([item], new Set()).length, 0)
  assert.equal(offerItems([item], new Set([item.id.toLowerCase()])).length, 1)
})

test('one request hands over one item, never for another site', () => {
  assert.deepEqual(approval(request, [item]).values, { requestId: 'r', title: 'Example', username: 'tester@example.org', password: 'synthetic-pass-1', totp: 'JBSWY3DPEHPK3PXP' })
  assert.equal(approval({ ...request, site: 'https://evil.example.net' }, [item]).problem, 'grantWrongSite')
  assert.equal(approval({ ...request, item: 'other' }, [item]).problem, 'grantNoItem')
  assert.equal(approval(request, [{ ...item, reprompt: 1 }]).problem, 'grantNoItem')
  assert.equal(approval({ ...request, site: 'https://evil.example.net' }, [item]).values, undefined)
})
