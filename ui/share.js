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
