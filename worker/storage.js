import { digest } from './auth.js'

const maxBytes = 1024 * 1024 + 65
const metaSQL = 'SELECT id,entry_id,name,wrapped,size FROM files WHERE data IS NOT NULL'
export function meta(row) {
  return {
    object: 'attachment',
    id: row.id,
    fileName: row.name,
    key: row.wrapped,
    size: String(row.size),
    sizeName: row.size + ' B',
    url: null,
  }
}

export async function attachments(db, entryId) {
  const query = entryId ? db.read(metaSQL + ' AND entry_id=?', entryId) : db.read(metaSQL)
  const result = new Map()
  for (const row of (await query.all()).results) {
    if (!result.has(row.entry_id)) result.set(row.entry_id, [])
    result.get(row.entry_id).push(meta(row))
  }
  return result
}

function folder(row) {
  return { id: row.id, object: 'folder', name: row.name, revisionDate: row.updated }
}
export async function folders(db) {
  return (await db.read('SELECT * FROM folders ORDER BY id').all()).results.map(folder)
}

// Only authenticated type 2 envelopes are accepted. Verification of the MAC
// happens on the client, where the key lives.
function encryptedSize(value, limit) {
  if (typeof value !== 'string' || value.length > limit) throw 422
  const match = /^2\.([A-Za-z0-9+/]{22}==)\|([A-Za-z0-9+/]+={0,2})\|([A-Za-z0-9+/]{43}=)$/.exec(value)
  if (!match || match[2].length % 4) throw 422
  const n = (match[2].length * 3) / 4 - (match[2].endsWith('==') ? 2 : match[2].endsWith('=') ? 1 : 0)
  if (!n || n % 16) throw 422
  return n + 49
}

// Strict canonical framing for the new document endpoint. Check padding bits
// without decoding a potentially 1 MiB payload to another full-size buffer.
export function documentEnvelope(value, limit) {
  const size = encryptedSize(value, limit)
  for (const part of value.slice(2).split('|')) {
    const tail = part.endsWith('==') ? 2 : part.endsWith('=') ? 1 : 0
    if (!tail) continue
    const digit = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.indexOf(part.at(-tail - 1))
    if (digit & (tail === 2 ? 15 : 3)) throw 422
  }
  return size
}

export function documentFile(file) {
  if (!file || typeof file !== 'object' || Array.isArray(file) || Object.keys(file).length !== 3 ||
      !['fileName', 'key', 'data'].every((key) => Object.hasOwn(file, key))) throw 422
  documentEnvelope(file.fileName, 2048)
  if (documentEnvelope(file.key, 512) !== 129) throw 422
  const size = documentEnvelope(file.data, 1400000)
  if (size > maxBytes) throw 422
  return { id: crypto.randomUUID(), name: file.fileName, wrapped: file.key, data: file.data, size }
}

// An official edit can re-encrypt the item key and all attachment metadata.
// Only the client can authenticate/decrypt the envelopes. The server requires
// the complete current set of IDs, with no other parent or pending upload.
export async function replacementFiles(db, id, supplied, version, key) {
  const rows = (await db.read('SELECT id FROM files WHERE entry_id=? AND data IS NOT NULL', id).all()).results
  if (!rows.length && supplied == null) return null
  if (
    !supplied ||
    typeof supplied !== 'object' ||
    Array.isArray(supplied) ||
    rows.length !== Object.keys(supplied).length
  )
    throw 409
  if (!rows.length) return null
  if (!version || !key) throw 409
  if (encryptedSize(key, 512) !== 129) throw 422
  const replacements = {}
  for (const row of rows) {
    if (!Object.hasOwn(supplied, row.id)) throw 409
    const file = supplied[row.id]
    encryptedSize(file?.fileName, 2048)
    if (encryptedSize(file?.key, 512) !== 129) throw 422
    replacements[row.id] = { fileName: file.fileName, key: file.key }
  }
  return JSON.stringify(replacements)
}

