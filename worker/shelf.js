// Only encrypted item headers leave the shelf. Never send bodies or attachments here.
const visible = "(expires_at IS NULL OR expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now'))"
const move = `INSERT INTO shelf_entries(id,owner_id,bucket,body,created,updated,stored_at,expires_at)
  SELECT id,?,?,body,created,
    strftime('%Y-%m-%dT%H:%M:%S.000Z',max(julianday('now'),julianday(updated,'+1 second'))),
    strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    CASE WHEN ?='trash' THEN strftime('%Y-%m-%dT%H:%M:%fZ','now','+30 days') END
  FROM entries WHERE id=? AND updated=?
    AND NOT EXISTS(SELECT 1 FROM files WHERE entry_id=entries.id AND data IS NULL
      AND (reserved_until IS NULL OR reserved_until>unixepoch('now')))
    AND NOT EXISTS(SELECT 1 FROM shelf_entries WHERE id=entries.id)`

async function list(db, owner, bucket) {
  if (bucket === 'trash') {
    // Bounded lazy reclamation. Visibility never relies on physical cleanup.
    await db.authorized(
      `DELETE FROM shelf_entries WHERE owner_id=? AND bucket='trash' AND id IN (
        SELECT id FROM shelf_entries WHERE owner_id=? AND bucket='trash'
          AND expires_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now') ORDER BY expires_at,id LIMIT 4)`,
      owner, owner,
    ).run()
  }
  const rows = await db.read(
    `SELECT id,json_extract(body,'$.name') AS name,json_extract(body,'$.key') AS key,
      json_extract(body,'$.type') AS type,updated AS revisionDate,stored_at AS storedAt,expires_at AS expiresAt
     FROM shelf_entries WHERE owner_id=? AND bucket=? AND ${visible} ORDER BY stored_at DESC,id`,
    owner, bucket,
  ).all()
  return { data: rows.results }
}

export async function shelfRoute(db, u, method, bucket, id, operation, version) {
  if (bucket !== 'archive' && bucket !== 'trash') throw 404
  if (!u?.id || !(await db.read('SELECT 1 AS ok FROM owner WHERE id=?', u.id).first())) throw 401
  if (method === 'GET' && id == null && operation == null) return list(db, u.id, bucket)
  const moving = method === 'POST' && operation === 'move'
  const restoring = method === 'POST' && operation === 'restore'
  const deleting = method === 'DELETE' && operation == null
  if (!moving && !restoring && !deleting) throw 405
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw 404
  if (!version) throw 428
  if (typeof version !== 'string') throw 409

  let statement
  if (moving) {
    statement = db.authorized(move, u.id, bucket, bucket, id, version)
  } else {
    const mutation = restoring ? 'UPDATE shelf_entries SET restoring=1' : 'DELETE FROM shelf_entries'
    statement = db.authorized(
      `${mutation} WHERE id=? AND owner_id=? AND bucket=? AND updated=? AND ${visible}`,
      id, u.id, bucket, version,
    )
  }
  if (!(await statement.run()).meta.changes) {
    const source = moving
      ? db.read('SELECT id FROM entries WHERE id=?', id)
      : db.read(`SELECT id FROM shelf_entries WHERE id=? AND owner_id=? AND bucket=? AND ${visible}`, id, u.id, bucket)
    throw (await source.first()) ? 409 : 404
  }
  return {}
}
