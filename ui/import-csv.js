// Comma-separated UTF-8 exports only. Never include input, header names, URLs,
// credentials or parser exceptions in diagnostics.
const utf8 = new TextEncoder()
const fileBytes = 20_000_000
const recordBytes = 64 * 1024
const maxRecords = 10_000
const maxColumns = 64

function invalid() {
  throw Error('Invalid CSV')
}
function limit() {
  throw Error('CSV limit exceeded')
}
function unsupported() {
  throw Error('Unsupported CSV headers')
}

// Walk the input once. Preserve whitespace, commas and line endings inside
// quoted fields. Do not guess at backslash escaping, delimiters or broken rows.
function* records(text) {
  if (typeof text !== 'string') invalid()
  if (text.length > fileBytes || utf8.encode(text).length > fileBytes) limit()
  if (/[\u0000\ufffd\ud800-\udfff]/u.test(text)) invalid()
  let pos = text.startsWith('\ufeff') ? 1 : 0
  let count = 0
  while (pos < text.length) {
    const start = pos
    const cells = []
    for (;;) {
      if (cells.length === maxColumns) limit()
      if (text[pos] === '"') {
        const first = ++pos
        for (;;) {
          if (pos >= text.length) invalid()
          if (pos - start > recordBytes) limit()
          if (text[pos++] !== '"') continue
          if (text[pos] !== '"') break
          pos++
        }
        cells.push(text.slice(first, pos - 1).replaceAll('""', '"'))
      } else {
        const first = pos
        while (pos < text.length && text[pos] !== ',' && text[pos] !== '\r' && text[pos] !== '\n') {
          if (pos - start > recordBytes) limit()
          if (text[pos++] === '"') invalid()
        }
        cells.push(text.slice(first, pos))
      }
      if (text[pos] !== ',') break
      pos++
    }
    if (pos - start > recordBytes || utf8.encode(text.slice(start, pos)).length > recordBytes) limit()
    const blank = pos === start
    if (pos < text.length) {
      if (text[pos] !== '\r' && text[pos] !== '\n') invalid()
      if (text[pos++] === '\r' && text[pos] === '\n') pos++
    }
    if (++count > maxRecords + 1) limit()
    if (!blank) yield cells
  }
}

// Chromium and Edge export indistinguishable headers. Firefox exports the
// origin under "url", with realm and form metadata. Safari uses URL or Url.
const aliases = new Map([
  ['website', 'url'],
  ['origin', 'url'],
  ['note', 'notes'],
  ['formsubmiturl', 'formactionorigin'],
  ['totp', 'otpauth'],
  ['one-time password', 'otpauth'],
  ['tag', 'tags'],
  ['type', 'category'],
  ['favourite', 'favorite'],
  ['attachment', 'attachments'],
  ['passkey', 'passkeys'],
  ['fido2credentials', 'passkeys'],
])
const custom = new Map([
  ['category', 'Category'],
  ['tags', 'Tags'],
  ['folder', 'Folder'],
  ['group', 'Group'],
  ['vault', 'Vault'],
  ['uuid', 'UUID'],
  ['guid', 'GUID'],
  ['httprealm', 'httpRealm'],
  ['formactionorigin', 'formActionOrigin'],
  ['timecreated', 'timeCreated'],
  ['timelastused', 'timeLastUsed'],
  ['timepasswordchanged', 'timePasswordChanged'],
])
const allowed = new Set([
  ...custom.keys(),
  'url',
  'title',
  'name',
  'username',
  'password',
  'notes',
  'otpauth',
  'favorite',
  'archived',
  'attachments',
  'passkeys',
])

function headers(cells) {
  const keys = cells.map((raw) => {
    const key = raw.trim().toLowerCase()
    if (!key || key.length > 128 || /[\p{Cc}\p{Cf}]/u.test(raw)) unsupported()
    return aliases.get(key) || key
  })
  const set = new Set(keys)
  const has = (...columns) => columns.some((k) => set.has(k))
  if (set.size !== keys.length || !set.has('url') || !set.has('username') || !set.has('password'))
    unsupported()
  const firefox = has('httprealm', 'formactionorigin', 'timepasswordchanged', 'timelastused')
  if ((has('title') && has('name')) || (firefox && has('name', 'title'))) unsupported()
  let source
  if (firefox) source = 'Firefox'
  else if (has('title')) {
    const older1Password = keys.indexOf('notes') === 1 && keys.indexOf('url') > keys.indexOf('password')
    source =
      older1Password || has('favorite', 'archived', 'tags', 'category', 'vault', 'uuid')
        ? '1Password'
        : 'Apple Passwords'
  } else if (has('name') || keys.length === 3) source = 'Chrome / Edge'
  else unsupported()
  return { source, keys }
}

