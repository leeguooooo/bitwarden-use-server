import { previousImport } from './onepux.js'
import { documentFor, attachDocument } from './import-documents.js'
export { generatePassword as password } from './generate.js'
export function matches(item, url) {
  if (!url || item?.type !== 1 || item.reprompt || !Array.isArray(item.login?.uris)) return false
  let page
  try {
    page = new URL(url)
  } catch {
    return false
  }
  if (page.protocol !== 'https:' || page.username || page.password) return false
  return item.login.uris.some((rule) => {
    if (typeof rule?.uri !== 'string') return false
    let saved
    try {
      saved = new URL(rule.uri)
    } catch {
      return false
    }
    if (saved.protocol !== 'https:' || saved.username || saved.password || saved.origin !== page.origin)
      return false
    switch (rule.match) {
      case null:
      case undefined:
      case 0:
      case 1:
        return true
      case 2:
        return page.href.startsWith(saved.href)
      case 3:
        return page.href === saved.href
      default:
        return false // Regex, Never and future policies require manual selection.
    }
  })
}
const kinds = ['','login','note','card','identity','ssh']
const fold = (s) => String(s).normalize('NFC').toLowerCase()

export function tagsFor(item) {
  const values = (item.fields || [])
    .filter(f => f?.type === 0 && f.linkedId == null && typeof f.value === 'string' &&
      ['KeyTomo Tag','1Password Tag'].includes(f.name))
    .map(f => f.value.trim())
    .filter(Boolean)
  return [...new Set(values)]
}

