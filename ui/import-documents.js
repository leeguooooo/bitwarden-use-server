// Binary data is neither an item field nor part of a JSON export. Only the
// trusted archive parser can associate it with this particular in-memory row.
const files = new WeakMap()
export function attachDocument(item, name, bytes) {
  if (item?.type !== 2 || files.has(item) || typeof name !== 'string' || !name.trim() ||
    name !== name.trim() || name.startsWith('.') || /[\p{Cc}\p{Cf}\\/:]/u.test(name) ||
    new TextEncoder().encode(name).length > 255 ||
    !(bytes instanceof Uint8Array) || bytes.length>1024*1024) throw Error('Invalid document')
  files.set(item, Object.freeze({ name, bytes }))
}
export const documentFor = item => files.get(item)