function flag(raw) {
  if (!raw) return false
  const value = raw.trim().toLowerCase()
  if (['1', 'true', 'yes'].includes(value)) return true
  if (['0', 'false', 'no'].includes(value)) return false
  return null
}

function convert(row) {
  const category = row.category?.trim().toLowerCase()
  if (row.attachments || ['document', 'attachment'].includes(category)) return 'attachments'
  if (row.passkeys || category === 'passkey') return 'passkeys'
  // Unknown populated fields cannot safely be downgraded to ordinary text.
  if (Object.keys(row).some((k) => row[k] !== '' && !allowed.has(k))) return 'unsupported'
  const favorite = flag(row.favorite)
  const archived = flag(row.archived)
  if (favorite === null || archived === null) return 'invalid'
  // Importing archived items as active logins would re-enable suggestions.
  if (archived || ['credit card', 'identity', 'secure note', 'ssh key'].includes(category))
    return 'unsupported'
  if (!row.password && !row.otpauth) return 'invalid'
  if (row.otpauth) {
    if (row.otpauth.length > 4096) return 'unsupported'
    if (/^otpauth:/i.test(row.otpauth)) {
      let uri
      try {
        uri = new URL(row.otpauth)
      } catch {
        return 'invalid'
      }
      if (uri.host !== 'totp') return 'unsupported'
      if (uri.username || uri.password || !uri.searchParams.get('secret')) return 'invalid'
    } else if (!/^[A-Z2-7\s]+={0,6}$/i.test(row.otpauth) || !row.otpauth.trim()) return 'invalid'
  }
  const fields = []
  for (const [column, name] of custom) {
    if (row[column]) fields.push({ type: 0, name, value: row[column] })
  }
  const login = { username: row.username, password: row.password, uris: [] }
  if (row.otpauth) login.totp = row.otpauth
  let name = row.title ?? row.name
  if (row.url) {
    // Do not broaden the match policy for HTTP-auth, insecure sites or apps.
    if (/[\s\p{Cc}\\]/u.test(row.url)) return 'invalid'
    let url
    try {
      url = new URL(row.url)
    } catch {
      return 'invalid'
    }
    if (!['http:', 'https:', 'android:', 'androidapp:', 'iosapp:'].includes(url.protocol))
      return 'unsupported'
    if (
      !url.hostname ||
      !/^[a-z]+:\/\/[^/]/i.test(row.url) ||
      url.password ||
      (url.username && url.protocol !== 'android:')
    )
      return 'invalid'
    if (name && !name.trim()) return 'invalid'
    if (!name) name = url.hostname
    const restricted =
      url.protocol !== 'https:' ||
      row.httprealm ||
      (row.formactionorigin &&
        row.formactionorigin !== url.origin &&
        row.formactionorigin !== url.origin + '/')
    login.uris.push({ uri: row.url, match: restricted ? 5 : 1 })
  }
  if (!name?.trim()) return 'invalid'
  const item = { name, type: 1, login, favorite }
  if (row.notes) item.notes = row.notes
  if (fields.length) item.fields = fields
  return item
}

export function parseCsv(text) {
  const iterator = records(text)
  const first = iterator.next()
  if (first.done) invalid()
  const { source, keys } = headers(first.value)
  const items = []
  const skipped = {}
  for (const cells of iterator) {
    if (cells.length !== keys.length) invalid()
    const row = Object.create(null)
    for (let i = 0; i < keys.length; i++) row[keys[i]] = cells[i]
    const item = convert(row)
    if (typeof item === 'string') skipped[item] = (skipped[item] || 0) + 1
    else items.push(item)
  }
  return { source, items, skipped }
}
