import {mailReady,mailShareAction} from './share-mail.js'
export { VaultEvents } from './notifications.js'
import { ownerMachines, machineOperation } from './machines.js'
import { memberTasksRoute, ownerTasksRoute } from './tasks.js'
import { ownerTeam, memberTeam, teamEvents, teamChanges } from './teams.js'
import { sharesRoute, claimShare } from './shares.js'
import { versionsRoute } from './versions.js'
import { devicesRoute, sessionEvents } from './devices.js'
import { shelfRoute } from './shelf.js'
import { teamAuditRoute } from './team-audit.js'
import { recoveryPreview, recoveryReady, recoveryAlerts, kickRecoveryAlerts, drainRecoveryAlerts } from './recovery-alerts.js'
import { manageRecovery, useRecovery } from './recovery.js'
import { mfaChallenge } from './mfa.js'
import { register, login, profile, kdf, digest, securityStatus, updateSecurity } from './auth.js'
import { list, entries, requirePersonalWrite, createDraftItem, createDocument, stageAttachment, commitAttachments } from './entries.js'
import { folders, folderRoute, fileRoute, downloadTicket } from './storage.js'
async function body(req, limit = 262144) {
  const reader = req.body?.getReader()
  if (!reader) return ''
  const decode = new TextDecoder()
  let size = 0,
    text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decode.decode()
    if ((size += value.length) > limit) throw 413
    text += decode.decode(value, { stream: true })
  }
}
// Existing notification sockets must also re-check their session after a
// recovery. Sending this nudge is best effort; the database is authoritative.
async function notifyChange(env,ctx,ownerId) {
  if (!env.EVENTS) return
  const job=Promise.resolve()
    .then(()=>env.EVENTS.get(env.EVENTS.idFromName(ownerId)).fetch('https://events.local/change',{method:'POST'}))
    .catch(()=>{})
  if (ctx) ctx.waitUntil(job)
  else await job
}
async function route(req, env, { origin, pathname: p, searchParams }, ctx) {
  const db = (sql, ...args) => (args.length ? env.DB.prepare(sql).bind(...args) : env.DB.prepare(sql))
  db.batch = (statements) => env.DB.batch(statements)
  const m = req.method
  // Trusted-device login is not available for this personal vault.
  if (m === 'GET' && p === '/api/devices/knowndevice') return false
  if (p === '/api/config')
    return {
      object: 'config',
      version: '2026.11.0',
      gitHash: '',
      server: { name: 'KeyTomo', url: origin },
      environment: {
        vault: origin,
        api: origin + '/api',
        identity: origin + '/identity',
        notifications: origin + '/notifications',
        icons: origin + '/icons',
      },
      featureStates: {},
    }
  if (p === '/v1/info')
    return {
      protocol: 1,
      registration: !(await db('SELECT id FROM owner').first()),
      kdf,
      deployment: /^[a-f0-9]{32}$/.test(env.KEYTOMO_DEPLOY_ID) ? env.KEYTOMO_DEPLOY_ID : undefined,
    }
  if (
    [
      '/identity/accounts/prelogin',
      '/identity/accounts/prelogin/password',
      '/api/accounts/prelogin',
    ].includes(p)
  )
    return {
      ...kdf,
      kdfSettings: { kdfType: 0, iterations: 600000, memory: null, parallelism: null },
      salt: null,
    }
  if (!env.PEPPER || env.PEPPER.length < 40) throw 503
  const recovery = p.match(/^\/v1\/recovery\/(status|enroll|revoke|challenge|authorize|complete)$/)?.[1]
  if (p.startsWith('/v1/recovery/')) {
    if (!recovery || !recoveryPreview(env,origin) || req.headers.has('origin') ||
        searchParams.size || m!==(recovery==='status' ? 'GET' : 'POST')) throw 404
    if (m==='POST' && req.headers.get('content-type')!=='application/json') throw 400
  }
  const security = p.match(/^\/v1\/security\/(enable|disable|password|revoke|reset-access|delete)$/)
  if (m === 'POST' && (security || recovery || ['/v1/setup', '/identity/connect/token'].includes(p))) {
    if (
      env.AUTH_LIMIT &&
      !(await env.AUTH_LIMIT.limit({ key: req.headers.get('cf-connecting-ip') || 'local' })).success
    )
      throw 429
  }
  if (recovery && !await recoveryReady(db)) throw 503
  if (['challenge','authorize','complete'].includes(recovery)) {
    if (req.headers.has('authorization')) throw 400
    const input=JSON.parse(await body(req,4096))
    const result=await useRecovery(db,env.PEPPER,origin,recovery,input)
    if (recovery!=='challenge') await kickRecoveryAlerts(env,ctx)
    if (recovery==='complete') await notifyChange(env,ctx,input.ownerId)
    return result
  }
  if (m === 'POST' && ['/v1/setup', '/identity/connect/token'].includes(p)) {
    // A setup request received before deletion cannot wait for the owner slot
    // to become empty while its body is still streaming.
    if (p === '/v1/setup' && (await db('SELECT 1 FROM owner').first())) throw 409
    const data = await body(req)
    if (p === '/v1/setup')
      return register(db, env.PEPPER, JSON.parse(data), req.headers.get('x-setup'), env.SETUP)
    return login(
      db,
      env.PEPPER,
      await db('SELECT owner.*, EXISTS(SELECT 1 FROM mfa) AS mfa_enabled FROM owner').first(),
      new URLSearchParams(data),
      origin,
    )
  }
  if (m === 'POST' && p === '/identity/connect/revocation') {
    const token = new URLSearchParams(await body(req)).get('token')
    if (token) {
      const hash = await digest(token)
      await db('DELETE FROM sessions WHERE refresh=? OR access=?', hash, hash).run()
    }
    return {}
  }
  if (p.startsWith('/v1/machine/')) {
    if (m!=='POST' || searchParams.size || req.headers.has('origin') || req.headers.get('content-type')!=='application/json') throw 400
    const operation=p.match(/^\/v1\/machine\/[^/]+\/(claim|start|finish)$/)?.[1]
    if (!operation) throw 404
    if (env.AUTH_LIMIT && !(await env.AUTH_LIMIT.limit({key:'machine/'+operation+'/'+(req.headers.get('cf-connecting-ip') || 'local')})).success) throw 429
    const match=/^Machine ([a-f0-9]{64})$/.exec(req.headers.get('authorization') || '')
    if (!match) throw 401
    return machineOperation(db,p,match[1],req.headers.get('if-match'),JSON.parse(await body(req,512)))
  }
  if (p === '/v1/member' || p.startsWith('/v1/member/')) {
    if (env.AUTH_LIMIT && !(await env.AUTH_LIMIT.limit({
      key: 'team/' + (req.headers.get('cf-connecting-ip') || 'local'),
    })).success) throw 429
    const match = /^Team ([a-f0-9]{64})$/.exec(req.headers.get('authorization') || '')
    if (!match) throw 401
    if (searchParams.size) throw 400
    try { if (await body(req, 0)) throw 400 } catch { throw 400 }
    if (p==='/v1/member/tasks' || p.startsWith('/v1/member/tasks/'))
      return memberTasksRoute(db,match[1],m,p,req.headers.get('if-match'))
    return memberTeam(db,match[1],m,p,req.headers.get('if-match'))
  }
  const emailShare=p.match(/^\/v1\/shares\/([a-f0-9]{64})\/(request-code|claim-code)$/)
  if (emailShare) {
    const proof=/^ShareMail ([A-Za-z0-9_-]{43})$/.exec(req.headers.get('authorization') || '')
    if (!proof || m!=='POST' || searchParams.size || req.headers.get('content-type')!=='application/json' ||
        (req.headers.has('origin') && req.headers.get('origin')!==origin)) throw 404
    if (env.AUTH_LIMIT && !(await env.AUTH_LIMIT.limit({
      key:'share-mail/'+(req.headers.get('cf-connecting-ip') || 'local'),
    })).success) throw 429
    let input
    try { input=JSON.parse(await body(req,1024)) } catch { throw 404 }
    return mailShareAction(db,env,ctx,emailShare[1],emailShare[2],proof[1],input)
  }
  const bound=p.match(/^\/v1\/shares\/([a-f0-9]{64})\/claim-bound$/)
  if (bound) {
    const proof=/^Share ([A-Za-z0-9_-]{43})$/.exec(req.headers.get('authorization') || '')
    if (!proof || m!=='POST' || searchParams.size ||
        (req.headers.has('origin') && req.headers.get('origin')!==origin)) throw 404
    try { if (await body(req,0)) throw 404 } catch { throw 404 }
    return claimShare(db,bound[1],proof[1])
  }
  const claim = p.match(/^\/v1\/shares\/([a-f0-9]{64})\/claim$/)
  if (p.startsWith('/v1/shares/') && p.endsWith('/claim') && !claim) throw 404
  if (claim) {
    if (m !== 'POST' || searchParams.size) throw 404
    try { if (await body(req, 0)) throw 404 } catch { throw 404 }
    return claimShare(db, claim[1])
  }
  const ticket = p.match(/^\/api\/download\/([a-f0-9-]{36})$/)
  if (ticket && m === 'GET') return downloadTicket(db, ticket[1], searchParams.get('ticket'))
  const socket =
    m === 'GET' && p === '/notifications/hub' && req.headers.get('upgrade')?.toLowerCase() === 'websocket'
  const auth =
    req.headers.get('authorization') ||
    (socket && searchParams.has('access_token') ? 'Bearer ' + searchParams.get('access_token') : '')
  if (!auth.startsWith('Bearer ')) throw 401
  const access = await digest(auth.slice(7))
  const u = await db(
    'SELECT owner.*, EXISTS(SELECT 1 FROM mfa) AS mfa_enabled, sessions.expires FROM owner JOIN sessions ON sessions.access=? AND sessions.expires>?',
    access,
    Math.floor(Date.now() / 1000),
  ).first()
  if (!u) throw 401
  // A body stream or upload can outlive this owner. Bind every personal-data
  // statement to the original session at SQL execution time, not only at entry.
  // All writes include a WHERE clause; inserts use INSERT ... SELECT ... WHERE.
  db.authorized = (sql, ...args) =>
    db(
      sql +
        ' AND EXISTS (SELECT 1 FROM owner o JOIN sessions s ON s.access=? WHERE o.id=? AND o.stamp=? AND s.expires>max(?,unixepoch()))',
      ...args,
      access,
      u.id,
      u.stamp,
      Math.floor(Date.now() / 1000),
    )
  db.read = (sql, ...args) => db.authorized('SELECT * FROM (' + sql + ') WHERE 1', ...args)
  if (recovery) {
    try {
      const result = await manageRecovery(db,env.PEPPER,u,origin,access,recovery,
        m==='POST' ? JSON.parse(await body(req,4096)) : null)
      if (m==='POST') await kickRecoveryAlerts(env,ctx)
      return result
    } catch (error) {
      if (error===401) throw 403
      throw error
    }
  }
  if (p==='/v1/team/machines' || p.startsWith('/v1/team/machines/')) {
    if (searchParams.size) throw 400
    const data=await body(req,102400)
    if (m==='GET' && data) throw 400
    return ownerMachines(db,u,m,p,req.headers.get('if-match'),data ? JSON.parse(data) : undefined)
  }
  if (p==='/v1/team/tasks' || p.startsWith('/v1/team/tasks/')) {
    if (searchParams.size) throw 400
    const data=await body(req,1024)
    if (m==='GET' && data) throw 400
    return ownerTasksRoute(db,u,m,p,req.headers.get('if-match'),data ? JSON.parse(data) : undefined)
  }
  if (p === '/v1/team/changes' && m === 'GET') return teamChanges(db,u,searchParams)
  if (p === '/v1/team/events' && m === 'GET') return teamEvents(db,u,searchParams)
  if (p === '/v1/team/preview') return teamAuditRoute(db, req, env)
  if (p === '/v1/team' || p.startsWith('/v1/team/')) {
    if (searchParams.size) throw 400
    let input
    if (/^\/v1\/team\/groups(?:\/[a-f0-9-]{36})?$/.test(p) && ['POST','PUT','DELETE'].includes(m))
      input = JSON.parse(await body(req,8388608))
    else if (m === 'POST' || m === 'PUT') input = JSON.parse(await body(req,524288))
    else if (await body(req,0)) throw 400
    return ownerTeam(db,u,m,p,input,req.headers.get('if-match'))
  }
  if (m === 'GET' && p === '/v1/security') {
    const status=await securityStatus(db,u)
    if (recoveryPreview(env,origin)) {
      // Missing optional tables must not disable ordinary account security.
      try {
        if (await recoveryReady(db)) {
          await kickRecoveryAlerts(env,ctx)
          Object.assign(status,await recoveryAlerts(db,env,u))
        } else status.recoveryMigrationRequired=true
      } catch { status.recoveryMigrationRequired=true }
    }
    return status
  }
  const events = () => env.EVENTS.get(env.EVENTS.idFromName(u.id))
  if (socket) {
    if (!env.EVENTS) throw 404
    const session = await db('SELECT channel FROM session_channels WHERE access=?', access).first()
    if (!session) throw 401
    return events().fetch('https://events.local/connect', {
      headers: { Upgrade: 'websocket', access: session.channel, expires: String(u.expires * 1000) },
    })
  }
  const changed = async (promise) => {
    const result = await promise
    if (m !== 'GET') await notifyChange(env,ctx,u.id)
    return result
  }
  if (m === 'POST' && security) {
    // The session is valid, but re-authentication for this specific operation can fail.
    try {
      const result=await changed(updateSecurity(db, env.PEPPER, u, access, security[1], JSON.parse(await body(req))))
      if (recoveryPreview(env,origin)) await kickRecoveryAlerts(env,ctx)
      return result
    } catch (error) {
      if (error === 401) throw 403
      throw error
    }
  }
  if (p==='/v1/share-options' && m==='GET' && !searchParams.size) {
    return {email:await mailReady(db,env)}
  }
  const share = p.match(/^\/v1\/shares(?:\/([a-f0-9]{64}))?$/)
  if (share) {
    if (searchParams.size) throw 400
    let input
    if (m === 'POST') input = JSON.parse(await body(req,90000))
    else if (await body(req,0)) throw 400
    return sharesRoute(db,u,m,share[1],input,env)
  }
  if (p==='/v1/login-denials') {
    if (m!=='GET') throw 405
    if (searchParams.size || await body(req,0)) throw 400
    const {results}=await db.read(`SELECT unixepoch()/900*900 AS current_bucket,
        d.bucket,d.credentials,d.second_factor
      FROM owner o LEFT JOIN login_denials d ON d.owner_id=o.id
        AND d.bucket BETWEEN (unixepoch()/900-671)*900 AND unixepoch()/900*900
      WHERE o.id=? ORDER BY d.bucket DESC LIMIT 672`,u.id).all()
    if (!results.length) throw 401
    return {currentBucket:results[0].current_bucket*1000,data:results.filter(row=>row.bucket!=null)
      .map(row=>({at:row.bucket*1000,credentials:row.credentials,secondFactor:row.second_factor}))}
  }
  if (p==='/v1/session-events') {
    if (m!=='GET') throw 405
    if (await body(req,0)) throw 400
    return sessionEvents(db,u,access,searchParams)
  }
  const device = p.match(/^\/v1\/devices(?:\/([a-f0-9]{32}))?$/)
  const history = p.match(/^\/v1\/items\/([a-f0-9-]{36})\/versions(?:\/([a-f0-9]{32}))?$/)
  if (device || history) {
    if (searchParams.size) throw 400
    if (req.body) {
      // Some adapters expose an empty DELETE request as a zero-byte stream.
      const reader = req.body.getReader()
      for (;;) {
        const chunk = await reader.read()
        if (chunk.done) break
        if (chunk.value.byteLength) {
          await reader.cancel()
          throw 400
        }
      }
    }
    if (history) return changed(versionsRoute(db, u, m, history[1], history[2], req.headers.get('if-match')))
    return changed(devicesRoute(db, u, access, m, device[1]))
  }
  const shelf = p.match(/^\/v1\/shelf\/(archive|trash)(?:\/([a-f0-9-]{36})(?:\/(move|restore))?)?$/)
  if (shelf) return changed(shelfRoute(db, u, m, shelf[1], shelf[2], shelf[3], req.headers.get('if-match')))
  if (p==='/v1/attachment-sets' && m==='GET' && !searchParams.size) {
    // A server upgraded before its schema must not advertise readiness.
    await db.read('SELECT id FROM file_stages LIMIT 0').all()
    return {protocol:'attachment-set-v1',maxManifestBytes:1500000}
  }
  const staging=p.match(/^\/v1\/attachment-sets\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?:\/(0|[1-9]\d{0,7}))?$/)
  if (staging) {
    if (searchParams.size) throw 400
    const [,batch,position]=staging
    if (m==='PUT' && position!==undefined)
      return stageAttachment(db,access,batch,Number(position),JSON.parse(await body(req,1404096)))
    if (m==='POST' && position===undefined)
      return changed(commitAttachments(db,u,access,batch,JSON.parse(await body(req,1762200))))
    if (m==='DELETE' && position===undefined) {
      await db.authorized('DELETE FROM file_stages WHERE session_hash=? AND batch_id=?',access,batch).run()
      return {ok:true}
    }
    throw 405
  }
  if (p === '/v1/documents' && m === 'POST') {
    if (searchParams.size) throw 400
    return changed(createDocument(db,u,JSON.parse(await body(req,1672144))))
  }
  const draftCreate=p.match(/^\/v1\/draft-items\/([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/)
  if (draftCreate) {
    if (searchParams.size) throw 400
    if (m==='GET') {
      // Start at the authenticated owner so a revoked session cannot look
      // like a missing receipt. Inactive items expose no identifier or data.
      const result=await db.read(`SELECT r.request_id, e.id FROM owner o
        LEFT JOIN draft_creations r ON r.owner_id=o.id AND r.request_id=?
        LEFT JOIN entries e ON e.id=r.entry_id WHERE o.id=?`,draftCreate[1],u.id).first()
      if (!result) throw 401
      if (!result.request_id) return {status:'absent'}
      return result.id ? {status:'active',id:result.id} : {status:'inactive'}
    }
    if (m!=='PUT') throw 405
    return changed(createDraftItem(db,u,draftCreate[1],JSON.parse(await body(req))))
  }
  const write = (...args) => changed(entries(db, u, ...args))
  const folder = p.match(/^\/(api|v1)\/folders(?:\/([a-f0-9-]{36}))?$/)
  if (folder) {
    const input = ['POST', 'PUT'].includes(m) ? JSON.parse(await body(req, 8192)) : {}
    return changed(folderRoute(db, m, folder[2], input, req.headers.get('if-match'), folder[1] === 'v1'))
  }
  const file = p.match(
    /^\/(v1\/items|api\/ciphers)\/([a-f0-9-]{36})\/(attachments?)(?:\/(v2|[a-f0-9-]{36}))?$/,
  )
  if (file && file[3] === (file[1] === 'v1/items' ? 'attachments' : 'attachment')) {
    return changed(fileRoute(db, req, origin, access, file, body, () => entries(db, u, 'GET', file[2])))
  }
  if (p === '/v1/logout' && m === 'POST') {
    await db('DELETE FROM sessions WHERE access=?', access).run()
    return {}
  }
  if (p === '/api/accounts/key-management/user-key-id' && m === 'POST') {
    const { userKeyId } = JSON.parse(await body(req))
    if (typeof userKeyId !== 'string' || userKeyId.length !== 32) throw 400
    if (
      !(
        await db
          .authorized('UPDATE owner SET key_id=? WHERE (key_id IS NULL OR key_id=?)', userKeyId, userKeyId)
          .run()
      ).meta.changes
    )
      throw 409
    return {}
  }
  if (p === '/api/accounts/profile') return profile(u)
  if (p === '/api/accounts/revision-date') return Date.parse(u.updated)
  if (p === '/api/sync')
    return {
      object: 'sync',
      profile: profile(u),
      folders: await folders(db),
      collections: [],
      policies: [],
      sends: [],
      domains: { equivalentDomains: [], globalEquivalentDomains: [], object: 'domains' },
      ciphers: await list(db),
      userDecryptionOptions: profile(u).userDecryptionOptions,
    }
  if (p === '/api/ciphers/create' && m === 'POST') {
    const envelope=JSON.parse(await body(req))
    requirePersonalWrite(envelope,u)
    return write(m,null,envelope.cipher)
  }
  const match = p.match(/^\/(api\/ciphers|v1\/items)(?:\/([a-f0-9-]{36}))?$/)
  if (match) {
    const b = ['POST', 'PUT'].includes(m) ? JSON.parse(await body(req)) : {}
    const version = req.headers.get('if-match') || b.lastKnownRevisionDate
    if (match[1] === 'v1/items' && ['PUT', 'DELETE'].includes(m) && !version) throw 428
    return write(m, match[2], b, version)
  }
  throw 404
}
export default {
  async scheduled(_event, env) { await drainRecoveryAlerts(env) },
  async fetch(req, env, ctx) {
    const url = new URL(req.url)
    const headers = {
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'access-control-allow-headers': '* , Authorization',
      'access-control-expose-headers': 'Retry-After',
    }
    // Public rollout ID, also returned by /v1/info. No account or token data.
    if (/^[a-f0-9]{32}$/.test(env.KEYTOMO_DEPLOY_ID))
      headers['x-keytomo-deployment'] = env.KEYTOMO_DEPLOY_ID
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    try {
      const response = await route(req, env, url, ctx)
      return response instanceof Response ? response : Response.json(response, { headers })
    } catch (error) {
      if (error === mfaChallenge) return Response.json(mfaChallenge, { status: 400, headers })
      const status = error instanceof SyntaxError ? 400 : Number.isInteger(error) ? error : 500
      const invalid = status === 401 && url.pathname === '/identity/connect/token'
      return Response.json(
        invalid
          ? {
              error: 'invalid_grant',
              error_description: 'Login failed',
              ErrorModel: { Message: 'Login failed' },
            }
          : { error: status },
        { status: invalid ? 400 : status, headers },
      )
    }
  },
}