export async function folderRoute(db, m, id, input, version, strict) {
  if (!id && m === 'GET') return { data: await folders(db), object: 'list', continuationToken: null }
  const old = id && (await db.read('SELECT * FROM folders WHERE id=?', id).first())
  if (id && !old) throw 404
  if (m === 'GET') return folder(old)
  if (old && strict && !version) throw 428
  if (old && version && version !== old.updated) throw 409
  if (old && m === 'DELETE') {
    if (
      !(await db.authorized('DELETE FROM folders WHERE id=? AND updated=?', id, old.updated).run()).meta
        .changes
    )
      throw 409
    return {}
  }
  if (old ? m !== 'PUT' : m !== 'POST') throw 405
  encryptedSize(input?.name, 2048)
  const row = {
    name: input.name,
    id: id || crypto.randomUUID(),
    updated: new Date(Math.max(Date.now(), old ? Date.parse(old.updated) + 1 : 0)).toISOString(),
  }
  if (!old) {
    const created = await db
      .authorized('INSERT INTO folders(id,name,updated) SELECT ?,?,? WHERE 1', row.id, row.name, row.updated)
      .run()
    if (!created.meta.changes) throw 409
  } else if (
    !(
      await db
        .authorized(
          'UPDATE folders SET name=?,updated=? WHERE id=? AND updated=?',
          row.name,
          row.updated,
          row.id,
          old.updated,
        )
        .run()
    ).meta.changes
  )
    throw 409
  return folder(row)
}

// Bitwarden's direct upload uses [type, IV, MAC, ciphertext] binary framing.
// D1 holds one type-2 text envelope per row; no external object store needed.
function fromBytes(data) {
  if (data.length < 65 || data.length > maxBytes || data[0] !== 2 || (data.length - 49) % 16) throw 422
  function encode(bytes) {
    const parts = []
    for (let i = 0; i < bytes.length; i += 8192)
      parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)))
    return btoa(parts.join(''))
  }
  return '2.' + [data.subarray(1, 17), data.subarray(49), data.subarray(17, 49)].map(encode).join('|')
}

function toBytes(data) {
  const bytes = new Uint8Array(encryptedSize(data, 1400000))
  const [iv, ct, mac] = data.slice(2).split('|')
  bytes[0] = 2
  let n = 1
  for (const part of [iv, mac, ct]) {
    const str = atob(part)
    for (let i = 0; i < str.length; i++) bytes[n++] = str.charCodeAt(i)
  }
  return bytes
}

async function readUpload(req) {
  const size = Number(req.headers.get('content-length'))
  // Multipart payloads are bounded before parsing to cap worker memory.
  if (!Number.isSafeInteger(size) || size <= 0) throw 411
  if (size > maxBytes + 8192) throw 413
  const type = req.headers.get('content-type') || ''
  if (type.startsWith('multipart/form-data')) {
    let file
    try {
      file = (await req.formData()).get('data')
    } catch {
      throw 400
    }
    if (!file?.arrayBuffer) throw 400
    return new Uint8Array(await file.arrayBuffer())
  }
  if (type.startsWith('application/octet-stream')) return new Uint8Array(await req.arrayBuffer())
  throw 415
}

export async function downloadTicket(db, fileId, ticket) {
  if (!ticket || ticket.length !== 72) throw 404
  const now = Math.floor(Date.now() / 1000)
  const row = await db(
    `DELETE FROM file_tickets WHERE digest=? AND file_id=? AND expires>?
    AND EXISTS(SELECT 1 FROM sessions WHERE access=session_hash AND expires>?) RETURNING file_id`,
    await digest(ticket),
    fileId,
    now,
    now,
  ).first()
  if (!row) throw 404
  const file = await db('SELECT data FROM files WHERE id=? AND data IS NOT NULL', row.file_id).first()
  if (!file) throw 404
  return new Response(toBytes(file.data), {
    headers: {
      'content-type': 'application/octet-stream',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'access-control-allow-origin': '*',
      'referrer-policy': 'no-referrer',
    },
  })
}

