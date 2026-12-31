import { personalAccess } from '../ui/personal-access.js'
import { attachments, replacementFiles, documentEnvelope, documentFile, meta } from './storage.js'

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
// One SQLite snapshot for both halves. UNION ALL avoids repeating large
// encrypted item bodies for every file and never reads the content blobs.
export async function list(db,id) {
  const {results}=await db.read(`
    SELECT id,body,created,updated,NULL AS entry_id,NULL AS name,NULL AS wrapped,NULL AS size
      FROM entries ${id?'WHERE id=?':''}
    UNION ALL
    SELECT id,NULL,NULL,NULL,entry_id,name,wrapped,size
      FROM files WHERE data IS NOT NULL ${id?'AND entry_id=?':''}
    ORDER BY created,id`,...(id?[id,id]:[])).all()
  const files=new Map(),items=[]
  for (const row of results) {
    if (row.entry_id==null) items.push(row)
    else {
      if (!files.has(row.entry_id)) files.set(row.entry_id,[])
      files.get(row.entry_id).push(meta(row))
    }
  }
  return items.map(row=>cipher(row,files))
}
// Reject restricted metadata before converting compatible requests to the
// personal storage format, which has no representation for those permissions.
export function requirePersonalWrite(b, user) {
  if (!personalAccess(b) || (b.edit != null && b.edit !== true)) throw 422
  if (b.encryptedFor != null && b.encryptedFor !== user.id) throw 403
}
function validate(b, user) {
  requirePersonalWrite(b,user)
  if (
    (b.folderId != null && (typeof b.folderId !== 'string' || !/^[a-f0-9-]{36}$/.test(b.folderId))) ||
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
// The official CLI can omit fractional seconds in lastKnownRevisionDate.
// Use one creation clock for all personal entry types. Do not round the
// caller's version during conflict detection.
function creationTime() {
  return new Date(Math.floor(Date.now()/1000)*1000).toISOString()
}

// Each fresh attempt generates a different server ID. Only the winner of
// the receipt insert can use its own ID in the second, atomic batch step.
export async function createDraftItem(db,user,requestId,input) {
  only(input,['name','type','key','notes','login','secureNote','card','identity','sshKey',
    'fields','passwordHistory','favorite','folderId'])
  if (typeof input.key!=='string' || !input.key || input.folderId!=null ||
      input.login?.fido2Credentials?.length) throw 422
  const item=validate(input,user)
  const id=crypto.randomUUID(), now=creationTime()
  await db.batch([
    db.authorized(`INSERT INTO draft_creations(request_id,owner_id,entry_id)
      SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM draft_creations WHERE request_id=?)`,
      requestId,user.id,id,requestId),
    db(`INSERT INTO entries SELECT ?,?,?,? WHERE EXISTS
      (SELECT 1 FROM draft_creations WHERE request_id=? AND entry_id=? AND owner_id=?)`,
      id,JSON.stringify({...item,folderId:null}),now,now,requestId,id,user.id),
  ])
  const receipt=await db.read(`SELECT entry_id AS id FROM draft_creations
    JOIN entries ON entries.id=entry_id WHERE owner_id=? AND request_id=?`,user.id,requestId).first()
  if (!receipt) throw 409
  return receipt
}

const folderGuard = '(? IS NULL OR EXISTS(SELECT 1 FROM folders WHERE id=?))'

export async function entries(db, user, method, id, b, version) {
  if (method==='GET') {
    const data=await list(db,id)
    if (id && !data.length) throw 404
    return id ? data[0] : {data,object:'list',continuationToken:null}
  }
  const old = id && (await db.read('SELECT * FROM entries WHERE id=?', id).first())
  if (id && !old) throw 404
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
  const updated = old
    ? new Date(Math.max(Math.floor(Date.now()/1000)*1000, Date.parse(old.updated)+1000)).toISOString()
    : creationTime()
  const row = {
    id: id || crypto.randomUUID(),
    body: JSON.stringify(item),
    created: old?.created || updated,
    updated,
  }
  // A deleted folder can never be reintroduced by a racing save.
  const guard = folderGuard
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

function only(record, fields) {
  if (!record || typeof record !== 'object' || Array.isArray(record) ||
      Object.keys(record).some((key) => !fields.includes(key))) throw 422
}

function documentItem(input, user) {
  only(input, ['type', 'name', 'key', 'notes', 'secureNote', 'favorite', 'folderId', 'fields', 'passwordHistory'])
  only(input.secureNote, ['type'])
  if (input.type !== 2 || input.secureNote.type !== 0 ||
      (input.favorite !== undefined && typeof input.favorite !== 'boolean')) throw 422
  if (documentEnvelope(input.key, 512) !== 129) throw 422
  documentEnvelope(input.name, 262144)
  if (input.notes != null) documentEnvelope(input.notes, 262144)
  if (input.fields != null) {
    if (!Array.isArray(input.fields)) throw 422
    for (const field of input.fields) {
      only(field, ['name', 'type', 'value', 'linkedId'])
      if (![0, 1, 2].includes(field.type) || field.linkedId != null) throw 422
      if (field.name != null) documentEnvelope(field.name, 262144)
      if (field.value != null) documentEnvelope(field.value, 262144)
    }
  }
  if (input.passwordHistory != null) {
    if (!Array.isArray(input.passwordHistory)) throw 422
    for (const record of input.passwordHistory) {
      only(record, ['password', 'lastUsedDate'])
      documentEnvelope(record.password, 262144)
      if (record.lastUsedDate != null && (typeof record.lastUsedDate !== 'string' ||
          !Number.isFinite(Date.parse(record.lastUsedDate)))) throw 422
    }
  }
  const item = validate(input, user)
  item.folderId = input.folderId ?? null
  const body = JSON.stringify(item)
  if (body.length > 262144) throw 413
  return { body, folderId: item.folderId }
}

export async function createDocument(db, user, input) {
  if (!user?.id) throw 401
  only(input, ['item', 'file'])
  const { body, folderId } = documentItem(input.item, user)
  const file = documentFile(input.file)
  if (input.item.key === file.wrapped) throw 422
  const id = crypto.randomUUID()
  const created = creationTime()
  const insertItem = db.authorized(
    'INSERT INTO entries(id,body,created,updated) SELECT ?,?,?,? FROM owner WHERE id=? AND ' + folderGuard,
    id, body, created, created, user.id, folderId, folderId,
  )
  const insertFile = db.authorized(
    `INSERT INTO files(id,entry_id,name,wrapped,size,data)
     SELECT ?,id,?,?,?,? FROM entries WHERE id=? AND updated=?`,
    file.id, file.name, file.wrapped, file.size, file.data, id, created,
  )
  // A no-op attachment write would otherwise commit its parent. Force the
  // batch to abort on a one-sided insert, even if a trigger silently skipped
  // the file. This statement can never modify data (body is NOT NULL).
  const assertComplete = db(
    `UPDATE entries SET body=NULL WHERE id=?
     AND NOT EXISTS(SELECT 1 FROM files WHERE id=? AND entry_id=entries.id AND data IS NOT NULL)`,
    id, file.id,
  )
  const [entry, attachment] = await db.batch([insertItem, insertFile, assertComplete])
  if (!entry.meta.changes || !attachment.meta.changes) throw 409
  // file_INSERT advances the active revision. Read the committed parent and
  // its attachment together so a stale session cannot receive either record.
  const row = await db.read(
    `SELECT e.id,e.body,e.created,e.updated,f.id AS file_id,f.name,f.wrapped,f.size
     FROM entries e JOIN files f ON f.entry_id=e.id WHERE e.id=? AND f.id=? AND f.data IS NOT NULL`,
    id, file.id,
  ).first()
  if (!row) throw 409
  return cipher(row, new Map([[id, [meta({ ...row, id: row.file_id })]]]))
}

// IDs are returned only to the uploading session. No pending row has an
// entry, a download ticket, or a vault-wrapped item key.
export async function stageAttachment(db, access, batch, position, input) {
  if (!Number.isSafeInteger(position) || position<0) throw 422
  const file=documentFile(input)
  const [,result]=await db.batch([
    db.authorized('DELETE FROM file_stages WHERE expires<=unixepoch()'),
    db.authorized(`INSERT OR IGNORE INTO file_stages
        (id,session_hash,batch_id,position,expires,name,wrapped,size,data)
      SELECT ?,?,?,?,unixepoch()+900,?,?,?,?
      WHERE (SELECT COALESCE(SUM(size),0) FROM file_stages WHERE session_hash=?)+?<=33554432`,
      file.id,access,batch,position,file.name,file.wrapped,file.size,file.data,access,file.size),
  ])
  if (result.meta.changes!==1) throw 409
  return {id:file.id}
}

export async function commitAttachments(db,user,access,batch,input) {
  only(input,['item','files'])
  const {item,files}=input
  only(item,['type','name','key','notes','login','card','identity','secureNote','sshKey',
    'favorite','folderId','fields','passwordHistory'])
  if (!Array.isArray(files) || !files.length ||
      files.some(id=>typeof id!=='string' || !/^[a-f0-9-]{36}$/.test(id)) ||
      new Set(files).size!==files.length || documentEnvelope(item.key,512)!==129) throw 422
  const row=validate(item,user)
  row.folderId=item.folderId ?? null
  const body=JSON.stringify(row)
  if (new TextEncoder().encode(body).length>262144) throw 413
  const id=crypto.randomUUID()
  const created=creationTime()
  const ids=JSON.stringify(files)
  if (ids.length>1500000) throw 413
  const parent=db.authorized(`INSERT INTO entries(id,body,created,updated)
      SELECT ?,?,?,? FROM owner WHERE id=? AND ${folderGuard}
        AND (SELECT count(*) FROM file_stages WHERE session_hash=? AND batch_id=?)=?
        AND (SELECT count(*) FROM file_stages f JOIN json_each(?) j ON j.key=f.position AND j.value=f.id
          WHERE f.session_hash=? AND f.batch_id=? AND f.expires>unixepoch() AND f.wrapped<>?)=?`,
    id,body,created,created,user.id,row.folderId,row.folderId,access,batch,files.length,
    ids,access,batch,item.key,files.length)
  const attachments=db.authorized(`INSERT INTO files(id,entry_id,name,wrapped,size,data)
      SELECT id,?,name,wrapped,size,data FROM file_stages
      WHERE session_hash=? AND batch_id=? AND expires>unixepoch() AND EXISTS(SELECT 1 FROM entries WHERE id=?)`,
    id,access,batch,id)
  // Abort the transaction even if a trigger silently skipped only one file.
  const complete=db(`UPDATE entries SET body=NULL WHERE id=? AND
    (SELECT count(*) FROM files f JOIN json_each(?) j ON j.value=f.id
      WHERE f.entry_id=entries.id AND f.data IS NOT NULL)<>?`,id,ids,files.length)
  const discard=db.authorized(`DELETE FROM file_stages WHERE session_hash=? AND batch_id=?
    AND EXISTS(SELECT 1 FROM entries WHERE id=?)`,access,batch,id)
  await db.batch([parent,attachments,complete,discard])
  // D1 change counters include trigger work. Use the actual committed
  // revision and file IDs, not a driver-specific change count.
  const [saved]=await list(db,id)
  const expected=new Set(files)
  if (!saved || saved.key!==item.key || saved.attachments.length!==files.length ||
      !saved.attachments.every(file=>expected.delete(file.id))) throw 409
  return saved
}
