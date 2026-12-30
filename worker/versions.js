// All reads and writes also require the Worker's session-bound SQL helpers.
async function list(db, owner, id) {
  const { results } = await db.read(
    `SELECT e.updated,p.enabled,v.id,v.revision,v.saved_at
     FROM entries e JOIN owner o ON o.id=?
     LEFT JOIN version_policies p ON p.owner_id=o.id AND p.entry_id=e.id AND p.enabled=1
     LEFT JOIN entry_versions v ON v.entry_id=p.entry_id
     WHERE e.id=? ORDER BY v.revision DESC`,
    owner, id,
  ).all()
  if (!results.length) throw 404
  return {
    enabled: results[0].enabled === 1,
    revisionDate: results[0].updated,
    data: results.filter((r) => r.id != null).map((r) => ({
      id: r.id, revisionDate: r.revision, savedAt: r.saved_at,
    })),
  }
}

async function get(db, owner, id, versionId) {
  const row = await db.read(
    `SELECT v.body,v.revision,e.created FROM entries e
     JOIN version_policies p ON p.entry_id=e.id AND p.enabled=1
     JOIN entry_versions v ON v.entry_id=p.entry_id
     WHERE p.owner_id=? AND e.id=? AND v.id=?`,
    owner, id, versionId,
  ).first()
  if (!row) throw 404
  return { ...JSON.parse(row.body), id, creationDate: row.created, revisionDate: row.revision }
}

export async function versionsRoute(db, u, method, id, versionId, ifMatch) {
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw 404
  if (versionId != null && (typeof versionId !== 'string' || !/^[a-f0-9]{32}$/.test(versionId))) throw 404
  if (!u?.id || !(await db.read('SELECT 1 AS ok FROM owner WHERE id=?', u.id).first())) throw 401
  if (method === 'GET') return versionId == null ? list(db, u.id, id) : get(db, u.id, id, versionId)
  if (versionId != null || !['POST', 'DELETE'].includes(method)) throw 405
  if (!ifMatch) throw 428
  const active = await db.read('SELECT updated FROM entries WHERE id=?', id).first()
  if (!active) throw 404
  if (active.updated !== ifMatch) throw 409
  const revisionDate = new Date(
    Math.max(Math.floor(Date.now() / 1000) * 1000, Date.parse(active.updated) + 1000),
  ).toISOString()
  const enabled = method === 'POST'
  const stmt = enabled
    ? db.authorized(
        `INSERT INTO version_policies(entry_id,owner_id,enabled,revision)
         SELECT id,?,1,? FROM entries WHERE id=? AND updated=?
         AND NOT EXISTS(SELECT 1 FROM version_policies WHERE entry_id=entries.id)`,
        u.id, revisionDate, id, active.updated,
      )
    : db.authorized(
        `UPDATE version_policies SET enabled=0,revision=? WHERE owner_id=? AND entry_id=?
         AND enabled=1 AND EXISTS(SELECT 1 FROM entries WHERE id=? AND updated=?)`,
        revisionDate, u.id, id, id, active.updated,
      )
  if (!(await stmt.run()).meta.changes) throw 409
  return { enabled, revisionDate }
}
