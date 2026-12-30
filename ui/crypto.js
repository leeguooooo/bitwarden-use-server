// Interoperable personal vault: PBKDF2-SHA256 and Bitwarden EncString type 2.
const subtle = crypto.subtle
const utf8 = new TextEncoder()
const bytes = (s) => utf8.encode(s)
export const random = (n) => crypto.getRandomValues(new Uint8Array(n))
export function base64(data) {
  const input = new Uint8Array(data)
  const out = []
  for (let i = 0; i < input.length; i += 8192) out.push(String.fromCharCode(...input.subarray(i, i + 8192)))
  return out.join('')
}
export const b64 = (data) => btoa(base64(data))
function un64(s) {
  const raw = atob(s)
  const result = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) result[i] = raw.charCodeAt(i)
  return result
}
function join(iv, ct) {
  const input = new Uint8Array(iv.length + ct.length)
  input.set(iv)
  input.set(ct, iv.length)
  return input
}
async function derive(raw, salt, iterations) {
  const key = await subtle.importKey('raw', raw, 'PBKDF2', false, ['deriveBits'])
  return new Uint8Array(
    await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256),
  )
}
const macKey = (raw) =>
  subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
const sign = async (k, data) => new Uint8Array(await subtle.sign('HMAC', k, data))
export async function identity(email, pass) {
  const master = await derive(bytes(pass), bytes(email.trim().toLowerCase()), 600000)
  const key = await macKey(master)
  const expand = (label) => sign(key, bytes(label + '\x01'))
  return {
    hash: b64(await derive(master, bytes(pass), 1)),
    wrap: new Uint8Array([...(await expand('enc')), ...(await expand('mac'))]),
  }
}
const aes = (key) => subtle.importKey('raw', key.slice(0, 32), 'AES-CBC', false, ['encrypt', 'decrypt'])
export async function seal(key, data) {
  if (key.length !== 64) throw Error('Invalid key')
  const iv = random(16)
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv }, await aes(key), data))
  const tag = await sign(await macKey(key.slice(32)), join(iv, ct))
  return '2.' + [iv, ct, tag].map(b64).join('|')
}
export async function open(key, s) {
  if (key.length !== 64 || !s.startsWith('2.')) throw Error('Unsupported encryption')
  const [iv, ct, tag, ...rest] = s.slice(2).split('|').map(un64)
  if (
    rest.length ||
    iv.length !== 16 ||
    !(await subtle.verify('HMAC', await macKey(key.slice(32)), tag, join(iv, ct)))
  )
    throw Error('Authentication failed')
  return new Uint8Array(await subtle.decrypt({ name: 'AES-CBC', iv }, await aes(key), ct))
}
export async function registration(email, pass) {
  if (pass.length < 14) throw Error('主密码至少 14 个字符')
  const { hash, wrap } = await identity(email, pass)
  const userKey = random(64)
  const pair = await subtle.generateKey(
    { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['encrypt', 'decrypt'],
  )
  return {
    email,
    kdf: 0,
    kdfIterations: 600000,
    masterPasswordHash: hash,
    key: await seal(wrap, userKey),
    keys: {
      publicKey: b64(await subtle.exportKey('spki', pair.publicKey)),
      encryptedPrivateKey: await seal(userKey, await subtle.exportKey('pkcs8', pair.privateKey)),
    },
  }
}
export async function transform(key, item, decrypt) {
  const result = structuredClone(item)
  // The official client discards item-key URIs without an encrypted digest.
  // Keep this transport metadata outside the portable plaintext model.
  const checksum = async (uri) => b64(await subtle.digest('SHA-256', bytes(uri)))
  const uris = result.login?.uris || []
  if (!decrypt) {
    for (const entry of uris) {
      if (typeof entry?.uri === 'string') entry.uriChecksum = await checksum(entry.uri)
    }
  }
  const crypt = async (value) =>
    decrypt ? new TextDecoder().decode(await open(key, value)) : seal(key, bytes(value))
  const visit = async (obj) => {
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'object' && v) await visit(v)
      else if (
        typeof v === 'string' &&
        !['passwordRevisionDate', 'creationDate', 'lastUsedDate', 'lastUsed', 'lastModifiedDate'].includes(k)
      )
        obj[k] = await crypt(v)
    }
  }
  for (const k of [
    'name',
    'notes',
    'login',
    'card',
    'identity',
    'secureNote',
    'sshKey',
    'fields',
    'passwordHistory',
  ]) {
    if (typeof result[k] === 'string') result[k] = await crypt(result[k])
    else if (result[k]) await visit(result[k])
  }
  if (decrypt) {
    for (const entry of uris) {
      if (entry?.uriChecksum != null && entry.uriChecksum !== (await checksum(entry.uri)))
        throw Error('URI checksum mismatch')
      if (entry) delete entry.uriChecksum
    }
  }
  return result
}
