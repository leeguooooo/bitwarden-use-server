const enc = new TextEncoder()
const url64 = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
const encode = (obj) => url64(enc.encode(JSON.stringify(obj)))
export const digest = async (text) => url64(await crypto.subtle.digest('SHA-256', enc.encode(text)))
const hmac = async (secret) =>
  crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ])
const sign = async (key, value) => crypto.subtle.sign('HMAC', key, enc.encode(value))
export const kdf = { kdf: 0, kdfIterations: 600000, kdfMemory: null, kdfParallelism: null }
export function account(u) {
  const masterPasswordUnlock = {
    kdf: { kdfType: 0, iterations: 600000, memory: null, parallelism: null },
    masterKeyEncryptedUserKey: u.wrapped,
    masterKeyWrappedUserKey: u.wrapped,
    salt: u.email,
    object: 'masterPasswordUnlock',
  }
  return {
    userKeyId: u.key_id,
    key: u.wrapped,
    privateKey: u.private_key,
    accountKeys: {
      object: 'privateKeys',
      publicKeyEncryptionKeyPair: {
        object: 'publicKeyEncryptionKeyPair',
        wrappedPrivateKey: u.private_key,
        publicKey: u.public_key,
      },
    },
    userDecryptionOptions: { hasMasterPassword: true, masterPasswordUnlock, object: 'userDecryptionOptions' },
  }
}
export const profile = (u) => ({
  ...account(u),
  object: 'profile',
  id: u.id,
  email: u.email,
  name: u.email,
  emailVerified: false,
  securityStamp: u.stamp,
  premium: false,
  twoFactorEnabled: false,
  organizations: [],
  providers: [],
  hasMasterPassword: true,
  masterPasswordUnlock: account(u).userDecryptionOptions.masterPasswordUnlock,
  forcePasswordReset: false,
})
export async function register(db, secret, b, invite, setup) {
  if (!setup || !invite) throw 403
  const setupKey = await hmac(secret)
  const expected = await sign(setupKey, 'setup:' + setup)
  if (!(await crypto.subtle.verify('HMAC', setupKey, expected, enc.encode('setup:' + invite)))) throw 403
  if (
    typeof b.email !== 'string' ||
    !/^\S+@\S+\.\S+$/.test(b.email) ||
    b.kdf !== 0 ||
    b.kdfIterations !== 600000 ||
    !/^[a-zA-Z0-9+/]{43}=$/.test(b.masterPasswordHash) ||
    !b.key?.startsWith('2.') ||
    !b.keys?.encryptedPrivateKey?.startsWith('2.') ||
    !b.keys.publicKey
  )
    throw 400
  const email = b.email.trim().toLowerCase()
  const verifier = btoa(
    String.fromCharCode(
      ...new Uint8Array(await sign(await hmac(secret), 'login:' + email + ':' + b.masterPasswordHash)),
    ),
  )
  const r = await db(
    'INSERT OR IGNORE INTO owner VALUES(1,?,?,?,?,?,?,?,?,NULL)',
    crypto.randomUUID(),
    email,
    verifier,
    b.key,
    b.keys.encryptedPrivateKey,
    b.keys.publicKey,
    crypto.randomUUID(),
    new Date().toISOString(),
  ).run()
  if (!r.meta.changes) throw 409
  return { created: true }
}
export async function login(db, secret, u, form, origin) {
  if (!u) throw 401
  const now = Math.floor(Date.now() / 1000),
    key = await hmac(secret)
  const refresh = form.get('grant_type') === 'refresh_token'
  if (refresh) {
    const result = await db(
      'DELETE FROM sessions WHERE refresh=? AND expires>?',
      await digest(form.get('refresh_token') || ''),
      now - 604800,
    ).run()
    if (!result.meta.changes) throw 401
  } else {
    const email = form.get('username')?.trim().toLowerCase()
    const ok = await crypto.subtle.verify(
      'HMAC',
      key,
      Uint8Array.from(atob(u.verifier), (c) => c.charCodeAt(0)),
      enc.encode('login:' + email + ':' + form.get('password')),
    )
    if (form.get('grant_type') !== 'password' || !ok || email !== u.email) throw 401
  }
  const ttl = 3600
  const claims = {
    sub: u.id,
    email: u.email,
    email_verified: false,
    name: u.email,
    sstamp: u.stamp,
    premium: false,
    iss: origin + '/identity',
    aud: 'api',
    scope: ['api', 'offline_access'],
    amr: ['Application'],
    client_id: form.get('client_id') || 'cli',
    iat: now,
    nbf: now,
    exp: now + ttl,
    jti: crypto.randomUUID(),
  }
  const head = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode(claims)
  const access_token = head + '.' + url64(await sign(key, head))
  const refresh_token = url64(crypto.getRandomValues(new Uint8Array(32)))
  await db('DELETE FROM sessions WHERE expires<=?', now - 604800).run()
  await db(
    'INSERT INTO sessions VALUES(?,?,?)',
    await digest(access_token),
    await digest(refresh_token),
    now + ttl,
  ).run()
  const a = account(u)
  return {
    access_token,
    refresh_token,
    expires_in: ttl,
    token_type: 'Bearer',
    scope: 'api offline_access',
    UserKeyId: u.key_id,
    Key: u.wrapped,
    PrivateKey: u.private_key,
    Kdf: 0,
    KdfIterations: 600000,
    ResetMasterPassword: false,
    ForcePasswordReset: false,
    AccountKeys: a.accountKeys,
    UserDecryptionOptions: a.userDecryptionOptions,
  }
}
