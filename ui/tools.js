import { personalAccess } from './personal-access.js'
import { previousImport } from './onepux.js'
import { documentFor, attachmentsFor, filesFor, transferFiles } from './import-documents.js'
export { generatePassword as password } from './generate.js'
export function matches(item, url) {
  if (!url || item?.type !== 1 || !personalAccess(item) || !Array.isArray(item.login?.uris)) return false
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

// These are local selectors only. A search result never grants permission
// to fill a page. The extension still checks the complete saved URI policy.
function queryWords(query) {
  return String(query).match(/(?:[^\s"]+|"[^"]*")+/gu) || []
}
function operator(raw) {
  const word=raw.replace(/"([^"]*)"/g,'$1')
  const exclude=word.startsWith('-')
  const start=exclude?1:0
  const colon=word.indexOf(':',start)
  if (colon<=start || colon===word.length-1) return null
  const name=fold(word.slice(start,colon))
  const input=word.slice(colon+1)
  const value=fold(input)
  if (['title','user','tag','site','file','after','before'].includes(name) ||
      (name==='type' && kinds.includes(value)) ||
      (name==='is' && ['favorite','untagged'].includes(value)) ||
      (name==='has' && ['file','otp'].includes(value)) ||
      (!exclude && name==='sort' && ['recent','oldest','title'].includes(value)))
    return {name,input,value,exclude}
  return null
}
export function searchControls(query) {
  const options={},rest=[]
  for (const raw of queryWords(query)) {
    const op=operator(raw)
    if (!op || op.exclude || raw.startsWith('"') || /[\r\n]/.test(op.input)) {
      rest.push(raw)
      continue
    }
    const key=op.name==='has'?'with'+op.value:op.name==='is'?op.value:op.name
    if (Object.hasOwn(options,key) ||
        (['after','before'].includes(key) && !Number.isFinite(day(op.input)))) rest.push(raw)
    else options[key]=['type','sort'].includes(key)?op.value:op.input
  }
  return {options,rest:rest.join(' ')}
}
function day(text) {
  if (!/^\d{4}-\d\d-\d\d$/.test(text)) return NaN
  const time=Date.parse(text+'T00:00:00Z')
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(text)?time:NaN
}
export function siteHost(text) {
  if (!text || /[\s\\\/?#@:%]/u.test(text)) return null
  try { return new URL('https://'+text).hostname.replace(/\.$/,'') || null } catch { return null }
}
function locations(item) {
  const result=[]
  for (const rule of item.login?.uris || []) {
    if (typeof rule?.uri!=='string') continue
    try {
      const u=new URL(rule.uri)
      if (['keytomo-app:','android:','androidapp:','iosapp:'].includes(u.protocol) && u.hostname) {
        result.push({host:null,text:u.protocol+'//'+u.hostname})
        continue
      }
      if (!['https:','http:'].includes(u.protocol) || u.username || u.password) continue
      result.push({host:u.hostname.replace(/\.$/,''),text:u.origin+u.pathname})
    } catch { /* Do not expose malformed or opaque URI contents through search. */ }
  }
  return result
}
function searchMatcher(raw) {
  const op=operator(raw)
  if (!op) {
    const text=fold(raw.replace(/"([^"]*)"/g,'$1'))
    return (_,links,plain)=>plain.includes(text)
  }
  const {name,value,exclude}=op
  let test
  if (name==='tag') test=i=>tagsFor(i).some(tag=>{
    const path=fold(tag)
    return path===value || path.startsWith(value+'/')
  })
  if (name==='type') test=i=>kinds[i.type]===value
  if (name==='user') test=i=>fold(i.login?.username || '').includes(value)
  if (name==='title') test=i=>fold(i.name).includes(value)
  if (name==='is') test=value==='favorite'?i=>!!i.favorite:i=>!tagsFor(i).length
  if (name==='has') test=value==='file'?i=>!!i.attachments?.length:i=>!!i.login?.totp
  if (name==='file') test=i=>i.attachments?.some(f=>typeof f?.fileName==='string' && fold(f.fileName).includes(value))
  if (name==='site') {
    const host=siteHost(value)
    if (!host) return ()=>false
    test=(_,links)=>links.some(link=>link.host===host)
  }
  if (name==='after' || name==='before') {
    const cutoff=day(value)
    if (!Number.isFinite(cutoff)) return ()=>false
    test=i=>name==='after'?Date.parse(i.revisionDate)>=cutoff:Date.parse(i.revisionDate)<cutoff
  }
  return exclude?(i,links)=>!test(i,links):test
}
export function search(items, query, website, {sort=true}={}) {
  let order
  const matchers=[]
  let needLinks=false
  for (const raw of queryWords(query)) {
    const op=operator(raw)
    if (op?.name==='sort') { order=op.value; continue }
    if (!op || op.name==='site') needLinks=true
    matchers.push(searchMatcher(raw))
  }
  const results=items.filter(i=>{
    if (!matchers.length) return true
    const links=needLinks?locations(i):[]
    const plain=needLinks?fold([i.name,i.login?.username,...links.map(link=>link.text)].join(' ')):''
    return matchers.every(match=>match(i,links,plain))
  })
  if (!sort) return results
  const dateOrder=(a,b)=>{
    const left=Date.parse(a.revisionDate),right=Date.parse(b.revisionDate)
    if (!Number.isFinite(left) || !Number.isFinite(right))
      return Number(Number.isFinite(right))-Number(Number.isFinite(left))
    return order==='recent'?right-left:left-right
  }
  return results.sort((a,b)=>{
    if (order) return (order==='title'?0:dateOrder(a,b)) || a.name.localeCompare(b.name)
    return Number(matches(b, website))-Number(matches(a, website)) ||
      Number(!!b.favorite)-Number(!!a.favorite) || a.name.localeCompare(b.name)
  })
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
    if (filesFor(item).length) {
      transferFiles(item,entry)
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
const filePlans=new WeakMap()
function docKey(entry,names) {
  return JSON.stringify([fingerprint(entry),names.sort()])
}
async function contentId(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
    value=>value.toString(16).padStart(2,'0')).join('')
}
// Include each name and digest together, with multiplicity. ZIP order and
// database order need not agree, even when two files have the same name.
async function fileKey(item,download) {
  const pairs=[]
  const files=download?item.attachments:filesFor(item)
  for (const file of files) {
    const bytes=download?await download(item,file):file.bytes
    try { pairs.push(JSON.stringify([download?file.fileName:file.name,await contentId(bytes)])) }
    finally { if (download) bytes.fill(0) }
  }
  return docKey(item,pairs)
}

export async function compareDocuments(vault,plan,current) {
  const wanted=new Set()
  for (const item of plan.items) {
    const files=filesFor(item)
    if (files.length) wanted.add(docKey(item,files.map(file=>file.name)))
  }
  if (!wanted.size) return plan
  const active=vault.backupSession?.()
  const seen=new Set()
  for (const item of current) {
    if (!item.attachments?.length || item.reprompt || item.organizationId || item.viewPassword===false) continue
    if (!wanted.has(docKey(item,item.attachments.map(f=>f.fileName)))) continue
    seen.add(await fileKey(item,(row,file)=>vault.storage().download(row,file)))
  }
  const items=[], approved=new Map()
  let documents=0,documentBytes=0,attached=0,attachedBytes=0
  for (const item of plan.items) {
    if (filesFor(item).length) {
      const key=await fileKey(item)
      if (seen.has(key)) continue
      seen.add(key)
      approved.set(item,key)
      const doc=documentFor(item)
      if (doc) { documents++; documentBytes+=doc.bytes.length }
      for (const file of attachmentsFor(item)) { attached++; attachedBytes+=file.bytes.length }
    }
    items.push(item)
  }
  const result={...plan,items,documents,documentBytes,attached,attachedBytes,
    duplicates:plan.duplicates+plan.items.length-items.length}
  filePlans.set(result,{vault,active,approved})
  return result
}

export async function migrate(vault,plan) {
  if (!plan.items.length) return 0
  const approval=filePlans.get(plan)
  const invalid=()=>{ throw Error('导入预览已失效，请重新预览') }
  const check=()=>{ if (approval && (approval.vault!==vault || (approval.active && !approval.active()))) invalid() }
  check()
  if (plan.documents!==undefined || plan.items.some(i=>filesFor(i).length)) {
    if (!approval) invalid()
    const rows=plan.items.filter(i=>filesFor(i).length)
    if (rows.length!==approval.approved.size) invalid()
    for (const item of rows) if (approval.approved.get(item)!==await fileKey(item)) invalid()
  }
  const current=await vault.list()
  const seen=new Set(current.map(fingerprint))
  const pending=await compareDocuments(vault,plan,current)
  check()
  if (pending.attached) {
    let capability
    try { capability=await vault.request('/v1/attachment-sets') } catch { /* No unsafe fallback. */ }
    if (capability?.protocol!=='attachment-set-v1' || !Number.isSafeInteger(capability.maxManifestBytes) ||
        pending.items.some(i=>filesFor(i).length*39+1>capability.maxManifestBytes))
      throw Error('导入附件前请升级服务端和数据库，然后重新预览')
  }
  let saved=0
  for (const item of pending.items) {
    check()
    if (problem(item) || item.folderId!=null) invalid()
    const files=filesFor(item)
    const key=fingerprint(item)
    if (!files.length && seen.has(key)) continue
    try {
      if (files.length) {
        const expected=approval.approved.get(item)
        if (expected!==await fileKey(item)) invalid()
        check()
        const sources=files.map(file=>new File([file.bytes],file.name))
        const row=attachmentsFor(item).length
          ?await vault.saveWithFiles(project(item),sources)
          :await vault.saveDocument(project(item),sources[0])
        check()
        const copy=await vault.readCommitted(row)
        if (copy.attachments?.length!==files.length ||
            expected!==await fileKey(copy,(entry,file)=>vault.storage().download(entry,file))) throw Error()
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
