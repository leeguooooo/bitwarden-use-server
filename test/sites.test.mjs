import test from 'node:test'
import assert from 'node:assert/strict'
import { siteRule } from '../ui/sites.js'
import { matches } from '../ui/tools.js'

test('editing login sites preserves narrow and unknown rules', () => {
  const old = { uri:'https://before.example', match:3 }
  const saved = siteRule(old, 'https://after.example/login', 3)
  assert.equal(saved.match,3)
  const item = {type:1,login:{uris:[saved,siteRule(null,'https://new.example',5)]}}
  assert.ok(matches(item,'https://after.example/login'))
  assert.ok(!matches(item,'https://after.example/other'))
  assert.ok(!matches(item,'https://new.example/'))
  const regex = {uri:'^https://old',match:4}
  assert.equal(siteRule(regex,regex.uri,'original'),regex)
  assert.throws(() => siteRule(regex,saved.uri,1))
  const inherited = {uri:old.uri,match:null}
  assert.equal(siteRule(inherited,old.uri,'original'),inherited)
  assert.equal(siteRule(inherited,saved.uri,'original').match,1)
})
test('extra URLs reject credentials, file schemes, whitespace and invalid modes', () => {
  for (const url of ['https://u:p@example.org','file:///test','test','http://test/\t'])
    assert.throws(() => siteRule(null,url,1))
  assert.throws(() => siteRule(null,'https://example.org',4))
  assert.equal(siteRule(null,'',1),null)
})
