import { attachments, replacementFiles } from './storage.js'

const cipher = (row, files) => ({
  folderId: null,
  ...JSON.parse(row.body),
  id: row.id,
  creationDate: row.created,
  revisionDate: row.updated,
  object: 'cipherDetails',
  organizationId: null,

  collectionIds: [],
  edit: true,
  viewPassword: true,
  organizationUseTotp: false,
  attachments: files.get(row.id) || [],
  deletedDate: null,
})
export async function list(db) {
  const files = await attachments(db)
  return (await db.read('SELECT * FROM entries ORDER BY created,id').all()).results.map((row) =>
    cipher(row, files),
  )
}
function validate(b, user) {
  if (b.encryptedFor && b.encryptedFor !== user.id) throw 403
  if (
    b.organizationId ||
    (b.folderId != null && (typeof b.folderId !== 'string' || !/^[a-f0-9-]{36}$/.test(b.folderId))) ||
    b.collectionIds?.length ||
    b.reprompt ||
    ![1, 2, 3, 4, 5].includes(b.type) ||
    typeof b.name !== 'string'
  )
    throw 422
  function check(x, k) {
    if (x == null) return
    if (['type', 'match', 'linkedId'].includes(k) && Number.isInteger(x)) return
    if (
      ['autofillOnPageLoad', 'discoverable', 'httpAuthenticationEnabled'].includes(k) &&
      typeof x === 'boolean'
    )
      return
    if (
      ['lastUsedDate', 'lastUsed', 'lastModifiedDate', 'passwordRevisionDate', 'creationDate'].includes(k) &&
      typeof x === 'string' &&
      /^\d{4}-\d\d-\d\dT[\d:.+-]+Z?$/.test(x)
    )
      return
    if (typeof x === 'object') {
      for (const [key, v] of Object.entries(x)) check(v, key)
      return
    }
    if (typeof x !== 'string' || !/^2\.[a-zA-Z0-9+/]{22}==\|[a-zA-Z0-9+/]+=*\|[a-zA-Z0-9+/]{43}=$/.test(x))
      throw 422
  }
  const item = { type: b.type, favorite: !!b.favorite, reprompt: 0 }
  for (const k of [
    'name',
    'notes',
    'login',
    'card',
    'identity',
    'sshKey',
    'secureNote',
    'key',
    'fields',
    'passwordHistory',
  ]) {
    check(b[k], k)
    item[k] = b[k] ?? null
  }
  return item
}
export async function entries(db, user, method, id, b, version) {
  const old = id && (await db.read('SELECT * FROM entries WHERE id=?', id).first())
  if (id && !old) throw 404
  if (method === 'GET')
    return old
      ? cipher(old, await attachments(db, id))
      : { data: await list(db), object: 'list', continuationToken: null }
  if (old && version && version !== old.updated) {
    // The official CLI drops fractions. Only match a stored whole-second version.
    if (
      typeof version !== 'string' ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(version) ||
      version.replace('Z', '.000Z') !== old.updated
    )
      throw 409
  }
  if (old && method === 'DELETE') {
    if (
      !(await db.authorized('DELETE FROM entries WHERE id=? AND updated=?', id, old.updated).run()).meta
        .changes
    )
      throw 409
    return {}
  }
  if ((old && method !== 'PUT') || (!old && method !== 'POST')) throw 405
  const item = validate(b, user)
  const previous = old ? JSON.parse(old.body) : null
  item.folderId = Object.hasOwn(b, 'folderId') ? b.folderId : previous?.folderId ?? null
  if (!old && b.attachments?.length) throw 422
  const replacements =
    old && (previous.key !== item.key || b.attachments2 != null)
      ? await replacementFiles(db, id, b.attachments2, version, item.key)
      : null
  // Allocate distinct versions even when multiple edits happen in one second.
  const updated = new Date(
    Math.max(Math.floor(Date.now() / 1000) * 1000, old ? Date.parse(old.updated) + 1000 : 0),
  ).toISOString()
  const row = {
    id: id || crypto.randomUUID(),
    body: JSON.stringify(item),
    created: old?.created || updated,
    updated,
  }
  // A deleted folder can never be reintroduced by a racing save.
  const guard = '(? IS NULL OR EXISTS(SELECT 1 FROM folders WHERE id=?))'
  const args = [item.folderId, item.folderId]
  const stmt = old
    ? db.authorized(
        'UPDATE entries SET body=?,updated=? WHERE id=? AND updated=? AND ' + guard,
        row.body,
        updated,
        id,
        old.updated,
        ...args,
      )
    : db.authorized(
        'INSERT INTO entries SELECT ?,?,?,? WHERE ' + guard,
        row.id,
        row.body,
        updated,
        updated,
        ...args,
      )
  if (replacements) {
    // D1 batches are transactional. Both updates use the same version and
    // folder preconditions. Updating name/wrapped never fires the data trigger.
    // Upload and delete do change the parent revision, invalidating stale edits.
    const metadata = db.authorized(
      `UPDATE files SET (name,wrapped) = (
         SELECT json_extract(value,'$.fileName'),json_extract(value,'$.key')
         FROM json_each(?) WHERE key=files.id
       ) WHERE entry_id=? AND data IS NOT NULL AND
       EXISTS (SELECT 1 FROM entries WHERE id=? AND updated=? AND ${guard})`,
      replacements,
      id,
      id,
      old.updated,
      ...args,
    )
    const [, saved] = await db.batch([metadata, stmt])
    if (!saved.meta.changes) throw 409
  } else if (!(await stmt.run()).meta.changes) throw 409
  return cipher(row, await attachments(db, row.id))
}
