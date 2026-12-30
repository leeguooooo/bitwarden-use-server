// Shared canonical transcripts. Arrays fix order and unambiguously delimit
// values. V1 accepts only P-256 signatures, SHA-256 and AES-256-GCM.
export const format = 'keytomo-recovery-v1'
export const curve = {name:'ECDSA',namedCurve:'P-256'}
export const algorithm = {name:'ECDSA',hash:'SHA-256'}
export const uuid = x => typeof x==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x)
export function decode64(text, size) {
  if (typeof text!=='string' || text.length!==Math.ceil(size/3)*4) throw Error()
  const raw=atob(text)
  if (raw.length!==size || btoa(raw)!==text) throw Error()
  return Uint8Array.from(raw,c=>c.charCodeAt(0))
}
export function transcript(purpose,{origin,ownerId,generation,email,publicKey},...fields) {
  return new TextEncoder().encode(JSON.stringify([format,purpose,origin,ownerId,generation,email,publicKey,...fields]))
}
