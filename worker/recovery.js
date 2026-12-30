// Isolated, loopback-only preview. No normal session can be issued here.
import { recoveryReauth, recoveryVerifier, revokeExternal } from './auth.js'
import { deletionFactor } from './mfa.js'
import { algorithm, curve, decode64, transcript, uuid } from './recovery-wire.js'

const now = () => Math.floor(Date.now()/1000)
function shape(body, keys) {
  if (!body || typeof body!=='object' || Array.isArray(body) ||
      Object.keys(body).length!==keys.length || keys.some(key=>!Object.hasOwn(body,key))) throw 400
}
async function verify(row,purpose,signature,...fields) {
  try {
    const key=await crypto.subtle.importKey('raw',decode64(row.publicKey,65),curve,false,['verify'])
    if (!await crypto.subtle.verify(algorithm,key,decode64(signature,64),transcript(purpose,row,...fields)))
      throw Error()
  } catch { throw 401 }
}
function consumeStep(db,ownerId,operation,factor) {
  return db('UPDATE mfa SET last_step=? WHERE generation=? AND EXISTS '+
    '(SELECT 1 FROM owner_recovery WHERE owner_id=? AND operation=?)',
    factor.counter,factor.generation,ownerId,operation)
}

export async function manageRecovery(db,pepper,u,origin,access,action,b) {
  if (action==='status') {
    const state=await db.read('SELECT generation,public_key,origin FROM owner_recovery WHERE owner_id=? AND stamp=?',u.id,u.stamp).first()
    return {ownerId:u.id,generation:state?.generation ?? null,publicKey:state?.public_key ?? null,originMatches:state?.origin===origin,enabled:!!state,twoFactorEnabled:!!u.mfa_enabled}
  }
  const enroll=action==='enroll'
  const common=['currentHash','code','previous']
  shape(b,enroll ? [...common,'generation','publicKey','envelope','signature'] : common)
  if (!u.mfa_enabled || !(uuid(b.previous) || (enroll && b.previous===null))) throw 409
  await recoveryReauth(pepper,u,b.currentHash)
  if (enroll) {
    if (!uuid(b.generation) || b.previous===b.generation) throw 400
    try { decode64(b.envelope,92) } catch { throw 400 }
    await verify({...b,origin,ownerId:u.id,email:u.email},'enroll',b.signature,b.previous,b.envelope)
  }
  const factor=await deletionFactor(db,pepper,u,b.code)
  const operation=crypto.randomUUID()
  const guard=`EXISTS(SELECT 1 FROM owner WHERE id=? AND stamp=?)
    AND EXISTS(SELECT 1 FROM sessions WHERE access=? AND expires>max(?,unixepoch()))
    AND EXISTS(SELECT 1 FROM mfa WHERE generation=? AND last_step<?)`
  const args=[u.id,u.stamp,access,now(),factor.generation,factor.counter]
  const write=enroll
    ? db(`INSERT INTO owner_recovery(owner_id,origin,generation,stamp,public_key,envelope,operation)
          SELECT ?,?,?,?,?,?,? WHERE ${guard}
          AND (SELECT generation FROM owner_recovery WHERE owner_id=?) IS ?
          ON CONFLICT(owner_id) DO UPDATE SET origin=excluded.origin,generation=excluded.generation,
          stamp=excluded.stamp,public_key=excluded.public_key,envelope=excluded.envelope,
          operation=excluded.operation,challenge=NULL,challenge_until=NULL,approval=NULL,approval_until=NULL`,
        u.id,origin,b.generation,u.stamp,b.publicKey,b.envelope,operation,...args,u.id,b.previous)
    : db(`UPDATE owner_recovery SET operation=? WHERE owner_id=? AND generation=? AND ${guard}`,
        operation,u.id,b.previous,...args)
  const [changed]=await db.batch([write,consumeStep(db,u.id,operation,factor),
    ...(enroll ? [] : [db('DELETE FROM owner_recovery WHERE owner_id=? AND operation=?',u.id,operation)])])
  if (!changed.meta.changes) throw 409
  return {enabled:enroll,generation:enroll ? b.generation : null}
}

