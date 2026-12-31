import { personalAccess } from './personal-access.js'
import { references, structure, structuredField } from './fields.js'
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
    !personalAccess(item) ||
    item.folderId != null ||
    item.edit === false ||
    !empty(item.attachments) ||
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

// Storage trims a folder name on creation. A backup must restore it verbatim.
// Do not silently merge distinct source paths or disclose them in an error.
function checkedFolderName(name) {
  if (typeof name !== 'string' || !name || name !== name.trim() || encoder.encode(name).length > 512)
    throw Error('文件夹名不能为空、首尾不能有空白，且不能超过 512 个 UTF-8 字节。请在源库改名后重新备份。')
  return name
}

// Names and contents live only inside the authenticated backup payload.
// Folder IDs and attachment encryption keys are never portable across accounts.
function fromBackup(item) {
  if (!object(item)) throw unsupported()
  const { folderName, files, ...entry } = item
  const out = portable(entry)
  if (folderName != null) out.folderName = checkedFolderName(folderName)
  if (files != null) {
    if (!Array.isArray(files) || !files.length) throw unsupported()
    for (const f of files) {
      if (
        !object(f) ||
        typeof f.name !== 'string' ||
        !f.name ||
        encoder.encode(f.name).length > 255 ||
        /[\/\\:\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(f.name) ||
        f.name.trim().startsWith('.') ||
        f.name !== f.name.trim() ||
        Object.keys(f).length !== 2 ||
        typeof f.data !== 'string' ||
        f.data.length > 1398104
      )
        throw unsupported()
      const bytes=decode(f.data)
      try {
        if (bytes.length>1048576) throw unsupported()
      } finally { bytes.fill(0) }
    }
    out.files = files
  }
  return out
}

function candidateKey(item,files) {
  return JSON.stringify([fingerprint(item),files.map(file=>file.name).sort()])
}
async function snapshot(items, vault, exporting = false, refs = new Set(), source) {
  const candidates=source && new Set(source.map(({files=[],...item})=>candidateKey(item,files)))
  const result = []
  let length = 0
  const folders =
    items.some((i) => i?.folderId != null) && vault?.storage
      ? new Map((await vault.storage().folders()).map((f) => [f.id, f.name]))
      : null
  for (const item of items) {
    if (!object(item)) throw unsupported()
    const { folderId, attachments, ...entry } = item
    const out = portable(entry)
    // Only referenced targets need an alias. It lives in the encrypted
    // field array, never in the target's write ID. Works for cycles as well.
    if (refs.has(item.id) && !(out.fields || []).some(f => {
      const meta = structure(f)
      return meta?.kind === 'anchor' && meta.value === item.id
    })) {
      if (out.fields?.length >= 512) throw unsupported()
      out.fields = [...(out.fields || []), structuredField('anchor',item.id)]
    }
    if (folderId != null) {
      if (!folders?.has(folderId)) throw unsupported()
      const name = folders.get(folderId)
      // Unrelated pre-existing folders on the target are never recreated.
      out.folderName = exporting ? checkedFolderName(name) : name
    }
    if (!arrayOrNull(attachments)) throw unsupported()
    if (candidates && !candidates.has(candidateKey(out,(attachments || []).map(file=>({name:file.fileName})))))
      continue
    if (attachments?.length) {
      if (!vault?.storage) throw unsupported()
      out.files = []
      for (const file of attachments) {
        const bytes = await vault.storage().download(item, file)
        try {
          length += bytes.length
          if (exporting && length > maxSize * 0.75) throw Error('备份文件将超过 32 MiB')
          out.files.push({ name: file.fileName, data: encode(bytes) })
        } finally {
          bytes.fill(0)
        }
      }
    }
    if (exporting && out.files) fromBackup(out)
    result.push(out)
  }
  return result
}

export async function createBackup(items, password, vault) {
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
  const payload = { createdAt: new Date().toISOString(), items: await snapshot(items, vault, true, references(items)) }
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

// No vault or restore plan is involved. Return only summary data, even for
// duplicate items, empty files and same-name attachments.
export async function verifyBackup(text,password) {
  const payload=await readBackup(text,password)
  let attachments=0, bytes=0
  for (const row of payload.items) {
    const {files}=fromBackup(row)
    for (const {data} of files || []) {
      attachments++
      // fromBackup accepted only canonical padded Base64.
      bytes+=data.length/4*3-(data.endsWith('==')?2:data.endsWith('=')?1:0)
    }
  }
  return {createdAt:payload.createdAt,total:payload.items.length,attachments,bytes}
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

function fingerprint(item) {
  const normalized = canonical(item)
  if (normalized.files)
    normalized.files.sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : a.data < b.data ? -1 : a.data > b.data ? 1 : 0,
    )
  return JSON.stringify(normalized)
}

// Subtract a multiset, so a user who stored two identical entries gets
// two back on a fresh vault and exactly one more if one is already present.
function missing(source, current) {
  const counts = new Map()
  for (const item of current) {
    const key = fingerprint(item)
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  return source.filter((item) => {
    const key = fingerprint(item)
    const count = counts.get(key) || 0
    if (count) counts.set(key, count - 1)
    return !count
  })
}

export async function previewBackup(text, password, current, vault) {
  const active=vault?.backupSession?.()
  const payload = await readBackup(text, password)
  const source = payload.items.map(fromBackup)
  const items = missing(source, await snapshot(current, vault, false, references(source),source))
  const plan = {
    createdAt: payload.createdAt,
    total: source.length,
    duplicates: source.length - items.length,
    items: structuredClone(items),
    unsupported: 0,
    reasons: {},
  }
  if (active && !active()) throw Error('请重新预览备份')
  plans.set(plan, { source, approved: fingerprint(items),target:vault,active })
  return plan
}

function saveComplete(vault,item,files) {
  if (!files?.length) return vault.save(item)
  if (!vault.saveWithFiles) throw unsupported()
  function* sources() {
    for (const file of files) {
      const bytes=decode(file.data)
      try { yield new File([bytes],file.name) }
      finally { bytes.fill(0) }
    }
  }
  return vault.saveWithFiles(item,sources())
}

export async function restoreBackup(vault, plan) {
  const state = plans.get(plan)
  const check=()=>{
    if ((state.target && state.target!==vault) || (state.active && !state.active())) throw Error('请重新预览备份')
  }
  if (!state || state.approved !== fingerprint(plan.items)) throw Error('请重新预览备份')
  plans.delete(plan)
  check()
  if (!plan.items.length) return 0
  const approved = structuredClone(plan.items)
  const pending = missing(state.source, await snapshot(await vault.list(), vault, false, references(state.source),state.source))
  if (missing(pending, approved).length) throw Error('目标密码库已变化，请重新预览备份')
  check()
  const largest=pending.reduce((max,item)=>Math.max(max,item.files?.length || 0),0)
  if (largest) {
    let capability
    try { capability=await vault.request('/v1/attachment-sets') } catch { /* The old server cannot commit sets. */ }
    check()
    if (capability?.protocol!=='attachment-set-v1' || !Number.isInteger(capability.maxManifestBytes) ||
        capability.maxManifestBytes<largest*39+1) throw Error('恢复附件前请先升级服务端和数据库，再重新预览备份')
  }
  let saved = 0
  try {
    const folders = new Map()
    if (pending.some((item) => item.folderName != null)) {
      for (const f of await vault.storage().folders()) folders.set(f.name, f.id)
    }
    for (const { folderName, files, ...item } of pending) {
      check()
      if (folderName != null) {
        if (!folders.has(folderName))
          folders.set(folderName, (await vault.storage().createFolder(folderName)).id)
        item.folderId = folders.get(folderName)
      }
      check()
      await saveComplete(vault,item,files)
      check()
      saved++
    }
    if (missing(state.source, await snapshot(await vault.list(), vault, false, references(state.source),state.source)).length) throw Error()
  } catch {
    throw Error('已收到 ' + saved + ' 条写入确认，恢复未能完整核验。请同步后重新预览备份。')
  }
  return saved
}

// Project onto the same portable representation as backup/restore. The source
// ID and encryption key never become inputs to the create request.
export async function duplicateItem(vault, original, name) {
  if (!vault || vault.offline || !original?.id || !original.revisionDate ||
      original.login?.fido2Credentials?.length || typeof name !== 'string' || !name.trim())
    throw unsupported()
  const active=vault.backupSession?.()
  const fresh = (await vault.list()).find(row => row.id === original.id)
  if (!fresh || fresh.revisionDate !== original.revisionDate) throw Error('数据已变更，请刷新')
  if (fresh.login?.fido2Credentials?.length) throw unsupported()
  const [source] = await snapshot([fresh], vault)
  // A copy is a different target. Keep its outgoing references only.
  if (source.fields) source.fields = source.fields.filter(f => structure(f)?.kind !== 'anchor')
  const { files, folderName, ...content } = source
  const current = await vault.request('/v1/items/' + fresh.id)
  if ((active && !active()) || current.revisionDate !== fresh.revisionDate) throw Error('数据已变更，请刷新')
  try {
    const row = await saveComplete(vault,{ ...content, name, folderId: fresh.folderId ?? null },files)
    if (!row.id || row.id === original.id || !row.key || row.key === fresh.key) throw Error()
    const id = row.id, wrapped = row.key
    const saved = (await vault.list()).find(item => item.id === id)
    if (!saved || saved.folderId !== fresh.folderId || saved.key !== wrapped) throw Error()
    const [readBack] = await snapshot([saved], vault)
    if (fingerprint(readBack) !== fingerprint({ ...source, name })) throw Error()
    return id
  } catch {
    // A write may have succeeded before a timeout. Never retry or erase a potentially edited copy.
    throw Error('副本未能核验，请先同步并检查条目和附件，再决定是否重试。')
  }
}
