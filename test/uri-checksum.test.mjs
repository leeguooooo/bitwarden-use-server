import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { open, random, transform } from '../ui/crypto.js'

test('Bitwarden URI digests travel encrypted and stay outside portable items', async () => {
  const key = random(64)
  const uri = 'https://example.test/login?next=私有'
  const item = { type: 1, login: { uris: [{ uri, match: 3 }, { uri: 'https://second.test' }] } }
  const encrypted = await transform(key, item, false)
  const [first, second] = encrypted.login.uris
  assert.equal('uriChecksum' in item.login.uris[0], false)
  assert.equal(
    new TextDecoder().decode(await open(key, first.uriChecksum)),
    createHash('sha256').update(uri).digest('base64'),
  )
  assert.deepEqual(await transform(key, encrypted, true), item)
  first.uriChecksum = second.uriChecksum
  await assert.rejects(transform(key, encrypted, true), /URI checksum mismatch/)
  delete first.uriChecksum
  assert.deepEqual(await transform(key, encrypted, true), item)
})
