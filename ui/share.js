import { b64, random } from './crypto.js'

const utf8 = new TextEncoder()
const encode = bytes => b64(bytes).replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '')
function decode(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,87382}$/.test(value)) throw Error('Invalid share')
  const bytes = Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')), c => c.charCodeAt(0))
  if (encode(bytes) !== value) throw Error('Invalid share')
  return bytes
}
function params(origin, iv) {
  const u = new URL(origin)
  if (u.origin !== origin || (u.protocol !== 'https:' && !(u.protocol === 'http:' &&
      ['localhost','127.0.0.1'].includes(u.hostname)))) throw Error('Invalid origin')
  return { name:'AES-GCM', iv, additionalData:utf8.encode('KeyTomo share v1\n' + origin), tagLength:128 }
}
function checkFields(fields) {
  if (!Array.isArray(fields) || !fields.length || fields.length > 512) throw Error('Invalid fields')
  for (const pair of fields) {
    if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(s => typeof s === 'string' && s.length))
      throw Error('Invalid fields')
  }
}
export async function sealShare(origin,fields) {
  checkFields(fields)
  const data = utf8.encode(JSON.stringify(fields))
  const raw = random(32), iv = random(12)
  try {
    if (data.length > 65536-28) throw Error('Invalid fields')
    const key = await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt'])
    const content = await crypto.subtle.encrypt(params(origin,iv),key,data)
    const packed = new Uint8Array(12+content.byteLength)
    packed.set(iv)
    packed.set(new Uint8Array(content),12)
    return { ciphertext:encode(packed), secret:encode(raw) }
  } finally {
    raw.fill(0)
    data.fill(0)
  }
}
export async function openShare(origin, secret, ciphertext) {
  const packed = decode(ciphertext)
  if (packed.length < 29 || packed.length > 65536) throw Error('Invalid share')
  const raw = decode(secret)
  let plain
  try {
    if (raw.length !== 32) throw Error('Invalid share')
    const key = await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['decrypt'])
    plain = new Uint8Array(await crypto.subtle.decrypt(params(origin,packed.slice(0,12)),key,packed.slice(12)))
    const fields = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plain))
    checkFields(fields)
    return fields
  } finally {
    plain?.fill(0)
    raw.fill(0)
  }
}
export function parseShare(hash) {
  const match = /^#v1\.([a-f0-9]{64})\.([A-Za-z0-9_-]{43})$/.exec(hash)
  if (!match) return null
  try { decode(match[2]).fill(0) } catch { return null }
  return { id:match[1],secret:match[2] }
}

// The recipient shares only the public receiving code. Wrap both the field
// key and a separate random claim token for the chosen browser. The field
// key never appears in a request, including when proving possession.
const receiverAlgorithm={name:'RSA-OAEP',hash:'SHA-256'}
const label=(origin,id)=>{
  params(origin,new Uint8Array(12))
  if (typeof id!=='string' || !/^[a-f0-9]{64}$/.test(id)) throw Error('Invalid share')
  return {name:'RSA-OAEP',label:utf8.encode('KeyTomo recipient v2\n'+origin+'\n'+id)}
}
export async function newReceiver() {
  return crypto.subtle.generateKey({...receiverAlgorithm,modulusLength:3072,
    publicExponent:new Uint8Array([1,0,1])},false,['encrypt','decrypt'])
}
export async function receivingCode(origin,publicKey) {
  params(origin,new Uint8Array(12))
  const spki=new Uint8Array(await crypto.subtle.exportKey('spki',publicKey))
  return 'ktrecv1.'+encode(utf8.encode(origin))+'.'+encode(spki)
}
export async function checkReceiver(origin,code) {
  if (typeof code!=='string' || code.length>1100) throw Error('Invalid receiver')
  const prefix='ktrecv1.'+encode(utf8.encode(origin))+'.'
  if (!code.startsWith(prefix)) throw Error('Invalid receiver')
  const spki=decode(code.slice(prefix.length))
  const key=await crypto.subtle.importKey('spki',spki,receiverAlgorithm,true,['encrypt'])
  if (key.algorithm.modulusLength!==3072 || encode(key.algorithm.publicExponent)!=='AQAB' ||
      await receivingCode(origin,key)!==code) throw Error('Invalid receiver')
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',utf8.encode(code)))
  const fingerprint=Array.from(hash.slice(0,12),n=>n.toString(16).padStart(2,'0')).join('').match(/.{4}/g).join(' ')
  return {key,fingerprint}
}
export async function prepareShare(origin,fields,receiver) {
  const {ciphertext,secret}=await sealShare(origin,fields)
  if (receiver==null) return {body:{ciphertext},fragment:async row=>{
    if (!/^[a-f0-9]{64}$/.test(row?.id) || row.recipientBound) throw Error('Invalid share')
    return '#v1.'+row.id+'.'+secret
  }}
  if (ciphertext.length>87382-47) throw Error('Invalid fields')
  const {key}=await checkReceiver(origin,receiver)
  const raw=random(32)
  const token=encode(raw)
  raw.fill(0)
  const proofHash=encode(new Uint8Array(await crypto.subtle.digest('SHA-256',utf8.encode(token))))
  return {body:{ciphertext,proofHash},fragment:async row=>{
    if (row?.recipientBound!==true) throw Error('Invalid share')
    const clear=utf8.encode(secret+'.'+token)
    try {
      const encrypted=await crypto.subtle.encrypt(label(origin,row.id),key,clear)
      return '#v2.'+row.id+'.'+encode(new Uint8Array(encrypted))
    } finally { clear.fill(0) }
  }}
}
export function parseBoundShare(hash) {
  const part=/^#v2\.([a-f0-9]{64})\.([A-Za-z0-9_-]{512})$/.exec(hash)
  return part?{id:part[1],wrapped:part[2]}:null
}
export async function unlockBoundShare(origin,token,privateKey) {
  if (!privateKey || privateKey.type!=='private' || privateKey.extractable) throw Error('No receiving key')
  const bytes=new Uint8Array(await crypto.subtle.decrypt(label(origin,token.id),privateKey,decode(token.wrapped)))
  try {
    const pair=/^([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
    if (!pair) throw Error('Invalid share')
    return {secret:pair[1],proof:pair[2]}
  } finally { bytes.fill(0) }
}

// Email shares use a separate, independent capability to request verification.
// Only the recipient page receives the decryption key in the fragment.
export async function prepareMailShare(origin,fields,recipientEmail) {
  if (typeof recipientEmail!=='string' || !recipientEmail || recipientEmail!==recipientEmail.trim())
    throw Error('Invalid recipient')
  const {ciphertext,secret}=await sealShare(origin,fields)
  const raw=random(32)
  const request=encode(raw)
  raw.fill(0)
  const requestHash=encode(new Uint8Array(await crypto.subtle.digest('SHA-256',utf8.encode(request))))
  return {body:{ciphertext,requestHash,recipientEmail},fragment:async row=>{
    if (row?.emailBound!==true || row.recipientBound || typeof row.id!=='string' ||
        !/^[a-f0-9]{64}$/.test(row.id)) throw Error('Invalid share')
    return '#v3.'+row.id+'.'+secret+'.'+request
  }}
}

export function parseMailShare(hash) {
  const match=/^#v3\.([a-f0-9]{64})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(hash)
  if (!match) return null
  try {
    decode(match[2]).fill(0)
    decode(match[3]).fill(0)
  } catch { return null }
  return {id:match[1],secret:match[2],request:match[3]}
}
