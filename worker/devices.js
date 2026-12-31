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

// One read snapshot for the cursor boundary, current session and page. The
// first row outside the public window is a gap marker, never returned as data.
export async function sessionEvents(db,u,access,params) {
  if (!u?.id || !access) throw 401
  const options=new Map()
  for (const [key,value] of params) {
    if (!['after','before','through','from','until'].includes(key) || options.has(key) ||
        !/^(0|[1-9][0-9]{0,15})$/.test(value) || !Number.isSafeInteger(Number(value))) throw 400
    options.set(key,Number(value))
  }
  const after=options.get('after') ?? 0
  const before=options.get('before'),through=options.get('through')
  const from=options.get('from') ?? 0,until=options.get('until') ?? 253402300800000
  if (from>=until || until>253402300800000 || (before===undefined)!==(through===undefined) ||
      (before!==undefined && (before<=after || before>through))) throw 400
  const {results}=await db.read(`WITH bounds AS (
      SELECT d.public_id AS actor,
        coalesce((SELECT max(seq) FROM session_events WHERE owner_id=d.owner_id),0) AS high,
        coalesce((SELECT seq FROM session_events WHERE owner_id=d.owner_id
          ORDER BY seq DESC LIMIT 1 OFFSET 500),0) AS dropped
      FROM session_devices d WHERE d.owner_id=? AND d.access=?
    )
    SELECT b.high,b.dropped,e.seq,e.kind,e.occurred_at,e.session_id,e.session_id=b.actor AS is_current
    FROM bounds b LEFT JOIN session_events e ON e.owner_id=?
      AND e.seq>max(b.dropped,?) AND e.seq<=coalesce(?,b.high)
      AND (? IS NULL OR e.seq<?) AND e.occurred_at>=? AND e.occurred_at<?
    ORDER BY e.seq DESC LIMIT 41`,
    u.id,access,u.id,after,through??null,before??null,before??null,from,until).all()
  if (!results.length) throw 401
  const {high,dropped}=results[0]
  if (after>high || (through!==undefined && (through>high || dropped>after))) throw 409
  const data=results.slice(0,40).filter(row=>row.seq!=null).map(row=>({
    seq:row.seq,kind:row.kind,at:row.occurred_at,sessionId:row.session_id,current:row.is_current===1,
  }))
  return {through:through??high,droppedThrough:dropped,before:results.length>40?data.at(-1).seq:null,data}
}
