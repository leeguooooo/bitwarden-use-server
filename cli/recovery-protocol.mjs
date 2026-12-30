// Preview only. No recovery material is passed to a web page or to a
// destination named by a file. Only the CLI file adapter handles disk I/O.
import { timingSafeEqual } from 'node:crypto'
import { b64, identity, open, random, seal } from '../ui/crypto.js'
import { algorithm, curve, decode64, format, transcript, uuid } from '../worker/recovery-wire.js'

function requireValue(ok) {
  if (!ok) throw Error('Recovery operation not confirmed')
}
function local(vault) {
  requireValue(/^http:\/\/127\.0\.0\.1(?::[0-9]+)?$/.test(vault.origin))
}
function account(email) {
  requireValue(typeof email==='string' && /^\S+@\S+\.\S+$/.test(email.trim()))
  return email.trim().toLowerCase()
}
async function sign(key, purpose, binding, ...parts) {
  return b64(await crypto.subtle.sign(algorithm,key,transcript(purpose,binding,...parts)))
}
async function fresh(ask) {
  const code=await ask()
  requireValue(typeof code==='string' && /^\d{6}$/.test(code))
  return code
}
function bindingOf({origin,email,ownerId,generation,publicKey}) {
  return {origin,email,ownerId,generation,publicKey}
}
function parameters(binding,iv) {
  return {name:'AES-GCM',iv,additionalData:transcript('vault-key',binding)}
}

async function readKit(bytes,vault,email) {
  requireValue(bytes instanceof Uint8Array && bytes.length && bytes.length<=4096)
  const kit=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
  requireValue(kit?.format===format && kit.origin===vault.origin && kit.email===account(email) &&
    uuid(kit.ownerId) && uuid(kit.generation) && Object.keys(kit).length===8)
  const pub=await crypto.subtle.importKey('raw',decode64(kit.publicKey,65),curve,false,['verify'])
  const raw=decode64(kit.wrappingKey,32)
  try {
    const der=decode64(kit.signingKey,138)
    try {
      const wrapping=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['decrypt'])
      const signing=await crypto.subtle.importKey('pkcs8',der,curve,false,['sign'])
      const probe=transcript('read-back',kit,crypto.randomUUID())
      requireValue(await crypto.subtle.verify(algorithm,pub,await crypto.subtle.sign(algorithm,signing,probe),probe))
      return {binding:bindingOf(kit),wrapping,signing}
    } finally { der.fill(0) }
  } finally { raw.fill(0) }
}

export async function recoveryStatus(vault) {
  local(vault)
  const s=await vault.request('/v1/recovery/status')
  requireValue(uuid(s.ownerId) && (s.generation===null || uuid(s.generation)) &&
    s.enabled===!!s.generation && typeof s.twoFactorEnabled==='boolean')
  return s
}

// Confirm a generation after an interrupted activation, not the usability of
// the wrapping key. No challenge is issued and the file never leaves the CLI.
export async function checkRecovery(vault,email,bytes) {
  local(vault)
  const {binding}=await readKit(bytes,vault,email)
  const state=await recoveryStatus(vault)
  return state.enabled && state.originMatches===true && state.twoFactorEnabled && binding.ownerId===state.ownerId &&
    binding.generation===state.generation && binding.publicKey===state.publicKey
}

