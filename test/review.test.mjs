import { totp } from '../ui/totp.js'
import { review } from '../ui/review.js'
import assert from 'node:assert/strict'
import test from 'node:test'
test('RFC 6238 time boundaries and URI handling', async () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
  const uri = 'otpauth://totp/demo?secret=' + secret + '&digits=8'
  assert.deepEqual(await totp(uri, 59000), { code: '94287082', expires: 60000 })
  assert.equal((await totp(secret, 59000)).code, '287082')
  assert.equal((await totp(uri, 1111111109000)).code, '07081804')
  assert.equal((await totp(uri, 20000000000000)).code, '65353130')
  await assert.rejects(totp('otpauth://hotp/x?secret=' + secret))
  await assert.rejects(totp(uri + '&period=0'))
  await assert.rejects(totp('secret://example'))
})
test('password review only returns IDs', () => {
  const items = ['short', 'short', 'a-longer-example'].map((password, id) => ({ id, login: { password } }))
  const report = review([...items, { id: 4, type: 2 }])
  assert.deepEqual([...report.reused], [0, 1])
  assert.deepEqual([...report.short], [0, 1])
})
