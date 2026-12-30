// Match the login refresh window in auth.js, including access-expired sessions.
const refreshWindow = 7 * 86400
const iso = (seconds) => new Date(seconds * 1000).toISOString()

export async function devicesRoute(db, u, access, method, id) {
  if (!u?.id || !access) throw 401
  const cutoff = Math.floor(Date.now() / 1000) - refreshWindow
  if (method === 'GET' && id == null) {
    const rows = await db.read(
      `SELECT d.public_id,d.signed_in_at,d.refreshed_at,s.expires,s.access=? AS is_current
       FROM session_devices d JOIN sessions s ON s.access=d.access
       WHERE d.owner_id=? AND s.expires>?
       ORDER BY is_current DESC,s.expires DESC,d.public_id`,
      access, u.id, cutoff,
    ).all()
    if (!rows.results.some((row) => row.is_current === 1)) throw 401
    return {
      data: rows.results.map((row) => ({
        id: row.public_id,
        current: row.is_current === 1,
        signedInAt: row.signed_in_at,
        refreshedAt: row.refreshed_at,
        accessExpiresAt: iso(row.expires),
        refreshExpiresAt: iso(row.expires + refreshWindow),
      })),
    }
  }
  if (method !== 'DELETE' || id == null) throw 405
  if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) throw 404
  // Resolve the target's current digest in the delete itself. If the target
  // refreshes first, ON UPDATE CASCADE has already followed that rotation.
  const result = await db.authorized(
    `DELETE FROM sessions WHERE access<>? AND expires>?
       AND access=(SELECT access FROM session_devices WHERE owner_id=? AND public_id=?)
       AND EXISTS (SELECT 1 FROM session_devices WHERE owner_id=? AND access=?)`,
    access, cutoff, u.id, id, u.id, access,
  ).run()
  if (result.meta.changes) return { revoked: true }
  const actor = await db.read(
    'SELECT public_id FROM session_devices WHERE owner_id=? AND access=?', u.id, access,
  ).first()
  if (!actor) throw 401
  throw actor.public_id === id ? 409 : 404
}