export async function useRecovery(db,pepper,origin,action,b) {
  const binding=['ownerId','generation']
  const extra={
    challenge:['signature'], authorize:['nonce','code','signature'],
    complete:['approval','newHash','key','signature'],
  }
  shape(b,[...binding,...extra[action]])
  if (!uuid(b.ownerId) || !uuid(b.generation)) throw 401
  const row=await db(`SELECT o.id,o.email,o.stamp,o.wrapped,o.verifier,r.origin,r.generation,
    r.public_key AS publicKey,r.envelope,r.challenge,r.challenge_until,r.approval,r.approval_until
    FROM owner_recovery r JOIN owner o ON r.owner_id=o.id AND r.stamp=o.stamp
    WHERE o.id=? AND r.generation=? AND r.origin=? AND EXISTS(SELECT 1 FROM mfa)`,
    b.ownerId,b.generation,origin).first()
  if (!row) throw 401
  row.ownerId=row.id
  const scope='owner_id=? AND generation=? AND stamp=? AND origin=?'
  const args=[row.id,row.generation,row.stamp,origin]
  if (action==='challenge') {
    await verify(row,'challenge',b.signature)
    const nonce=crypto.randomUUID()
    const result=await db(`UPDATE owner_recovery SET challenge=?,challenge_until=? WHERE ${scope}`,
      nonce,now()+90,...args).run()
    if (!result.meta.changes) throw 409
    return {nonce}
  }
  if (action==='authorize') {
    if (!uuid(b.nonce) || b.nonce!==row.challenge || row.challenge_until<=now()) throw 401
    await verify(row,'authorize',b.signature,b.nonce,b.code)
    const factor=await deletionFactor(db,pepper,row,b.code)
    const approval=crypto.randomUUID(),operation=crypto.randomUUID()
    const [changed]=await db.batch([
      db(`UPDATE owner_recovery SET challenge=NULL,challenge_until=NULL,approval=?,approval_until=?,operation=?
          WHERE ${scope} AND challenge=? AND challenge_until>max(?,unixepoch())
          AND EXISTS(SELECT 1 FROM mfa WHERE generation=? AND last_step<?)`,
        approval,now()+90,operation,...args,b.nonce,now(),factor.generation,factor.counter),
      consumeStep(db,row.id,operation,factor),
    ])
    if (!changed.meta.changes) throw 409
    return {approval,envelope:row.envelope}
  }
  if (!uuid(b.approval) || b.approval!==row.approval || row.approval_until<=now()) throw 401
  await verify(row,'complete',b.signature,b.approval,b.newHash,b.key)
  const verifier=await recoveryVerifier(pepper,row,b.newHash,b.key)
  const stamp=crypto.randomUUID()
  // Correlate the deletion trigger with only this completion. The fresh
  // operation stamp never comes from the requester. Do not update an earlier
  // history row, even when a prior transaction was interrupted.
  const [,owner]=await db.batch([
    db(`UPDATE owner_recovery SET operation=? WHERE ${scope}
        AND approval=? AND approval_until>max(?,unixepoch())`,
      stamp,...args,b.approval,now()),
    db(`UPDATE owner SET verifier=?,wrapped=?,stamp=?,updated=?
        WHERE id=? AND stamp=? AND EXISTS(SELECT 1 FROM mfa)
        AND EXISTS(SELECT 1 FROM owner_recovery WHERE ${scope}
          AND operation=? AND approval=? AND approval_until>max(?,unixepoch()))`,
      verifier,b.key,stamp,new Date().toISOString(),row.id,row.stamp,...args,stamp,b.approval,now()),
    ...revokeExternal(db,row.id,stamp),
  ])
  if (!owner.meta.changes) throw 409
  return {recovered:true,locked:true}
}
