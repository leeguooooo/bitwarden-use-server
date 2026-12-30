import test from 'node:test'
import assert from 'node:assert/strict'
import { profileList, rememberProfile } from '../ui/profiles.js'
function fixture() {
  const data = new Map()
  return { data, getItem: k => data.get(k), setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k) }
}
test('sign-in bookmarks isolate same email on different hosts and never contain other fields', () => {
  const storage = fixture(), email = 'test@example.org'
  storage.setItem('keytomo.savedProfiles',JSON.stringify([{origin:'https://a.invalid',email,token:'ignored'}]))
  storage.setItem('offline','independent')
  rememberProfile(storage,'https://b.invalid',email,true)
  assert.deepEqual(profileList(storage),[{origin:'https://b.invalid',email},{origin:'https://a.invalid',email}])
  assert.ok(!storage.getItem('keytomo.savedProfiles').includes('ignored'))
  rememberProfile(storage,'https://a.invalid',email,false)
  assert.equal(profileList(storage).length,1)
  rememberProfile(storage,'https://b.invalid',email,false)
  assert.deepEqual([...storage.data.keys()],['offline'])
})
test('ignore malformed, insecure, embedded credential, path and ambiguous bookmarks', () => {
  const storage = fixture()
  for (const origin of ['http://localhost','https://user@a.invalid','https://a.invalid/?x=1','https://a.invalid:443','file:///']) {
    assert.throws(() => rememberProfile(storage,origin,'test@example.org',true))
  }
  assert.throws(() => rememberProfile(storage,'https://a.invalid','a\u202e@example.org',true))
  storage.setItem('keytomo.savedProfiles','bad')
  assert.deepEqual(profileList(storage),[])
})
