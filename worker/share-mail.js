import { digest } from './auth.js'
const utf8=new TextEncoder()
const validToken=value=>typeof value==='string' && /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(value)
const now="strftime('%Y-%m-%dT%H:%M:%fZ','now')"

export function shareAddress(value) {
  if (typeof value!=='string' || value.length>254 || value.includes('..')) return null
  const parts=value.split('@')
  if (parts.length!==2) return null
  const [local,domain]=parts
  if (!/^[A-Za-z0-9_+.-]{1,64}$/.test(local) || local.startsWith('.') || local.endsWith('.') ||
      !domain.includes('.') || !domain.split('.').every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(s))) return null
  return local+'@'+domain.toLowerCase()
}

export function mailEnabled(env) {
  return !!shareAddress(env?.SHARE_FROM) && typeof env?.SHARE_MAIL?.send==='function'
}
const ready="EXISTS(SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='share_mail_redeem')"
export async function mailReady(db,env) {
  if (!mailEnabled(env)) return false
  const row=await db.read("SELECT count(*) n FROM sqlite_master WHERE (type='table' AND name='share_mail') OR (type='trigger' AND name='share_mail_redeem')").first()
  return row?.n===2
}
async function verifier(env,id,kind,value) {
  const key=await crypto.subtle.importKey('raw',utf8.encode(env.PEPPER),
    {name:'HMAC',hash:'SHA-256'},false,['sign'])
  const sig=await crypto.subtle.sign('HMAC',key,utf8.encode(JSON.stringify(['kt-share-v3',kind,id,value])))
  return btoa(String.fromCharCode(...new Uint8Array(sig)))
}
export async function storeMailShare(db,env,parent,id,input) {
  const email=shareAddress(input.recipientEmail)
  if (!email || !validToken(input.requestHash)) throw 422
  if (!await mailReady(db,env)) throw 503
  const recipient=await verifier(env,id,'recipient',email)
  const child=db.authorized(`INSERT INTO share_mail(share_id,recipient_hash,payload)
    SELECT id,?,? FROM shares WHERE id=? AND ciphertext=? AND ${ready}`,
    recipient,input.ciphertext,id,'v3.'+input.requestHash)
  const guard=db(`UPDATE shares SET ciphertext=NULL WHERE id=?
    AND NOT EXISTS(SELECT 1 FROM share_mail WHERE share_id=shares.id)`,id)
  const [row]=await db.batch([parent,child,guard])
  return row
}
function exact(value,keys) {
  if (!value || typeof value!=='object' || Array.isArray(value) ||
      Object.keys(value).length!==keys.length || !keys.every(k=>Object.hasOwn(value,k))) throw 404
}
function generateCode() {
  // Uniform decimal digits without modulo bias.
  let result=''
  while (result.length<8) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      if (byte<250) result+=String(byte%10)
      if (result.length===8) break
    }
  }
  return result
}
const live=`EXISTS(SELECT 1 FROM shares s JOIN owner o ON o.id=s.owner_id
  WHERE s.id=share_mail.share_id AND s.ciphertext=? AND s.remaining_views>0 AND s.expires_at>${now})`
async function issue(db,env,id,marker,challenge,to,language) {
  const code=generateCode()
  const emailHash=await verifier(env,id,'recipient',to)
  const codeHash=await verifier(env,id,challenge,code)
  const reserved=await db(`UPDATE share_mail SET sent=sent+1,next_send=unixepoch()+60,
    challenge=?,code_hash=?,valid_until=unixepoch()+600,attempts=0,consumed=0
    WHERE share_id=? AND recipient_hash=? AND sent<20 AND next_send<=unixepoch() AND ${ready} AND ${live}`,
    challenge,codeHash,id,emailHash,marker).run()
  if (!reserved.meta.changes) return
  const [subject,text]={
    en:['KeyTomo verification code','Enter this code only on the KeyTomo page you opened. It expires in 10 minutes. Ignore this message if you did not request it.'],
    zh:['KeyTomo 验证码','请仅在你刚才打开的 KeyTomo 页面输入此验证码，10 分钟内有效。如果不是你发起的请求，请忽略此邮件。'],
    ja:['KeyTomo 確認コード','先ほど開いた KeyTomo ページでのみ入力してください。有効期限は10分です。心当たりがない場合は無視してください。'],
  }[language]
  // The delivery provider receives neither the link nor the share ID.
  try {
    await env.SHARE_MAIL.send({to,from:env.SHARE_FROM,subject,text:code+'\n\n'+text})
  } catch {
    // Never retry a send or erase a later reservation after an ambiguous failure.
    await db('UPDATE share_mail SET code_hash=NULL WHERE share_id=? AND challenge=?',id,challenge).run()
  }
}
export async function mailShareAction(db,env,ctx,id,op,requestToken,input) {
  if (!mailEnabled(env) || !validToken(requestToken)) throw 404
  const marker='v3.'+await digest(requestToken)
  if (op==='request-code') {
    exact(input,['email','language'])
    const to=shareAddress(input.email)
    if (!to || !['en','zh','ja'].includes(input.language)) throw 404
    const challenge=crypto.randomUUID()
    // Return the same response for mismatches, cooldown, expiry and delivery errors.
    const job=issue(db,env,id,marker,challenge,to,input.language).catch(()=>{})
    if (ctx?.waitUntil) ctx.waitUntil(job)
    else await job
    return {challenge}
  }
  exact(input,['challenge','code'])
  const {challenge,code}=input
  if (typeof challenge!=='string' || !/^[a-f0-9-]{36}$/.test(challenge) ||
      typeof code!=='string' || !/^[0-9]{8}$/.test(code)) throw 404
  const hash=await verifier(env,id,challenge,code)
  const row=await db(`UPDATE share_mail SET attempts=attempts+1,
    consumed=(code_hash=?), code_hash=CASE WHEN code_hash=? OR attempts=4 THEN NULL ELSE code_hash END
    WHERE share_id=? AND challenge=? AND valid_until>unixepoch() AND attempts<5 AND consumed=0
      AND code_hash IS NOT NULL AND ${live}
      AND ${ready}
    RETURNING CASE WHEN consumed=1 THEN payload END AS ciphertext`,hash,hash,id,challenge,marker).first()
  if (!row?.ciphertext) throw 404
  return {ciphertext:row.ciphertext}
}
