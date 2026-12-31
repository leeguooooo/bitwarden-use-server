// Cache only a single authenticated snapshot. Never persist a session or vault key.
import { random } from './crypto.js'

const utf8 = new TextEncoder()
const prefix = 'bwu:offline:v1:'
export async function cacheId(origin, email) {
  const account = JSON.stringify([origin, email.trim().toLowerCase()])
  const hash = await crypto.subtle.digest('SHA-256', utf8.encode(account))
  return prefix + btoa(String.fromCharCode(...new Uint8Array(hash)))
}

export async function cacheKey(wrap, id) {
  const material = await crypto.subtle.importKey('raw', wrap, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: utf8.encode(id), info: utf8.encode(prefix) },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

function encode(bytes) {
  // Avoid large argument lists on mobile.
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}

export async function encryptSnapshot(key, id, items, at, binding) {
  const iv = random(12)
  const bytes = utf8.encode(JSON.stringify({ items, at, binding }))
  try {
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: utf8.encode(id) },
      key,
      bytes,
    )
    return encode(iv) + '.' + encode(new Uint8Array(encrypted))
  } finally {
    bytes.fill(0)
  }
}

export async function decryptSnapshot(key, id, value) {
  const [nonce, ciphertext, ...extra] = value.split('.')
  const decode = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
  const iv = decode(nonce)
  if (extra.length || iv.length !== 12 || !ciphertext) throw Error('离线缓存格式无效')
  const bytes = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: utf8.encode(id) },
      key,
      decode(ciphertext),
    ),
  )
  try {
    const result = JSON.parse(new TextDecoder().decode(bytes))
    if (!Array.isArray(result.items) || typeof result.at !== 'string') throw Error('离线缓存格式无效')
    return result
  } finally {
    bytes.fill(0)
  }
}

export function deviceStorage() {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}
