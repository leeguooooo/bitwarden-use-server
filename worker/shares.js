import {storeMailShare} from './share-mail.js'
import {digest} from './auth.js'
// The service validates only the transport framing. Only the recipient can
// authenticate/decrypt the selected data using the separate client-held key.
const now = "strftime('%Y-%m-%dT%H:%M:%fZ','now')"
const isId = (id) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)

function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).length !== (Object.hasOwn(input,'proofHash') ? 4 :
        Object.hasOwn(input,'recipientEmail') && Object.hasOwn(input,'requestHash') ? 5 : 3) ||
      !['ciphertext', 'ttlSeconds', 'maxViews'].every((key) => Object.hasOwn(input, key))) throw 400
  const { ciphertext, ttlSeconds, maxViews } = input
  if (Object.hasOwn(input,'proofHash') && (typeof input.proofHash!=='string' ||
      !/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(input.proofHash) ||
      ciphertext?.length>87382-47)) throw 422
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 60 || ttlSeconds > 604800 ||
      !Number.isInteger(maxViews) || maxViews < 1 || maxViews > 10) throw 422
  if (typeof ciphertext !== 'string' || ciphertext.length < 39 || ciphertext.length > 87382 ||
      !/^[A-Za-z0-9_-]+$/.test(ciphertext) || ciphertext.length % 4 === 1) throw 422
  // Canonical, unpadded base64url. Reject non-zero trailing pad bits.
  const tail = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'.indexOf(ciphertext.at(-1))
  if ((ciphertext.length % 4 === 2 && (tail & 15)) || (ciphertext.length % 4 === 3 && (tail & 3))) throw 422
}

async function assertOwner(db, owner) {
  if (!owner || !(await db.read('SELECT 1 AS ok FROM owner WHERE id=?', owner).first())) throw 401
}

export async function sharesRoute(db, u, method, id, input, env) {
  const owner = u?.id
  await assertOwner(db, owner)
  if (id != null && !isId(id)) throw 404
  if (method === 'DELETE' && id != null) {
    const result = await db.authorized('DELETE FROM shares WHERE owner_id=? AND id=?', owner, id).run()
    if (!result.meta.changes) throw 404
    return { revoked: true }
  }
  if (id != null || (method !== 'GET' && method !== 'POST')) throw 405
  if (method === 'POST') validate(input)
  // Each owner holds at most 50 rows. Expiration checks in the actual queries
  // apply even when the owner never returns to reclaim physical storage.
  await db.authorized(`DELETE FROM shares WHERE owner_id=? AND expires_at<=${now}`, owner).run()
  if (method === 'GET') {
    const { results } = await db.read(
      `SELECT id,created_at AS createdAt,expires_at AS expiresAt,
              max_views AS maxViews,remaining_views AS remainingViews,substr(ciphertext,1,3) AS mode
       FROM shares WHERE owner_id=? AND expires_at>${now} AND remaining_views>0
       ORDER BY created_at DESC,id`,
      owner,
    ).all()
    const data = results.map(({ id, createdAt, expiresAt, maxViews, remainingViews, mode }) => ({
      id, createdAt, expiresAt, maxViews, remainingViews, ...(mode==='v2.'?{recipientBound:true}:mode==='v3.'?{emailBound:true}:{}),
    }))
    return { data }
  }
  const { ciphertext, ttlSeconds, maxViews } = input
  // A dot cannot appear in the canonical v1 base64url payload. Store the
  // claim verifier and encrypted fields as one inseparable, expiring row.
  const email=Object.hasOwn(input,'recipientEmail')
  if (email && typeof input.requestHash!=='string') throw 422
  const stored=email?'v3.'+input.requestHash:input.proofHash ? 'v2.'+input.proofHash+'.'+ciphertext : ciphertext
  const created = Date.now()
  const createdAt = new Date(created).toISOString()
  const expiresAt = new Date(created + ttlSeconds * 1000).toISOString()
  const shareId = Array.from(crypto.getRandomValues(new Uint8Array(32)),
    (value) => value.toString(16).padStart(2, '0')).join('')
  // No read-then-insert quota race. Recheck the caller in this same statement.
  const parent = db.authorized(
    `INSERT INTO shares(id,owner_id,ciphertext,created_at,expires_at,max_views,remaining_views)
     SELECT ?,id,?,?,?,?,? FROM owner WHERE id=? AND ?>${now}
     AND (SELECT count(*) FROM shares WHERE owner_id=?)<50`,
    shareId, stored, createdAt, expiresAt, maxViews, maxViews, owner, expiresAt, owner,
  )
  const result=email?await storeMailShare(db,env,parent,shareId,input):await parent.run()
  if (!result.meta.changes) {
    await assertOwner(db, owner)
    throw 429
  }
  return { id: shareId, createdAt, expiresAt, maxViews, remainingViews: maxViews, ...(email?{emailBound:true}:input.proofHash?{recipientBound:true}:{}) }
}

export async function claimShare(db, id, proof) {
  if (!isId(id)) throw 404
  if (proof!==undefined && (typeof proof!=='string' || !/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(proof))) throw 404
  const prefix=proof===undefined?null:'v2.'+await digest(proof)+'.'
  // Returning the payload and consuming a view are inseparable. The final
  // update also triggers deletion. A lost response still spends that view.
  const row = await db(
    `UPDATE shares SET remaining_views=remaining_views-1
     WHERE id=? AND remaining_views>0 AND expires_at>${now}
     AND ${prefix===null?"instr(ciphertext,'.')=0":"substr(ciphertext,1,47)=?"}
     AND EXISTS(SELECT 1 FROM owner WHERE owner.id=shares.owner_id)
     RETURNING ${prefix===null?'ciphertext':'substr(ciphertext,48) AS ciphertext'}`,
    id,...(prefix===null?[]:[prefix]),
  ).first()
  if (!row) throw 404
  return { ciphertext: row.ciphertext }
}
