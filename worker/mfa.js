import { totp } from '../ui/totp.js'

const text = new TextEncoder()
const encode = (data) => btoa(String.fromCharCode(...new Uint8Array(data)))
const decode = (value) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0))
const now = () => Math.floor(Date.now() / 1000)
const step = 30

// Only the authentication service needs the TOTP seed. Its wrapping key is
// separate from the password verifier, JWT signing key and vault keys.
async function wrappingKey(pepper, id) {
  const key = await crypto.subtle.importKey('raw', text.encode(pepper), 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: text.encode(id),
      info: text.encode('keytomo:account-totp:v1'),
    },
    key,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}
async function sealSeed(pepper, id, seed) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await wrappingKey(pepper, id),
    text.encode(seed),
  )
  return encode(iv) + '.' + encode(data)
}
async function readSeed(pepper, id, seed) {
  const [iv, data] = seed.split('.').map(decode)
  return new TextDecoder().decode(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await wrappingKey(pepper, id), data),
  )
}
async function recoveryHash(key, id, code) {
  return encode(await crypto.subtle.sign('HMAC', key, text.encode('recovery:' + id + ':' + code)))
}
async function verifyTotp(secret, code) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw 401
  const current = Math.floor(now() / step)
  for (const counter of [current, current - 1, current + 1]) {
    const expected = await totp(secret, counter * step * 1000)
    if (expected.code === code) return counter
  }
  throw 401
}
export const mfaChallenge = {
  error: 'invalid_grant',
  error_description: 'Two factor required.',
  TwoFactorProviders: ['0'],
  TwoFactorProviders2: { 0: null },
  SsoEmail2faSessionToken: null,
  ErrorModel: { Message: 'Two factor required.' },
  CustomResponse: {
    TwoFactorProviders: ['0'],
    TwoFactorProviders2: { 0: null },
    SsoEmail2faSessionToken: null,
  },
}

// A single account-wide limit supplements the per-IP Wrangler binding.
async function reserveAttempt(db, u) {
  const time = now()
  const attempt = await db(
    `INSERT INTO mfa_window SELECT 1,?,1 FROM owner WHERE id=? AND stamp=?
    ON CONFLICT(singleton) DO UPDATE SET
      attempts=CASE WHEN until_time<=? THEN 1 ELSE attempts+1 END,
      until_time=CASE WHEN until_time<=? THEN excluded.until_time ELSE until_time END
    WHERE attempts<10 OR until_time<=?`,
    time + 60,
    u.id,
    u.stamp,
    time,
    time,
    time,
  ).run()
  if (!attempt.meta.changes) throw 429
}

export async function enable(db, pepper, key, u, access, b) {
  const { secret, recoveryCodes, code } = b
  if (u.mfa_enabled) throw 409
  if (
    typeof secret !== 'string' ||
    !/^[A-Z2-7]{32}$/.test(secret) ||
    !Array.isArray(recoveryCodes) ||
    recoveryCodes.length !== 8 ||
    !recoveryCodes.every((c) => typeof c === 'string' && /^[a-f0-9]{32}$/.test(c)) ||
    new Set(recoveryCodes).size !== 8
  )
    throw 400
  const counter = await verifyTotp(secret, code)
  const hashes = await Promise.all(recoveryCodes.map((c) => recoveryHash(key, u.id, c)))
  const added = await db(
    `INSERT OR IGNORE INTO mfa
    SELECT 1,?,?,?,? WHERE EXISTS(
      SELECT 1 FROM owner JOIN sessions ON sessions.access=? AND sessions.expires>? WHERE stamp=?)`,
    await sealSeed(pepper, u.id, secret),
    JSON.stringify(hashes),
    counter,
    crypto.randomUUID(),
    access,
    now(),
    u.stamp,
  ).run()
  if (!added.meta.changes) throw 409
}
// Deletion consumes the factor by removing it in the final guarded transaction.
// A concurrent redemption must not make the same step valid again.
export async function deletionFactor(db, pepper, u, code) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw 401
  await reserveAttempt(db, u)
  const factor = await db(
    'SELECT seed, generation, last_step FROM mfa WHERE EXISTS(SELECT 1 FROM owner WHERE id=? AND stamp=?)',
    u.id,
    u.stamp,
  ).first()
  if (!factor) throw 401
  const counter = await verifyTotp(await readSeed(pepper, u.id, factor.seed), code)
  if (counter <= factor.last_step) throw 401
  return { generation: factor.generation, counter }
}

export async function consume(db, pepper, key, u, token) {
  if (typeof token !== 'string' || token.length > 80) throw 401
  const code = token.trim().toLowerCase()
  await reserveAttempt(db, u)
  const factor = await db('SELECT * FROM mfa WHERE singleton=1').first()
  if (!factor) throw 401
  const recovery = /^[a-f0-9]{32}$/.test(code)
  let accepted
  if (recovery) {
    const hash = await recoveryHash(key, u.id, code)
    const remaining = JSON.parse(factor.recovery).filter((c) => c !== hash)
    const next = JSON.stringify(remaining)
    if (next === factor.recovery) throw 401
    accepted = await db(
      'UPDATE mfa SET recovery=? WHERE recovery=? AND generation=?',
      next,
      factor.recovery,
      factor.generation,
    ).run()
  } else {
    const counter = await verifyTotp(await readSeed(pepper, u.id, factor.seed), code)
    accepted = await db(
      'UPDATE mfa SET last_step=? WHERE last_step<? AND generation=?',
      counter,
      counter,
      factor.generation,
    ).run()
  }
  if (!accepted.meta.changes) throw 401
  return recovery
}
