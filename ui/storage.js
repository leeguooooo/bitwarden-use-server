import { random, open, seal } from './crypto.js'

const utf8 = new TextEncoder()
const text = new TextDecoder('utf-8', { fatal: true })
const MAX_FILE = 1024 * 1024

function id(value) {
  if (typeof value !== 'string' || !/^[a-f0-9-]{36}$/.test(value)) throw Error('Invalid ID')
  return value
}
function version(record) {
  if (!record.revisionDate) throw Error('Refresh required')
  return { 'if-match': record.revisionDate }
}
function keyFor(item, key) {
  return item.key ? open(key, item.key) : key
}
function fileName(name) {
  if (typeof name !== 'string') throw Error('Invalid attachment name')
  // Untrusted even after decryption. Never create a path or a hidden file.
  const clean = name
    .replace(/[\x00-\x1f\x7f/\\:\u202a-\u202e\u2066-\u2069]/g, '_')
    .trim()
    .replace(/^[.\s]+/u, '')
  if (!clean || utf8.encode(clean).length > 255) throw Error('Invalid attachment name')
  return clean
}

export async function decryptAttachments(key, item) {
  for (const file of item.attachments || []) {
    file.fileName = fileName(text.decode(await open(key, file.fileName)))
  }
  return item
}

export function personalStorage(vault, getKey) {
  const request = async (...args) => {
    getKey()
    const response = await vault.request(...args)
    getKey()
    return response
  }
  async function folder(row) {
    const name = text.decode(await open(getKey(), row.name))
    getKey()
    return { id: id(row.id), name, revisionDate: row.revisionDate }
  }
  async function writeFolder(name, row) {
    name = name.trim()
    if (!name || utf8.encode(name).length > 512) throw Error('Invalid folder name')
    const body = { name: await seal(getKey(), utf8.encode(name)) }
    return folder(
      await (row
        ? request('/v1/folders/' + id(row.id), 'PUT', body, version(row))
        : request('/v1/folders', 'POST', body)),
    )
  }
  function url(item, file) {
    return '/v1/items/' + id(item.id) + '/attachments' + (file ? '/' + id(file.id) : '')
  }
  return {
    async folders() {
      const response = await request('/v1/folders')
      return Promise.all(response.data.map(folder))
    },
    createFolder: (name) => writeFolder(name),
    renameFolder: (row, name) => writeFolder(name, row),
    removeFolder: (row) => request('/v1/folders/' + id(row.id), 'DELETE', undefined, version(row)),
    async upload(item, file) {
      const itemKey = await keyFor(item, getKey())
      try {
        const body = await encryptAttachment(itemKey, file)
        const meta = await request(url(item), 'POST', body, version(item))
        return { ...meta, fileName: fileName(file.name) }
      } finally {
        if (item.key) itemKey.fill(0)
      }
    },
    async download(item, file) {
      const { data } = await request(url(item, file))
      if (typeof data !== 'string' || data.length > 1400000) throw Error('Invalid attachment')
      const fileKey = await open(await keyFor(item, getKey()), file.key)
      try {
        const result = await open(fileKey, data)
        getKey()
        return result
      } finally {
        fileKey.fill(0)
      }
    },
    removeAttachment: (item, file) => request(url(item, file), 'DELETE', undefined, version(item)),
  }
}

export async function encryptAttachment(itemKey,file) {
  if (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > MAX_FILE)
    throw Error('Attachment exceeds 1 MiB')
  const plain = new Uint8Array(await file.arrayBuffer())
  const fileKey = random(64)
  try {
    if (plain.length > MAX_FILE || plain.length !== file.size) throw Error('Invalid attachment size')
    return {
      fileName: await seal(itemKey, utf8.encode(fileName(file.name))),
      key: await seal(itemKey, fileKey),
      data: await seal(fileKey, plain),
    }
  } finally {
    plain.fill(0)
    fileKey.fill(0)
  }
}
