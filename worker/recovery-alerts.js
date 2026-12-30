// The operator binds a separate trusted receiver, pinned to one owner. There
// is deliberately no network URL, recipient or message supplied by a caller.
const maxAttempts = 8
const batchSize = 4
const currentTime = () => Math.floor(Date.now()/1000)

export function recoveryPreview(env,origin) {
  return env.KEYTOMO_RECOVERY_PREVIEW === '1' && /^http:\/\/127\.0\.0\.1(?::[0-9]+)?$/.test(origin)
}
export async function recoveryReady(db) {
  const ready=await db(`SELECT COUNT(*) AS n FROM sqlite_master WHERE
    (type='table' AND name IN ('owner_recovery','recovery_alerts'))
    OR (type='trigger' AND name IN ('owner_recovery_retire','recovery_alert_enabled',
      'recovery_alert_replaced','recovery_alert_authorized','recovery_alert_revoked_v2',
      'recovery_alert_retention_v2'))`).first()
  return ready?.n === 8
}
function receiver(env,id) {
  if (env.KEYTOMO_RECOVERY_PREVIEW !== '1' || !id || env.RECOVERY_ALERTS_OWNER_ID !== id ||
      typeof env.RECOVERY_ALERTS?.fetch !== 'function') return null
  return env.RECOVERY_ALERTS
}

export async function recoveryAlerts(db,env,u) {
  const configured = !!receiver(env,u.id)
  const {results} = await db.read(
    'SELECT seq,event_id,kind,occurred_at,delivered_at,attempts,lease,next_attempt FROM recovery_alerts '+
    'WHERE owner_id=? ORDER BY seq DESC LIMIT 50',u.id).all()
  const undelivered=await db.read(
    'SELECT COUNT(*) AS n FROM recovery_alerts WHERE owner_id=? AND delivered_at IS NULL',u.id).first()
  const alerts=results.sort((a,b)=>b.occurred_at-a.occurred_at || b.seq-a.seq).map(row=>({
    id:row.event_id,kind:row.kind,at:row.occurred_at,
    delivery:row.delivered_at!=null ? 'delivered' : !configured ? 'unconfigured' :
      row.attempts>=maxAttempts && !(row.lease && row.next_attempt>currentTime()) ? 'failed' : 'pending',
  }))
  return {recoveryAlerts:alerts,recoveryUndelivered:undelivered?.n ?? 0}
}

async function send(service,row) {
  const controller = new AbortController()
  let timer
  try {
    const result = await Promise.race([
      service.fetch('https://recovery-notices.invalid/v1/events',{
        method:'POST',redirect:'error',signal:controller.signal,
        headers:{'content-type':'application/json','idempotency-key':row.event_id},
        body:JSON.stringify({id:row.event_id,kind:row.kind,at:row.occurred_at}),
      }),
      new Promise(resolve=>{
        timer=setTimeout(()=>{controller.abort();resolve(null)},3000)
      }),
    ])
    return result?.status===204 && result.headers.get('x-keytomo-event')===row.event_id
  } catch {
    return false
  } finally { clearTimeout(timer) }
}

export async function drainRecoveryAlerts(env) {
  const owner = env.RECOVERY_ALERTS_OWNER_ID
  const service = receiver(env,owner)
  if (!service) return
  const statement = (sql,...params)=>env.DB.prepare(sql).bind(...params)
  const {results} = await statement(
    'SELECT event_id,kind,occurred_at,attempts FROM recovery_alerts WHERE owner_id=? '+
    'AND delivered_at IS NULL AND next_attempt<=? AND attempts<? ORDER BY seq DESC LIMIT ?',
    owner,currentTime(),maxAttempts,batchSize).all()
  for (const row of results) {
    const lease=crypto.randomUUID()
    const now=currentTime()
    const claimed=await statement(
      'UPDATE recovery_alerts SET lease=?,next_attempt=?,attempts=attempts+1 '+
      'WHERE owner_id=? AND event_id=? AND delivered_at IS NULL AND attempts=? AND next_attempt<=?',
      lease,now+60,owner,row.event_id,row.attempts,now).run()
    if (!claimed.meta.changes) continue
    const ok=await send(service,row)
    const retry=currentTime()+Math.min(3600,30*2**row.attempts)
    await statement(
      'UPDATE recovery_alerts SET delivered_at=?,next_attempt=?,lease=NULL '+
      'WHERE owner_id=? AND event_id=? AND lease=?',
      ok ? Date.now() : null,ok ? 0 : retry,owner,row.event_id,lease).run()
  }
}

export async function kickRecoveryAlerts(env,ctx) {
  if (!receiver(env,env.RECOVERY_ALERTS_OWNER_ID)) return
  // Delivery trouble must not change the result of a committed operation.
  const job=drainRecoveryAlerts(env).catch(()=>{})
  if (ctx) ctx.waitUntil(job)
  else await job
}