export function search(items, query, website) {
  const words = fold(query).match(/(?:[^\s"]+|"[^"]*")+/gu) || []
  const matchers = words.map((raw) => {
    const word = raw.replace(/"([^"]*)"/g, '$1')
    const colon = word.indexOf(':')
    if (colon > 0 && colon < word.length-1) {
      const filter = word.slice(0,colon)
      const value = word.slice(colon+1)
      if (filter === 'tag') return i => tagsFor(i).some(tag => {
        const name = fold(tag)
        return name === value || name.startsWith(value + '/')
      })
      if (filter === 'type' && kinds.includes(value)) return i => kinds[i.type] === value
      if (filter === 'user') return i => fold(i.login?.username || '').includes(value)
      if (filter === 'title') return i => fold(i.name).includes(value)
      if (filter === 'is' && value === 'favorite') return i => !!i.favorite
      if (filter === 'has' && value === 'file') return i => !!i.attachments?.length
    }
    return (_, haystack) => haystack.includes(word)
  })
  return items
    .filter((i) => {
      const haystack = fold([i.name, i.login?.username, ...(i.login?.uris || []).map((v) => v.uri)].join(' '))
      return matchers.every(m => m(i,haystack))
    })
    .sort(
      (a, b) =>
        Number(matches(b, website)) - Number(matches(a, website)) ||
        Number(!!b.favorite) - Number(!!a.favorite) ||
        a.name.localeCompare(b.name),
    )
}

// Only project portable, editable data. Never pass an exported id, wrapped
// item key or revision to Vault.save: those would select the update path.
const types = [null, 'login', 'secureNote', 'card', 'identity', 'sshKey']
const portable = ['type', 'name', 'favorite', 'notes', 'fields', 'passwordHistory', ...types.slice(1)]
const sourceKeys = new Set([
  ...portable,
  'id',
  'folderId',
  'creationDate',
  'revisionDate',
  'deletedDate',
  'organizationId',
  'collectionIds',
  'reprompt',
  'attachments',
  'lastUsedDate',
  'object',
])
const record = (x) => !!x && typeof x === 'object' && !Array.isArray(x)
const string = (x) => typeof x === 'string'
const nullable = (x, check) => x == null || check(x)
const optionalList = (x, check) => x == null || (Array.isArray(x) && x.every(check))
const emptyList = (x) => x == null || (Array.isArray(x) && !x.length)
const timestamp = (x) =>
  string(x) && /^\d{4}-\d\d-\d\dT[\d:.+-]+Z?$/.test(x) && Number.isFinite(Date.parse(x))
const shape = (obj, schema) =>
  record(obj) &&
  Object.entries(obj).every(([key, value]) => Object.hasOwn(schema, key) && nullable(value, schema[key]))
const uri = (x) =>
  shape(x, { uri: string, match: (n) => Number.isInteger(n) && n >= 0 && n <= 5 }) && string(x.uri)
const field = (x) =>
  shape(x, { type: Number.isInteger, name: string, value: string, linkedId: Number.isInteger }) &&
  [0, 1, 2, 3].includes(x.type)
const history = (x) => shape(x, { password: string, lastUsedDate: timestamp }) && string(x.password)
const textData = (keys) => Object.fromEntries(keys.split(' ').map((k) => [k, string]))
const schema = {
  login: {
    username: string,
    password: string,
    totp: string,
    uris: (v) => optionalList(v, uri),
    passwordRevisionDate: timestamp,
    autofillOnPageLoad: (v) => typeof v === 'boolean',
    fido2Credentials: emptyList,
  },
  secureNote: { type: (v) => v === 0 },
  card: textData('cardholderName brand number expMonth expYear code'),
  identity: textData(
    'title firstName middleName lastName address1 address2 address3 city state postalCode country company email phone ssn username passportNumber licenseNumber',
  ),
  sshKey: textData('publicKey privateKey fingerprint keyFingerprint'),
}
function problem(i) {
  if (!record(i) || !Number.isInteger(i.type) || !types[i.type] || !string(i.name) || !i.name.trim())
    return 'invalid'
  if (i.organizationId != null || !emptyList(i.collectionIds)) return 'shared'
  if (i.deletedDate != null) return 'deleted'
  if (i.reprompt != null && i.reprompt !== 0) return 'reprompt'
  if (!emptyList(i.attachments)) return 'attachment'
  if (!emptyList(i.login?.fido2Credentials)) return 'passkey'
  if (Object.keys(i).some((k) => !sourceKeys.has(k))) return 'unknown'
  const kind = types[i.type]
  if (
    !shape(i[kind], schema[kind]) ||
    types.some((k) => k && k !== kind && i[k] != null) ||
    !optionalList(i.fields, field) ||
    !optionalList(i.passwordHistory, history) ||
    !nullable(i.notes, string) ||
    !nullable(i.favorite, (x) => typeof x === 'boolean')
  )
    return 'invalid'
  return null
}
function project(item) {
  const entry = { favorite: false }
  for (const k of portable) if (item[k] != null) entry[k] = structuredClone(item[k])
  return entry
}
// Compare all portable values locally, including changed passwords and notes.
// Ignore server-added nulls, empty collections and object property order.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (!record(value)) return value
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .filter((k) => value[k] != null && !emptyList(value[k]))
      .map((k) => [k, canonical(value[k])]),
  )
}
function fingerprint(item) {
  return JSON.stringify(canonical(project(item)))
}
// Group only known editable records with equivalent data. Exclude files,
// restricted records and passkeys, and never return the comparison strings.
export function duplicateIds(items) {
  const seen = new Map(), ids = new Set()
  for (const item of items) {
    const { key, object, edit, viewPassword, organizationUseTotp, ...payload } = item
    if (edit === false || viewPassword === false || organizationUseTotp || problem(payload)) continue
    const signature = JSON.stringify([item.folderId ?? null, fingerprint(payload)])
    if (seen.has(signature)) {
      ids.add(seen.get(signature))
      ids.add(item.id)
    } else seen.set(signature, item.id)
  }
  return ids
}
export function preview(json, current, { folderMode = 'skip' } = {}) {
  if (
    !record(json) ||
    (json.encrypted !== undefined && json.encrypted !== false) ||
    !Array.isArray(json.items) ||
    !optionalList(
      json.folders,
      (f) => record(f) && string(f.id) && !!f.id && string(f.name) && !!f.name.trim(),
    )
  )
    throw Error('需要 Bitwarden 未加密的个人 JSON 导出文件')
  if (!['skip', 'field'].includes(folderMode)) throw Error('文件夹导入选项无效')
  const folders = new Map()
  for (const f of json.folders || []) {
    if (folders.has(f.id)) throw Error('导出文件含重复文件夹 ID')
    folders.set(f.id, f.name)
  }
  const seen = new Set(current.map(fingerprint))
  const plan = { items: [], duplicates: 0, unsupported: 0, reasons: {}, mappedFolders: 0 }
  for (const item of json.items) {
    let reason = problem(item)
    if (!reason && item.folderId != null) {
      if (folderMode !== 'field' || !folders.has(item.folderId)) reason = 'folder'
      else if (item.fields?.some((f) => f.name === 'Bitwarden folder')) reason = 'fieldConflict'
    }
    if (reason) {
      plan.unsupported++
      plan.reasons[reason] = (plan.reasons[reason] || 0) + 1
      continue
    }
    const entry = project(item)
    if (item.folderId != null) {
      entry.fields ??= []
      entry.fields.push({ type: 0, name: 'Bitwarden folder', value: folders.get(item.folderId) })
    }
    const doc = documentFor(item)
    // Binary comparisons require a download. Defer only documents to the
    // async preview, and keep the bytes out of JSON and the item codec.
    if (doc) {
      attachDocument(entry,doc.name,doc.bytes)
      plan.items.push(entry)
      continue
    }
    const key = fingerprint(entry)
    const flat = previousImport(item)
    if (seen.has(key) || (flat && seen.has(fingerprint(flat)))) {
      plan.duplicates++
      continue
    }
    seen.add(key)
    if (item.folderId != null) plan.mappedFolders++
    plan.items.push(entry)
  }
  return plan
}
function docKey(entry, fileName) {
  return JSON.stringify([fingerprint(entry),fileName])
}

async function contentId(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
    value=>value.toString(16).padStart(2,'0')).join('')
}