async function enrollment(vault,email,pass,status,saveAndRead) {
  const profile=await vault.request('/api/accounts/profile')
  requireValue(profile.id===status.ownerId && profile.email===account(email) && profile.twoFactorEnabled)
  const {wrap,hash}=await identity(email,pass)
  let userKey,encoded,saved,privateKey,raw,check
  try {
    userKey=await open(wrap,profile.key)
    requireValue(userKey.length===64)
    const pair=await crypto.subtle.generateKey(curve,true,['sign','verify'])
    const binding={
      origin:vault.origin, email:profile.email, ownerId:profile.id, generation:crypto.randomUUID(),
      publicKey:b64(await crypto.subtle.exportKey('raw',pair.publicKey)),
    }
    privateKey=new Uint8Array(await crypto.subtle.exportKey('pkcs8',pair.privateKey))
    raw=random(32)
    const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt'])
    const iv=random(12)
    const ciphertext=await crypto.subtle.encrypt(parameters(binding,iv),key,userKey)
    const envelope=b64(new Uint8Array([...iv,...new Uint8Array(ciphertext)]))
    encoded=new TextEncoder().encode(JSON.stringify({
      format,...binding,wrappingKey:b64(raw),signingKey:b64(privateKey),
    }))
    const copy=encoded.slice()
    try { saved=await saveAndRead(copy) }
    finally { if (saved!==copy) copy.fill(0) }
    requireValue(saved instanceof Uint8Array && saved.length===encoded.length && timingSafeEqual(encoded,saved))
    const file=await readKit(saved,vault,email)
    check=new Uint8Array(await crypto.subtle.decrypt(parameters(binding,iv),file.wrapping,ciphertext))
    requireValue(timingSafeEqual(check,userKey))
    return {previous:status.generation,generation:binding.generation,publicKey:binding.publicKey,
      envelope,currentHash:hash,signature:await sign(file.signing,'enroll',binding,status.generation,envelope)}
  } finally {
    for (const bytes of [wrap,userKey,raw,privateKey,encoded,saved,check])
      if (bytes instanceof Uint8Array) bytes.fill(0)
  }
}
export async function enrollRecovery(vault,email,pass,saveAndRead,askFresh) {
  const status=await recoveryStatus(vault)
  requireValue(status.twoFactorEnabled)
  const body=await enrollment(vault,email,pass,status,saveAndRead)
  const result=await vault.request('/v1/recovery/enroll','POST',{...body,code:await fresh(askFresh)})
  requireValue(result?.enabled===true && result.generation===body.generation)
}
export async function revokeRecovery(vault,email,pass,askFresh) {
  const status=await recoveryStatus(vault)
  requireValue(status.enabled && status.twoFactorEnabled)
  const {wrap,hash}=await identity(account(email),pass)
  wrap.fill(0)
  const result=await vault.request('/v1/recovery/revoke','POST',{
    previous:status.generation,currentHash:hash,code:await fresh(askFresh),
  })
  requireValue(result?.enabled===false && result.generation===null)
}
export async function restoreRecovery(vault,email,newPass,bytes,askFresh,beforeCommit=()=>{}) {
  local(vault)
  requireValue(typeof newPass==='string' && newPass.trim().length>=14)
  const {binding,signing,wrapping}=await readKit(bytes,vault,email)
  const ids={ownerId:binding.ownerId,generation:binding.generation}
  const post=(action,body)=>vault.request('/v1/recovery/'+action,'POST',{...ids,...body})
  const {nonce}=await post('challenge',{signature:await sign(signing,'challenge',binding)})
  requireValue(uuid(nonce))
  const code=await fresh(askFresh)
  const {approval,envelope}=await post('authorize',{
    nonce,code,signature:await sign(signing,'authorize',binding,nonce,code),
  })
  requireValue(uuid(approval))
  const packet=decode64(envelope,92)
  const userKey=new Uint8Array(await crypto.subtle.decrypt(
    parameters(binding,packet.subarray(0,12)),wrapping,packet.subarray(12)))
  try {
    requireValue(userKey.length===64)
    const {hash,wrap}=await identity(binding.email,newPass)
    let key
    try { key=await seal(wrap,userKey) } finally { wrap.fill(0) }
    const signature=await sign(signing,'complete',binding,approval,hash,key)
    beforeCommit()
    const result=await post('complete',{approval,newHash:hash,key,signature})
    requireValue(result?.recovered===true && result.locked===true)
  } finally { userKey.fill(0) }
}
