// Origin-scoped, non-exportable receiving key, independent of vault sessions.
// Generate only after an explicit action, never on page load or on a claim.
import {newReceiver} from './share.js'

async function store(mode,pair) {
  const db=await new Promise((resolve,reject)=>{
    const open=indexedDB.open('keytomo-share-receiver',1)
    open.onupgradeneeded=()=>open.result.createObjectStore('keys')
    open.onsuccess=()=>resolve(open.result)
    open.onerror=open.onblocked=()=>reject(Error('Storage unavailable'))
  })
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('keys',mode==='read'?'readonly':'readwrite')
      const keys=tx.objectStore('keys')
      const request=mode==='create'?keys.add(pair,'v2'):keys.get('v2')
      if (mode==='delete') request.onsuccess=()=>{
        if (!pair?.version || pair.version!==request.result?.version) return tx.abort()
        keys.delete('v2')
      }
      tx.oncomplete=()=>resolve(request.result)
      tx.onabort=()=>reject(Error('Storage unavailable'))
    })
  } finally { db.close() }
}
export async function receiverKey(create=false) {
  let pair=await store('read')
  if (!pair && create) {
    const fresh={...await newReceiver(),version:crypto.randomUUID()}
    try { await store('create',fresh) } catch { /* Another tab may have created it. */ }
    pair=await store('read')
  }
  if (!pair?.version || !pair.privateKey || pair.privateKey.extractable || pair.privateKey.type!=='private' ||
      pair.publicKey?.type!=='public') throw Error('No receiving key')
  return pair
}
export function forgetReceiver(pair) { return store('delete',pair) }