export async function compareDocuments(vault, plan, current) {
  const wanted = new Set()
  for (const item of plan.items) {
    const doc=documentFor(item)
    if (doc) wanted.add(docKey(item,doc.name))
  }
  if (!wanted.size) return plan
  const seen = new Set()
  for (const item of current) {
    if (item.attachments?.length!==1 || item.reprompt || item.organizationId || item.viewPassword===false) continue
    const file=item.attachments[0]
    const key=docKey(item,file.fileName)
    if (!wanted.has(key)) continue
    const bytes=await vault.storage().download(item,file)
    try { seen.add(key+' '+await contentId(bytes)) } finally { bytes.fill(0) }
  }
  const items=[]
  let documents=0, documentBytes=0
  for (const item of plan.items) {
    const doc=documentFor(item)
    if (doc) {
      const key=docKey(item,doc.name)+' '+await contentId(doc.bytes)
      if (seen.has(key)) continue
      seen.add(key)
      documents++
      documentBytes+=doc.bytes.length
    }
    items.push(item)
  }
  return {...plan,items,documents,documentBytes,duplicates:plan.duplicates+plan.items.length-items.length}
}

export async function migrate(vault, plan) {
  if (!plan.items.length) return 0
  const current=await vault.list()
  const seen=new Set(current.map(fingerprint))
  const pending=await compareDocuments(vault,plan,current)
  let saved=0
  for (const item of pending.items) {
    if (problem(item) || item.folderId != null) throw Error('导入预览已失效，请重新预览')
    const doc=documentFor(item)
    const key=fingerprint(item)
    if (!doc && seen.has(key)) continue
    try {
      if (doc) {
        const row=await vault.saveDocument(project(item),new File([doc.bytes],doc.name))
        if (!row.id || row.attachments?.length!==1) throw Error()
        const restored=await vault.storage().download(row,row.attachments[0])
        try {
          if (restored.length!==doc.bytes.length || !restored.every((byte,i)=>byte===doc.bytes[i])) throw Error()
        } finally { restored.fill(0) }
      } else {
        await vault.save(project(item))
        seen.add(key)
      }
    } catch {
      throw Error('已确认导入 ' + saved + ' 条，当前条目状态未知。请同步后重新预览。')
    }
    saved++
  }
  return saved
}

// Retain the previous value only with per-edit consent. Never trim imported history.
export function updateLoginPassword(item, value, keep, now = new Date()) {
  const before = item.login.password
  if (before === value) return
  if (keep && before) {
    item.passwordHistory = [
      { password: before, lastUsedDate: now.toISOString() },
      ...(item.passwordHistory || []),
    ]
  }
  item.login.password = value
  if (before || value) item.login.passwordRevisionDate = now.toISOString()
}

// Paths share search's NFC and case folding. A slash always separates levels.
function checkedPath(path) {
  if (!path || path.length > 180 || /["\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(path) ||
      path.split('/').some(part => !part || part !== part.trim())) throw RangeError('Invalid tag path')
  return path
}
export function tagTree(items) {
  const paths = new Map()
  for (const item of items) {
    const seen = new Set()
    for (const tag of tagsFor(item)) {
      try { checkedPath(tag) } catch { continue }
      let path = ''
      for (const part of tag.split('/')) {
        path += (path ? '/' : '') + part
        const id = fold(path)
        if (seen.has(id)) continue
        seen.add(id)
        if (!paths.has(id)) paths.set(id, { path, count: 0 })
        paths.get(id).count++
      }
    }
  }
  return [...paths.values()].sort((a,b) => fold(a.path).localeCompare(fold(b.path)))
}
export function tagPlan(items, action, source, target) {
  if (!['add','rename','remove'].includes(action)) throw RangeError()
  if (action !== 'add') checkedPath(source)
  if (action !== 'remove') checkedPath(target)
  const old = action === 'add' ? '' : fold(source)
  if (action === 'rename' && (fold(target).startsWith(old + '/') || fold(target) === old)) throw RangeError()
  const plan = []
  for (const item of items) {
    const fields = item.fields || []
    const names = new Set(tagsFor(item).map(fold))
    let next
    if (action === 'add') {
      if (names.has(fold(target))) continue
      if (fields.length >= 512) throw RangeError()
      next = [...fields, {type:0, name:'KeyTomo Tag', value:target}]
    } else {
      let changed = false
      next = []
      for (const field of fields) {
        const [tag] = tagsFor({fields:[field]})
        if (!tag || !(fold(tag) === old || fold(tag).startsWith(old + '/'))) {
          next.push(field)
          continue
        }
        checkedPath(tag)
        changed = true
        if (action === 'remove') continue
        const tail = tag.split('/').slice(source.split('/').length)
        const value = checkedPath([target,...tail].join('/'))
        if (names.has(fold(value))) throw RangeError()
        next.push({...field, value})
      }
      if (!changed) continue
    }
    if (!item.id || !item.revisionDate) throw RangeError()
    plan.push({...item, fields:next})
  }
  return plan
}
