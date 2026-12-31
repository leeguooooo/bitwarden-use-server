import { consume, enable, mfaChallenge, deletionFactor } from './mfa.js'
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
  twoFactorEnabled: !!u.mfa_enabled,
  organizations: [],
  providers: [],
  hasMasterPassword: true,
  masterPasswordUnlock: account(u).userDecryptionOptions.masterPasswordUnlock,
  forcePasswordReset: false,
})
const validHash = (value) => typeof value === 'string' && /^[a-zA-Z0-9+/]{43}=$/.test(value)
const validWrap = (value) =>
  typeof value === 'string' && /^2\.[a-zA-Z0-9+/]{22}==\|[a-zA-Z0-9+/]{107}=\|[a-zA-Z0-9+/]{43}=$/.test(value)
async function verifier(key, email, hash) {
  return btoa(String.fromCharCode(...new Uint8Array(await sign(key, 'login:' + email + ':' + hash))))
}
async function authenticate(key, u, email, hash) {
  const ok = await crypto.subtle.verify(
    'HMAC',
    key,
    Uint8Array.from(atob(u.verifier), (c) => c.charCodeAt(0)),
    enc.encode('login:' + email + ':' + hash),
  )
  if (!ok || email !== u.email || !validHash(hash)) throw 401
}
export async function register(db, secret, b, invite, setup) {
  if (!setup || !invite) throw 403
  const setupKey = await hmac(secret)
  const expected = await sign(setupKey, 'setup:' + setup)
  if (!(await crypto.subtle.verify('HMAC', setupKey, expected, enc.encode('setup:' + invite)))) throw 403
  if (
    !b ||
    typeof b.email !== 'string' ||
    !/^\S+@\S+\.\S+$/.test(b.email) ||
    b.kdf !== 0 ||
    b.kdfIterations !== 600000 ||
    !validHash(b.masterPasswordHash) ||
    !validWrap(b.key) ||
    typeof b.keys?.encryptedPrivateKey !== 'string' ||
    !b.keys.encryptedPrivateKey.startsWith('2.') ||
    typeof b.keys.publicKey !== 'string' ||
    !b.keys.publicKey
  )
    throw 400
  const email = b.email.trim().toLowerCase()
  const r = await db(
    'INSERT OR IGNORE INTO owner VALUES(1,?,?,?,?,?,?,?,?,NULL)',
    crypto.randomUUID(),
    email,
    await verifier(setupKey, email, b.masterPasswordHash),
    b.key,
    b.keys.encryptedPrivateKey,
    b.keys.publicKey,
    crypto.randomUUID(),
    new Date().toISOString(),
  ).run()
  if (!r.meta.changes) throw 409
  return { created: true }
}
// No request-derived strings, identities, codes or addresses are recorded.
// An unavailable counter must not change the reason or status of a denial.
async function noteDenial(db,owner,second) {
  try {
    await db(`INSERT INTO login_denials(owner_id,bucket,credentials,second_factor)
      SELECT id,unixepoch()/900*900,?,? FROM owner WHERE id=? AND stamp=?
      ON CONFLICT(owner_id,bucket) DO UPDATE SET
        credentials=min(64,credentials+excluded.credentials),
        second_factor=min(64,second_factor+excluded.second_factor)
      WHERE (excluded.credentials=1 AND credentials<64)
         OR (excluded.second_factor=1 AND second_factor<64)`,
      second?0:1,second?1:0,owner.id,owner.stamp).run()
  } catch { /* Best effort, never log or replay the request. */ }
}

