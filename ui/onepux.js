// 1Password's unencrypted export v3: https://support.1password.com/1pux-format/
// No extraction to disk. Validate all ZIP entries, including unimported files.
import { attachDocument, attachFiles } from './import-documents.js'
import { structure, structuredField } from './fields.js'

// Only headings generated here can be elided for comparison with older imports.
// Never remove a field because an untrusted export used a particular name.
const generatedHeadings = new WeakSet()
export function previousImport(item) {
  if (!item.fields?.some(field => generatedHeadings.has(field))) return null
  return {...item,fields:item.fields.filter(field => !generatedHeadings.has(field))}
}

const MiB = 1024 * 1024
const decoder = new TextDecoder('utf-8', { fatal: true })
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0)
  return n
})

function check(ok) {
  if (!ok) throw Error('Invalid or unsupported 1PUX archive')
}

function directory(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (p) => view.getUint16(p, true)
  const u32 = (p) => view.getUint32(p, true)
  let end = bytes.length - 22
  const min = Math.max(0, end - 65535)
  while (end >= min && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--
  check(end >= min && u32(end + 4) === 0)
  const count = u16(end + 10)
  const start = u32(end + 16)
  check(count >= 2 && count <= 4096 && count === u16(end + 8) && start + u32(end + 12) === end)
  const entries = [],
    names = new Set()
  let cursor = start,
    total = 0
  for (let i = 0; i < count; i++) {
    check(cursor + 46 <= end && u32(cursor) === 0x02014b50 && u16(cursor + 34) === 0)
    const flags = u16(cursor + 8),
      method = u16(cursor + 10)
    const crc = u32(cursor + 16),
      packed = u32(cursor + 20),
      size = u32(cursor + 24)
    const n = u16(cursor + 28),
      loc = u32(cursor + 42)
    check((method === 0 || method === 8) && !(flags & ~(method === 8 ? 0x80e : 0x808)))
    check(n && n <= 1024 && cursor + 46 + n <= end)
    const raw = bytes.subarray(cursor + 46, cursor + 46 + n)
    // A UTF-8 BOM would otherwise be silently removed from a ZIP path.
    check(!(raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf))
    const name = decoder.decode(raw)
    const key = name.normalize('NFC').toLowerCase().replace(/\/$/, '')
    check(
      !names.has(key) &&
        !/[\\:\x00-\x1f]/.test(name) &&
        key.split('/').every((x) => x && x !== '.' && x !== '..'),
    )
    names.add(key)
    check(name === 'export.attributes' || name === 'export.data' || name.startsWith('files/'))
    const limit = name === 'export.attributes' ? 65536 : name === 'export.data' ? 16 * MiB : 32 * MiB
    total += size
    check(size <= limit && total <= 64 * MiB && (!name.endsWith('/') || !size))
    check(method === 8 || packed === size)
    check(
      loc + 30 + n <= start && u32(loc) === 0x04034b50 && u16(loc + 6) === flags && u16(loc + 8) === method,
    )
    check(u16(loc + 26) === n && raw.every((v, j) => bytes[loc + 30 + j] === v))
    const data = loc + 30 + n + u16(loc + 28)
    let after = data + packed
    check(after <= start)
    const header = [crc, packed, size]
    const matches = (p, optional) =>
      header.every((v, j) => {
        const value = u32(p + 4 * j)
        return v === value || (optional && value === 0)
      })
    check(matches(loc + 14, flags & 8))
    if (flags & 8) {
      if (u32(after) === 0x08074b50) after += 4
      check(after + 12 <= start && matches(after, false))
      after += 12
    }
    entries.push({ name, loc, after, crc, method, size, body: bytes.subarray(data, data + packed) })
    cursor += 46 + n + u16(cursor + 30) + u16(cursor + 32)
  }
  check(cursor === end && names.has('export.attributes') && names.has('export.data'))
  entries.sort((a, b) => a.loc - b.loc)
  let offset = 0
  for (const e of entries) {
    check(e.loc === offset)
    offset = e.after
  }
  check(offset === start)
  return entries
}

async function unpack(entry, retain = false) {
  const file = entry.name.startsWith('files/')
  if (retain) check(file && entry.size <= MiB)
  const out = file && !retain ? null : new Uint8Array(entry.size)
  let offset = 0,
    crc = 0xffffffff
  function consume(chunk) {
    check(offset + chunk.length <= entry.size)
    out?.set(chunk, offset)
    offset += chunk.length
    for (let i = 0; i < chunk.length; i++) crc = crcTable[(crc ^ chunk[i]) & 255] ^ (crc >>> 8)
  }
  if (entry.method === 0) consume(entry.body)
  else {
    // Feed small compressed slices rather than queueing a whole expanded archive.
    let p = 0
    const input = new ReadableStream({
      pull(controller) {
        if (p >= entry.body.length) return controller.close()
        controller.enqueue(entry.body.subarray(p, p + 4096))
        p += 4096
      },
    })
    const reader = input.pipeThrough(new DecompressionStream('deflate-raw')).getReader()
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        consume(value)
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
  }
  check(offset === entry.size && (crc ^ 0xffffffff) >>> 0 === entry.crc)
  if (file) return out
  try {
    const json = decoder.decode(out)
    // Bound nesting and token density before JSON.parse allocates object graphs.
    let depth = 0,
      tokens = 0,
      quoted = false
    for (let i = 0; i < json.length; i++) {
      const c = json[i]
      if (quoted && c === '\\') i++
      else if (c === '"') quoted = !quoted
      else if (!quoted) {
        if (c === '[' || c === '{') check(++depth <= 40)
        if (c === ']' || c === '}') depth--
        if (c === ',' || c === ':') check(++tokens <= 600000)
      }
    }
    return JSON.parse(json)
  } finally {
    out.fill(0)
  }
}

const record = (value) => value && typeof value === 'object' && !Array.isArray(value)
function invalid() {
  throw 'invalid'
}
function unsupported() {
  throw 'unsupported'
}
function string(value) {
  if (typeof value !== 'string' || value.isWellFormed?.() === false) invalid()
  return value
}
function array(value) {
  if (value == null) return []
  if (!Array.isArray(value)) invalid()
  return value
}
function only(obj, keys) {
  if (!record(obj)) invalid()
  for (const key of Object.keys(obj)) {
    const v = obj[key]
    if (v == null || keys.includes(key)) continue
    if (/^(attachments|files|passkeys|fido2Credentials)$/i.test(key) && Array.isArray(v) && !v.length) continue
    unsupported()
  }
}
function detect(obj) {
  if (!obj || typeof obj !== 'object') return
  for (const [key, val] of Object.entries(obj)) {
    if (val == null || val === false || val === '' || (Array.isArray(val) && !val.length)) continue
    if (/passkey|webauthn|fido2/i.test(key)) throw 'passkeys'
    if (/^(attachments?|documentAttributes|documents?|files?|documentID|fileID)$/i.test(key))
      throw 'attachments'
    detect(val)
  }
}

const categories = new Map([
  ['001', [1, 'login', 'Login']],
  ['002', [3, 'card', 'Credit Card']],
  ['003', [2, 'secureNote', 'Secure Note']],
  ['004', [4, 'identity', 'Identity']],
  ['005', [1, 'login', 'Password']],
  ['006', [2, 'secureNote', 'Document']],
  ['114', [5, 'sshKey', 'SSH Key']],
  // Structured categories have no native Bitwarden type. Keep their values
  // as hidden fields in a secure note, never as autofill destinations.
  ...Object.entries({
    100:'Software License', 101:'Bank Account', 102:'Database', 103:'Driver License',
    104:'Outdoor License', 105:'Membership', 106:'Passport', 107:'Reward Program',
    108:'Social Security Number', 109:'Wireless Router', 110:'Server', 111:'Email Account',
    112:'API Credential', 113:'Medical Record', 115:'Crypto Wallet',
  }).map(([id,label]) => [id,[2,'secureNote',label]]),
])
const identityIds = new Map(
  Object.entries({
    firstname: 'firstName',
    lastname: 'lastName',
    initial: 'middleName',
    company: 'company',
    title: 'title',
    defphone: 'phone',
    username: 'username',
    email: 'email',
  }),
)
const cardIds = new Map(
  Object.entries({ cardholder: 'cardholderName', ccnum: 'number', cvv: 'code', type: 'brand' }),
)

// Only placeholders produced by the checked file resolver are labels.
// A filename must never become a login, card number, URI or identity field.
const fileLabels=new WeakMap()
function convert(item, vaultName) {
  if (!record(item)) invalid()
  detect(item)
  only(item, ['uuid', 'favIndex', 'createdAt', 'updatedAt', 'state', 'categoryUuid', 'overview', 'details'])
  if (item.state != null && item.state !== 'active') unsupported()
  const category = categories.get(item.categoryUuid)
  if (item.categoryUuid == null) invalid()
  if (!category) unsupported()
  const [type, kind, label] = category,
    o = item.overview,
    d = item.details
  if (!record(o) || !record(d) || !string(o.title).trim()) invalid()
  if (item.favIndex != null && (!Number.isSafeInteger(item.favIndex) || item.favIndex < 0)) invalid()
  only(o, ['subtitle', 'title', 'url', 'urls', 'tags', 'ps', 'pbe', 'pgrng', 'icons', 'watchtowerExclusions'])
  only(d, ['loginFields', 'notesPlain', 'sections', 'passwordHistory', 'password'])
  const fields = []
  const value = type === 1 ? { uris: [] } : type === 2 ? { type: 0 } : {}
  const result = { name: o.title, type, [kind]: value, favorite: item.favIndex > 0, fields }
  if (d.notesPlain != null) result.notes = string(d.notesPlain)
  const structuredNote = type === 2 && item.categoryUuid !== '003'
  let metadata = true
  function field(name, val, hidden = false) {
    if (fields.length >= 512) unsupported()
    const entry = {type:hidden || (structuredNote && !metadata) ? 1 : 0, name:name || '1Password', value:val}
    if (structure(entry)) entry.type = 1
    fields.push(entry)
  }
  function assign(key, val, name, hidden = false) {
    if (key && !value[key]) value[key] = val
    else field(name, val, hidden)
  }
  if (vaultName) {
    if (string(vaultName).length > 256) unsupported()
    field('1Password Vault', vaultName)
  }
  field('1Password Category', label)
  for (const tag of array(o.tags)) field('1Password Tag', string(tag))
  const metadataCount = fields.length
  metadata = false
  if (structuredNote && o.subtitle) field('1Password Subtitle', string(o.subtitle))
  const urls = new Set()
  function url(uri, caption) {
    if (!uri) return
    if (urls.size >= 256) unsupported()
    if (type === 1) {
      if (!urls.has(uri)) value.uris.push({ uri, match: 1 })
      urls.add(uri)
    }
    if (type !== 1 || caption) field(caption || 'URL', uri)
  }
  if (o.url != null) url(string(o.url))
  for (const u of array(o.urls)) {
    only(u, ['label', 'url'])
    url(string(u.url), string(u.label ?? ''))
  }
  const forms = array(d.loginFields)
  const usernameFallback = forms.filter(
    (f) => !f?.designation && ['E', 'T'].includes(f?.fieldType ?? f?.type) && f.value,
  )
  const passwordFallback = forms.filter(
    (f) => !f?.designation && (f?.fieldType ?? f?.type) === 'P' && f.value,
  )
  for (const f of forms) {
    if (!record(f)) invalid()
    const val = string(f.value),
      name = string(f.name || f.id || 'Login field')
    if (!val) continue
    const code = f.fieldType ?? f.type
    if (type === 1 && ['username', 'password'].includes(f.designation)) assign(f.designation, val, name, true)
    else if (
      type === 1 &&
      usernameFallback.length === 1 &&
      f === usernameFallback[0] &&
      !forms.some((x) => x?.designation === 'username')
    )
      value.username = val
    else if (
      type === 1 &&
      passwordFallback.length === 1 &&
      f === passwordFallback[0] &&
      !forms.some((x) => x?.designation === 'password') &&
      !d.password
    )
      value.password = val
    else field(name, val, code === 'P' || code === 'H' || f.designation === 'password')
  }
  if (d.password != null && string(d.password)) {
    if (type !== 1) field('Password', d.password, true)
    else if (value.password !== d.password) assign('password', d.password, 'Password', true)
  }
  const sections = []
  for (const section of array(d.sections)) {
    const start = fields.length
    if (!record(section)) invalid()
    const prefix = string(section.title ?? '')
    if (prefix.length > 256) unsupported()
    for (const f of array(section.fields)) {
      if (!record(f) || !record(f.value)) invalid()
      const name = [prefix, string(f.title || f.id || 'Field')].filter(Boolean).join(' / ')
      if (fileLabels.has(f)) {
        field(name,fileLabels.get(f),true)
        continue
      }
      const keys = Object.keys(f.value)
      if (keys.length !== 1) unsupported()
      const k = keys[0],
        v = f.value[k]
      if (v == null || v === '') continue
      if (k === 'sshKey' && type === 5) {
        only(v, ['privateKey', 'metadata'])
        only(v.metadata, ['privateKey', 'publicKey', 'fingerprint', 'keyType'])
        if (value.privateKey) unsupported()
        value.privateKey = string(v.privateKey || v.metadata.privateKey)
        value.publicKey = string(v.metadata.publicKey)
        value.fingerprint = string(v.metadata.fingerprint)
        if (v.metadata.keyType) field('Key type', string(v.metadata.keyType))
        if (v.metadata.privateKey && v.metadata.privateKey !== value.privateKey)
          field('SSH metadata private key', string(v.metadata.privateKey), true)
        continue
      }
      if (k === 'address') {
        only(v, ['street', 'city', 'zip', 'state', 'country'])
        for (const [part, content] of Object.entries(v)) {
          if (content == null || content === '') continue
          const prop = part === 'street' ? 'address1' : part === 'zip' ? 'postalCode' : part
          assign(type === 4 ? prop : null, string(content), name + ' / ' + part, !!f.guarded)
        }
        continue
      }
      let val
      if (k === 'email' && record(v)) {
        only(v, ['email_address', 'provider'])
        val = string(v.email_address)
        if (v.provider) field(name + ' / Provider', string(v.provider))
      } else if (['monthYear', 'date'].includes(k)) {
        if (!Number.isSafeInteger(v)) invalid()
        val = String(v)
      } else if (
        [
          'concealed',
          'string',
          'email',
          'phone',
          'menu',
          'gender',
          'totp',
          'url',
          'creditCardNumber',
          'creditCardType',
        ].includes(k)
      )
        val = string(v)
      else unsupported()
      const hidden = !!f.guarded || ['concealed', 'creditCardNumber', 'totp'].includes(k)
      if (type === 1 && k === 'totp') assign('totp', val, name, true)
      else if (type === 3 && f.id === 'expiry' && k === 'monthYear' && /^\d{4}(0[1-9]|1[012])$/.test(val)) {
        if (value.expYear) field(name, val, hidden)
        else {
          value.expYear = val.slice(0, 4)
          value.expMonth = val.slice(4)
        }
      } else if (type === 3)
        assign(cardIds.get(f.id) || (k === 'creditCardType' ? 'brand' : undefined), val, name, hidden)
      else if (type === 4) assign(identityIds.get(f.id), val, name, hidden)
      // A custom URL (support, recovery etc.) must not expand autofill origins.
      else field(name, val, hidden)
    }
    if (fields.length !== start) sections.push({start, prefix})
  }
  if (structuredNote && item.categoryUuid !== '006' && fields.length === metadataCount && !result.notes && !array(d.passwordHistory).length) unsupported()
  if (type === 5 && !value.privateKey) unsupported()
  if (type === 1 && !value.password && !value.username && !value.totp && !value.uris.length) unsupported()
  if (array(d.passwordHistory).length > 512) unsupported()
  if (array(d.passwordHistory).length)
    result.passwordHistory = d.passwordHistory.map((h) => {
      if (!record(h) || !Number.isSafeInteger(h.time) || h.time < 0 || h.time > 253402300799) invalid()
      return { password: string(h.value), lastUsedDate: new Date(h.time * 1000).toISOString() }
    })
  // Keep the original field labels for Bitwarden and CLI references. When
  // the hierarchy cannot be represented losslessly, retain the flat layout.
  if (item.categoryUuid !== '006' && fields.length + sections.length <= 512) {
    const first = sections.findIndex(section => section.prefix)
    if (first !== -1) {
      const headings = []
      for (const {start, prefix} of sections.slice(first)) {
        try { headings.push([start, structuredField('section', prefix)]) }
        catch { headings.length = 0; break }
      }
      const grouped = fields.slice()
      for (const [index, heading] of headings.reverse()) {
        grouped.splice(index, 0, heading)
        generatedHeadings.add(heading)
      }
      if (JSON.stringify({...result,fields:grouped}).length <= 256 * 1024) result.fields = grouped
    }
  }
  // Refuse pathological single entries before preview cloning or encryption.
  if (JSON.stringify(result).length > 256 * 1024) unsupported()
  return result
}

// Documents and explicit section files share an ID namespace. No path decoding,
// normalization, fuzzy name lookup or extracting files to the filesystem.
function documentEntry(meta, files) {
  if (!record(meta) || Object.keys(meta).length !== 3) throw 'attachments'
  const { documentId, fileName, decryptedSize } = meta
  if (
    typeof documentId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(documentId) ||
    documentId.includes('___') || typeof fileName !== 'string' || !fileName ||
    fileName.length > 255 || fileName.trim() !== fileName || fileName.startsWith('.') ||
    /[\p{Cc}\p{Cf}\\/:\uD800-\uDFFF]/u.test(fileName) || new TextEncoder().encode(fileName).length > 255 ||
    !Number.isSafeInteger(decryptedSize) || decryptedSize < 0 || decryptedSize > MiB
  ) throw 'attachments'
  const entry = files.get(documentId)
  if (!entry || entry.name !== 'files/' + documentId + '___' + fileName || entry.size !== decryptedSize)
    throw 'attachments'
  return entry
}

function* sectionFiles(item) {
  if (!Array.isArray(item?.details?.sections)) return
  for (const section of item.details.sections) {
    if (!Array.isArray(section?.fields)) continue
    for (const field of section.fields)
      if (record(field?.value) && Object.hasOwn(field.value,'file')) yield field
  }
}
function resolveItem(item,vaultName,files) {
  const refs=[]
  const standalone=item?.categoryUuid==='006'
  if (standalone) {
    if (!record(item.details)) throw 'attachments'
    const {documentAttributes,...details}=item.details
    const entry=documentEntry(documentAttributes,files)
    refs.push({entry,name:documentAttributes.fileName,main:true})
    item={...item,details}
  }
  for (const field of sectionFiles(item)) {
    const meta=field.value.file
    if (Object.keys(field.value).length!==1 || !record(meta) ||
        !Object.hasOwn(meta,'fileName') || !Object.hasOwn(meta,'documentId')) throw 'attachments'
    // Some section files omit the size. The checked ZIP directory and
    // decompressed length still have to agree before the item can be used.
    const entry=documentEntry(Object.hasOwn(meta,'decryptedSize')?meta:
      {...meta,decryptedSize:files.get(meta.documentId)?.size},files)
    refs.push({entry,name:meta.fileName})
    field.value={}
    fileLabels.set(field,meta.fileName)
  }
  return {result:convert(item,vaultName),refs}
}

export async function parseOnePux(bytes) {
  try {
    check(bytes instanceof Uint8Array && bytes.length <= 32 * MiB)
    const entries = directory(bytes)
    const docs = new Map(), files = new Map()
    // ZIP order is arbitrary. Identify requested binaries before decompressing
    // any files, so icons, attachments and rejected documents need no buffer.
    for (const entry of entries) {
      if (!entry.name.startsWith('files/')) docs.set(entry.name, await unpack(entry))
      else {
        const separator = entry.name.indexOf('___', 6)
        if (separator < 0) continue
        const id = entry.name.slice(6, separator)
        files.set(id, files.has(id) ? null : entry)
      }
    }
    const data = docs.get('export.data')
    check(docs.get('export.attributes')?.version === 3 && Array.isArray(data?.accounts))
    const records = [], seen = new Set()
    for (const account of data.accounts) {
      check(Array.isArray(account?.vaults))
      for (const vault of account.vaults) {
        check(Array.isArray(vault?.items))
        for (const item of vault.items) {
          check(records.length < 10000)
          records.push([item, vault.attrs?.name])
          const ids=[item?.details?.documentAttributes?.documentId]
          for (const field of sectionFiles(item)) ids.push(field.value.file?.documentId)
          for (const id of ids) {
            if (typeof id!=='string') continue
            if (seen.has(id)) files.delete(id)
            seen.add(id)
          }
        }
      }
    }
    const items = [], skipped = {}, pending = new Map(), groups=[]
    for (const [item, vaultName] of records) {
      try {
        const {result,refs}=resolveItem(item,vaultName,files)
        if (refs.length) {
          for (const ref of refs) pending.set(ref.entry,ref)
          groups.push({result,refs})
        }
        items.push(result)
      } catch (reason) {
        if (!['passkeys', 'attachments', 'unsupported', 'invalid'].includes(reason)) throw reason
        skipped[reason] = (skipped[reason] || 0) + 1
      }
    }
    for (const entry of entries) {
      if (!entry.name.startsWith('files/')) continue
      const target = pending.get(entry)
      // Even unselected entries must pass stream length and CRC validation.
      const content = await unpack(entry, !!target)
      if (target) target.bytes=content
    }
    for (const {result,refs} of groups) {
      if (refs[0].main) attachDocument(result,refs[0].name,refs[0].bytes)
      const rest=refs.filter(ref=>!ref.main)
      if (rest.length) attachFiles(result,rest)
    }
    return { source: '1Password 1PUX', items, skipped }
  } catch {
    // JSON and stream exceptions can include plaintext fragments.
    throw Error('Invalid or unsupported 1PUX archive')
  }
}
