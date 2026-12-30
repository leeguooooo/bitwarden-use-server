// Version 1 fixes the work factor and cipher suite. Do not execute KDF
// parameters supplied by a file. Changes require a new format version.
const encoder = new TextEncoder()
const format = 'bwu-backup'
const version = 1
const maxSize = 32 * 1024 * 1024
const plans = new WeakMap()
const invalid = () => Error('备份密码不正确或文件已损坏')
const unsupported = () => Error('存在不受支持的条目，已取消整份备份或恢复')
const object = (x) => x && typeof x === 'object' && !Array.isArray(x)
const arrayOrNull = (x) => x == null || Array.isArray(x)
const empty = (x) => x == null || (Array.isArray(x) && !x.length)

function encode(bytes) {
  if (bytes.toBase64) return bytes.toBase64()
  const chunks = []
  for (let i = 0; i < bytes.length; i += 0x6000) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 0x6000))))
  }
  return chunks.join('')
}

function decode(text) {
  if (typeof text !== 'string') throw invalid()
  const raw = atob(text)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = raw.charCodeAt(i)
  if (encode(bytes) !== text) throw invalid()
  return bytes
}

async function derive(password, salt) {
  const raw = encoder.encode(password)
  try {
    const material = await crypto.subtle.importKey('raw', raw, 'PBKDF2', false, ['deriveKey'])
    return await crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    )
  } finally {
    raw.fill(0)
  }
}

function params(header) {
  const iv = decode(header.iv)
  if (iv.length !== 12) throw invalid()
  return { name: 'AES-GCM', iv, additionalData: encoder.encode(JSON.stringify(header)), tagLength: 128 }
}

const editable = [
  'type',
  'name',
  'favorite',
  'notes',
  'login',
  'secureNote',
  'card',
  'identity',
  'sshKey',
  'fields',
  'passwordHistory',
]
const known = new Set([
  ...editable,
  'id',
  'revisionDate',
  'creationDate',
  'object',
  'organizationId',
  'folderId',
  'collectionIds',
  'attachments',
  'deletedDate',
  'reprompt',
  'key',
  'edit',
  'viewPassword',
  'organizationUseTotp',
])

// Only data Vault.save can persist. Foreign IDs would select the update
// endpoint. Wrapped item keys are scoped to the original vault.
function portable(item) {
  if (
    !object(item) ||
    Object.keys(item).some((k) => !known.has(k)) ||
    ![1, 2, 3, 4, 5].includes(item.type) ||
    typeof item.name !== 'string' ||
    item.organizationId != null ||
    item.folderId != null ||
    item.deletedDate != null ||
    item.reprompt ||
    item.organizationUseTotp ||
    item.viewPassword === false ||
    item.edit === false ||
    !empty(item.attachments) ||
    !empty(item.collectionIds) ||
    !arrayOrNull(item.fields) ||
    !arrayOrNull(item.passwordHistory) ||
    !arrayOrNull(item.login?.uris) ||
    (item.favorite != null && typeof item.favorite !== 'boolean')
  )
    throw unsupported()
  const out = { favorite: false }
  for (const field of editable) if (item[field] != null) out[field] = item[field]
  return out
}

export async function createBackup(items, password) {
  if (typeof password !== 'string' || password.trim().length < 14)
    throw Error('请使用至少 14 个字符的独立备份密码')
  if (!Array.isArray(items)) throw unsupported()
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const header = {
    format,
    version,
    salt: encode(salt),
    iv: encode(crypto.getRandomValues(new Uint8Array(12))),
  }
  const payload = { createdAt: new Date().toISOString(), items: items.map(portable) }
  const plain = encoder.encode(JSON.stringify(payload))
  try {
    if (plain.length > (maxSize - 256) * 0.75) throw Error('备份文件将超过 32 MiB')
    const encrypted = await crypto.subtle.encrypt(params(header), await derive(password, salt), plain)
    return JSON.stringify({ ...header, ciphertext: encode(new Uint8Array(encrypted)) })
  } finally {
    plain.fill(0)
  }
}

async function readBackup(text, password) {
  if (typeof text !== 'string' || text.length > maxSize || typeof password !== 'string') throw invalid()
  let plain
  try {
    const data = JSON.parse(text)
    if (data.format !== format || data.version !== version || Object.keys(data).length !== 5) throw invalid()
    const header = { format, version, salt: data.salt, iv: data.iv }
    const salt = decode(data.salt)
    const cipher = decode(data.ciphertext)
    if (salt.length !== 16 || cipher.length <= 16) throw invalid()
    plain = new Uint8Array(await crypto.subtle.decrypt(params(header), await derive(password, salt), cipher))
    const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain))
    if (
      typeof payload.createdAt !== 'string' ||
      new Date(payload.createdAt).toISOString() !== payload.createdAt ||
      !Array.isArray(payload.items)
    )
      throw invalid()
    return payload
  } catch {
    throw invalid()
  } finally {
    plain?.fill(0)
  }
}

function canonical(x) {
  if (Array.isArray(x)) return x.map(canonical)
  if (!object(x)) return x
  return Object.fromEntries(
    Object.keys(x)
      .sort()
      .map((k) => [k, canonical(x[k])]),
  )
}

const fingerprint = (item) => JSON.stringify(canonical(item))

// Subtract a multiset, so a user who stored two identical entries gets
// two back on a fresh vault and exactly one more if one is already present.
function missing(source, current) {
  const counts = new Map()
  for (const item of current) {
    const key = fingerprint(portable(item))
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  return source.filter((item) => {
    const key = fingerprint(item)
    const count = counts.get(key) || 0
    if (count) counts.set(key, count - 1)
    return !count
  })
}

export async function previewBackup(text, password, current) {
  const payload = await readBackup(text, password)
  const source = payload.items.map(portable)
  const items = missing(source, current)
  const plan = {
    createdAt: payload.createdAt,
    total: source.length,
    duplicates: source.length - items.length,
    items: structuredClone(items),
    unsupported: 0,
    reasons: {},
  }
  plans.set(plan, { source, approved: fingerprint(items) })
  return plan
}

export async function restoreBackup(vault, plan) {
  const state = plans.get(plan)
  if (!state || state.approved !== fingerprint(plan.items)) throw Error('请重新预览备份')
  plans.delete(plan)
  if (!plan.items.length) return 0
  const approved = structuredClone(plan.items)
  const pending = missing(state.source, await vault.list())
  if (missing(pending, approved).length) throw Error('目标密码库已变化，请重新预览备份')
  let saved = 0
  try {
    for (const item of pending) {
      await vault.save(item)
      saved++
    }
    if (missing(state.source, await vault.list()).length) throw Error()
  } catch {
    throw Error('已收到 ' + saved + ' 条写入确认，恢复未能完整核验。请同步后重新预览备份。')
  }
  return saved
}