export async function login(db, secret, u, form, origin) {
  if (!u) throw 401
  const now = Math.floor(Date.now() / 1000),
    key = await hmac(secret)
  const refresh = form.get('grant_type') === 'refresh_token'
  let recovery = false
  if (!refresh) {
    const email = form.get('username')?.trim().toLowerCase()
    if (form.get('grant_type') !== 'password') throw 401
    try {
      await authenticate(key, u, email, form.get('password'))
    } catch (error) {
      if (error===401 && email && validHash(form.get('password'))) await noteDenial(db,u,false)
      throw error
    }
    if (u.mfa_enabled) {
      const token = form.get('twoFactorToken') || form.get('TwoFactorToken')
      const provider = form.get('twoFactorProvider') || form.get('TwoFactorProvider')
      if (!token || provider !== '0') throw mfaChallenge
      try {
        recovery = await consume(db, secret, key, u, token)
      } catch (error) {
        if (error===401) await noteDenial(db,u,true)
        throw error
      }
    }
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
  // No in-flight password or refresh request may create a session after
  // password rotation, MFA enrollment or an explicit revocation.
  const access = await digest(access_token)
  const newRefresh = await digest(refresh_token)
  const issued = refresh
    ? await db(
        'UPDATE sessions SET access=?,refresh=?,expires=? WHERE refresh=? AND expires>? AND EXISTS(SELECT 1 FROM owner WHERE stamp=?)',
        access,
        newRefresh,
        now + ttl,
        await digest(form.get('refresh_token') || ''),
        now - 604800,
        u.stamp,
      ).run()
    : await db(
        'INSERT INTO sessions SELECT ?,?,? FROM owner WHERE stamp=?',
        access,
        newRefresh,
        now + ttl,
        u.stamp,
      ).run()
  if (!issued.meta.changes) throw 401
  if (recovery)
    await db(
      'INSERT INTO recovery_sessions SELECT access,? FROM sessions WHERE access=?',
      now + 300,
      access,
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

export async function securityStatus(db, u) {
  // Include sessions that can still rotate their refresh token after access expires.
  const row = await db
    .read(
      `SELECT COUNT(*) AS sessions,
    (SELECT recovery FROM mfa WHERE singleton=1) AS codes FROM sessions WHERE expires>?`,
      Math.floor(Date.now() / 1000) - 604800,
    )
    .first()
  if (!row) throw 401
  return {
    twoFactorEnabled: !!u.mfa_enabled,
    canDeleteAccount: true,
    canResetAccess: true,
    sessions: row.sessions,
    recoveryCodesRemaining: row.codes ? JSON.parse(row.codes).length : 0,
  }
}

// The personal database has a singleton owner. Remove the authenticated owner
// first, then purge dependants only while that row is absent. D1 runs the entire
// batch in one transaction. Failure of any statement restores all prior rows.
// Shelf rows and their files cascade from owner when installed. Keeping them
// out of the explicit table list also supports databases predating the shelf.
async function deleteOwner(db, secret, u, access, b) {
  if (b.confirmation !== 'DELETE') throw 400
  const factor = u.mfa_enabled ? await deletionFactor(db, secret, u, b.code) : null
  const remove = db(
    `DELETE FROM owner WHERE id=? AND stamp=?
     AND EXISTS (SELECT 1 FROM sessions WHERE access=? AND expires>?)
     AND ${
       factor
         ? 'EXISTS (SELECT 1 FROM mfa WHERE generation=? AND last_step<?)'
         : 'NOT EXISTS (SELECT 1 FROM mfa)'
     }`,
    u.id,
    u.stamp,
    access,
    Math.floor(Date.now() / 1000),
    ...(factor ? [factor.generation, factor.counter] : []),
  )
  const tables = [
    'file_tickets',
    'files',
    'entries',
    'folders',
    'recovery_sessions',
    'session_channels',
    'sessions',
    'mfa_window',
    'mfa',
  ]
  const [result] = await db.batch([
    remove,
    ...tables.map((table) => db(`DELETE FROM ${table} WHERE NOT EXISTS (SELECT 1 FROM owner)`)),
  ])
  if (!result.meta.changes) throw 409
  return { deleted: true, locked: true }
}

// Use only after a guarded owner update with a fresh server-generated stamp.
export function revokeExternal(db, ownerId, stamp) {
  const authorized = 'EXISTS(SELECT 1 FROM owner WHERE id=? AND stamp=?)'
  return [
    db('UPDATE team_members SET active=0 WHERE active=1 AND owner_id=? AND '+authorized, ownerId, ownerId, stamp),
    db('DELETE FROM shares WHERE owner_id=? AND '+authorized, ownerId, ownerId, stamp),
    db('DELETE FROM file_tickets WHERE '+authorized, ownerId, stamp),
  ]
}

export async function recoveryReauth(secret,u,currentHash) {
  if (!validHash(currentHash)) throw 400
  await authenticate(await hmac(secret),u,u.email,currentHash)
}
export async function recoveryVerifier(secret,u,newHash,wrapped) {
  if (!validHash(newHash) || !validWrap(wrapped) || wrapped===u.wrapped) throw 400
  const next = await verifier(await hmac(secret),u.email,newHash)
  if (next===u.verifier) throw 400
  return next
}

export async function updateSecurity(db, secret, u, access, action, b) {
  if (!b || typeof b !== 'object' || !validHash(b.currentHash)) throw 400
  const key = await hmac(secret)
  await authenticate(key, u, u.email, b.currentHash)
  if (action === 'reset-access') {
    if (b.confirmation !== 'RESET') throw 400
    const factor = u.mfa_enabled ? await deletionFactor(db, secret, u, b.code) : null
    // The unpredictable stamp gates every later statement in the same batch.
    // Only a successful authenticated update can establish it. That update
    // also invalidates sessions. Failure restores the entire previous state.
    const stamp = crypto.randomUUID()
    const authorized = 'EXISTS(SELECT 1 FROM owner WHERE id=? AND stamp=?)'
    const [owner] = await db.batch([
      db(`UPDATE owner SET stamp=?,updated=strftime('%Y-%m-%dT%H:%M:%fZ',max(julianday('now'),julianday(updated)+1.0/86400000))
          WHERE id=? AND stamp=?
          AND EXISTS(SELECT 1 FROM sessions WHERE access=? AND expires>?)
          AND ${factor ? 'EXISTS(SELECT 1 FROM mfa WHERE generation=? AND last_step<?)' : 'NOT EXISTS(SELECT 1 FROM mfa)'}`,
        stamp, u.id, u.stamp, access, Math.floor(Date.now()/1000),
        ...(factor ? [factor.generation, factor.counter] : [])),
      ...(factor ? [db('UPDATE mfa SET last_step=? WHERE generation=? AND '+authorized,
        factor.counter, factor.generation, u.id, stamp)] : []),
      ...revokeExternal(db,u.id,stamp),
    ])
    if (!owner.meta.changes) throw 409
    return { locked: true, reset: true }
  }
  if (action === 'delete') return deleteOwner(db, secret, u, access, b)
  if (action === 'enable') {
    await enable(db, secret, key, u, access, b)
    return { locked: true }
  }
  if (action === 'disable' && !u.mfa_enabled) throw 409
  if (
    action === 'password' &&
    (!validHash(b.newHash) || b.newHash === b.currentHash || !validWrap(b.key) || b.key === u.wrapped)
  )
    throw 400
  const now = () => Math.floor(Date.now() / 1000)
  if (u.mfa_enabled) {
    const recovering =
      action === 'disable' &&
      !b.code &&
      (await db('SELECT 1 FROM recovery_sessions WHERE access=? AND valid_until>?', access, now()).first())
    if (!recovering) await consume(db, secret, key, u, b.code)
  }
  const guard = 'stamp=? AND EXISTS (SELECT 1 FROM sessions WHERE access=? AND expires>?)'
  let result
  if (action === 'disable') {
    result = await db(
      'DELETE FROM mfa WHERE EXISTS (SELECT 1 FROM owner WHERE ' + guard + ')',
      u.stamp,
      access,
      now(),
    ).run()
  } else {
    const stamp = crypto.randomUUID(),
      updated = new Date().toISOString()
    const password = action === 'password'
    if (!password && action !== 'revoke') throw 404
    const fields = password ? 'verifier=?, wrapped=?, ' : ''
    const args = password ? [await verifier(key, u.email, b.newHash), b.key] : []
    result = await db(
      'UPDATE owner SET ' + fields + 'stamp=?,updated=? WHERE ' + guard,
      ...args,
      stamp,
      updated,
      u.stamp,
      access,
      now(),
    ).run()
  }
  if (!result.meta.changes) throw 409
  return { locked: true }
}