export async function fileRoute(db, req, origin, access, [, route, item, , id], read, readCipher) {
  const m = req.method
  const strict = route === 'v1/items'
  const now = Math.floor(Date.now() / 1000)
  const row = await db.read('SELECT updated FROM entries WHERE id=?', item).first()
  if (!row) throw 404
  if (strict && m !== 'GET') {
    const version = req.headers.get('if-match')
    if (!version) throw 428
    if (version !== row.updated) throw 409
  }
  const current = () => db.read('SELECT 1 FROM entries WHERE id=? AND updated=?', item, row.updated).first()
  if (m === 'POST' && ((strict && !id) || (!strict && id === 'v2'))) {
    const input = JSON.parse(await read(req, strict ? 1410000 : 8192))
    encryptedSize(input?.fileName, 2048)
    if (encryptedSize(input?.key, 512) !== 129) throw 422
    const size = strict ? encryptedSize(input.data, 1400000) : Number(input.fileSize)
    if (!Number.isSafeInteger(size) || size < 65 || size > maxBytes || (size - 49) % 16) throw 422
    const fileId = crypto.randomUUID()
    if (!strict) await db.authorized('DELETE FROM files WHERE reserved_until<=?', now).run()
    const added = await db
      .authorized(
        `INSERT INTO files(id,entry_id,name,wrapped,size,data,reserved_version,reserved_until)
        SELECT ?,id,?,?,?,?,?,? FROM entries WHERE id=? AND updated=?`,
        fileId,
        input.fileName,
        input.key,
        size,
        strict ? input.data : null,
        strict ? null : row.updated,
        strict ? null : now + 900,
        item,
        row.updated,
      )
      .run()
    if (!added.meta.changes) throw 409
    const metadata = meta({ id: fileId, name: input.fileName, wrapped: input.key, size })
    if (strict) return metadata
    const cipherResponse = await readCipher()
    cipherResponse.attachments.push(metadata)
    return {
      object: 'attachment-fileUpload',
      fileUploadType: 0,
      url: '/ciphers/' + item + '/attachment/' + fileId,
      attachmentId: fileId,
      cipherResponse,
    }
  }
  if (!id || id === 'v2') throw 404
  if (m === 'DELETE') {
    const result = await db
      .authorized(
        `DELETE FROM files WHERE id=? AND entry_id=?
        AND EXISTS(SELECT 1 FROM entries WHERE id=? AND updated=?)`,
        id,
        item,
        item,
        row.updated,
      )
      .run()
    if (!result.meta.changes) throw (await current()) ? 404 : 409
    return {}
  }
  if (!strict && m === 'POST') {
    const bytes = await readUpload(req)
    const result = await db
      .authorized(
        `UPDATE files SET data=?,reserved_until=NULL,reserved_version=NULL
       WHERE id=? AND entry_id=? AND data IS NULL AND size=? AND reserved_until>?
       AND reserved_version=? AND EXISTS(SELECT 1 FROM entries WHERE id=? AND updated=?)`,
        fromBytes(bytes),
        id,
        item,
        bytes.length,
        now,
        row.updated,
        item,
        row.updated,
      )
      .run()
    if (!result.meta.changes) throw 409
    return {}
  }
  if (m !== 'GET') throw 405
  if (strict) {
    const file = await db
      .read('SELECT data FROM files WHERE entry_id=? AND id=? AND data IS NOT NULL', item, id)
      .first()
    if (!file) throw 404
    return file
  }
  const file = await db.read(metaSQL + ' AND id=? AND entry_id=?', id, item).first()
  if (!file) throw 404
  const token = crypto.randomUUID() + crypto.randomUUID()
  await db.authorized('DELETE FROM file_tickets WHERE expires<=?', now).run()
  const ticket = await db
    .authorized(
      'INSERT INTO file_tickets(digest,file_id,session_hash,expires) SELECT ?,?,?,? WHERE 1',
      await digest(token),
      id,
      access,
      now + 60,
    )
    .run()
  if (!ticket.meta.changes) throw 409
  return { ...meta(file), url: origin + '/api/download/' + id + '?ticket=' + token }
}
