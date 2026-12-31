// Offline drafts contain no access token. Only an explicit online approval
// can create an item or submit an edit. Reconnecting alone never writes.
import { decryptSnapshot, encryptSnapshot } from './offline.js'

export const draftId = cacheId => 'kt:drafts:v1:' + cacheId
const keys = ['name','notes','fields','login','passwordHistory','card','identity','sshKey']
const conflict = () => Error('草稿或服务器条目已变化，请重新核对')
const unavailable = () => Error('无法使用本机草稿，请检查存储空间或使用主密码重新解锁')
const supported = item => item && item.id && item.revisionDate && item.key &&
  [1,2,3,4,5].includes(item.type) && !item.deletedDate && !item.organizationId &&
  !item.collectionIds?.length && !item.login?.fido2Credentials?.length &&
  !item.reprompt && item.edit !== false && item.viewPassword !== false

export function canDraft(item) { return !!supported(item) }
function part(k) {
  if (k === 'login') return ['login','passwordHistory']
  return [k]
}
function normalize(value) {
  if (value == null || value === '') return null
  if (Array.isArray(value)) return value.length ? value.map(normalize) : null
  if (typeof value !== 'object') return value
  return Object.fromEntries(Object.keys(value).sort().map(key=>[key,normalize(value[key])])
    .filter(([,v])=>v!=null))
}
function same(a,b,k) {
  return part(k).every(key=>JSON.stringify(normalize(a[key])) === JSON.stringify(normalize(b[key])))
}
function makeDraft(base,item) {
  if (!supported(base) || !supported(item) || base.id !== item.id || base.type !== item.type ||
      base.key !== item.key || base.revisionDate !== item.revisionDate) throw conflict()
  const fields = keys.filter(k=>k!=='passwordHistory' && !same(base,item,k))
  if (!fields.length) throw Error('没有需要保存的草稿更改')
  const values = row => Object.fromEntries(fields.flatMap(k=>part(k)).map(k=>[k,row[k] ?? null]))
  return {id:base.id, type:base.type, key:base.key, name:item.name, version:crypto.randomUUID(),
    at:Date.now(), fields, before:values(base), after:values(item)}
}
function reconcile(draft,current) {
  if (!supported(current) || current.id !== draft.id || current.type !== draft.type ||
      current.key !== draft.key) return {status:'missing'}
  // Login, allowed sites, OTP and password history move together. A concurrent
  // credential change must not be combined with a different account or site.
  const changed = draft.fields.filter(k=>!same(current,draft.after,k))
  const blocked = changed.filter(k=>!same(current,draft.before,k))
  if (blocked.length) return {status:'conflict',blocked}
  return {status:changed.length ? 'ready' : 'applied'}
}
// Every writer uses the same origin-scoped mutex, including account changes
// and snapshot updates. Non-browser test/storage adapters run in one process.
const pending = new Map()
export async function withCacheLock(cache, operation) {
  const name = 'kt:offline:' + cache
  if (typeof window !== 'undefined' && globalThis.navigator?.locks?.request)
    return navigator.locks.request(name, async () => operation())
  const current = (pending.get(name) || Promise.resolve()).then(operation)
  const tail = current.catch(()=>{})
  pending.set(name, tail)
  try { return await current }
  finally { if (pending.get(name)===tail) pending.delete(name) }
}
export function localDrafts(vault, session, readOnline, createOnline) {
  const serialize = async operation => withCacheLock(session().cache,operation)
  const unique = (items,id) => {
    const rows = items.filter(i=>i.id===id)
    return rows.length===1 ? rows[0] : null
  }
  async function read() {
    const {storage,key,cache} = session()
    const id = draftId(cache)
    const body = storage.getItem(id)
    if (body != null && !key) throw unavailable()
    let rows
    try { rows = body != null ? (await decryptSnapshot(key,id,body)).items : [] }
    catch { throw unavailable() }
    function check() {
      session()
      if (storage.getItem(id)!==body) throw conflict()
    }
    check()
    async function write(items) {
      if (!key || items.length>50) throw unavailable()
      const data = items.length ? await encryptSnapshot(key,id,items,new Date().toISOString()) : null
      const commit = () => {
        check()
        if (items.length && !storage.getItem(cache)) throw conflict()
        try {
          if (data) storage.setItem(id,data)
          else storage.removeItem(id)
        } catch { throw unavailable() }
      }
      commit()
    }
    return {rows,write,check}
  }
  async function discard(id,version) {
    const {rows,write} = await read()
    if (unique(rows,id)?.version!==version || !version) throw conflict()
    await write(rows.filter(r=>r.id!==id))
  }
  return {
    // A failed read must never cause an implicit wipe. The confirmation is
    // bound to one exact unreadable ciphertext and its unlocked session.
    async recovery() {
      const {storage,key,cache} = session()
      if (!key || vault.offline) return null
      const id = draftId(cache), body = storage.getItem(id)
      if (body == null) return null
      try {
        await decryptSnapshot(key,id,body)
        return null
      } catch {
        session()
        return () => serialize(() => {
          session()
          if (body !== storage.getItem(id)) throw conflict()
          storage.removeItem(id)
        })
      }
    },
    async list(items) {
      const {rows} = await read()
      return rows.map(d=>({id:d.id,version:d.version,at:d.at,name:d.name,fields:d.fields,
        ...(d.request ? {status:d.sent ? 'pending' : 'new'} : reconcile(d,unique(items,d.id)))}))
    },
    async stage(item,version) {
      const next=structuredClone(item)
      return serialize(()=>stage(next,version))
    },
    async inspect(id,version) {
      const {rows}=await read()
      const draft=unique(rows,id)
      if (!draft || draft.version!==version) throw conflict()
      return draft.after
    },
    checkCreation:(id,version)=>serialize(async()=>{
      if (vault.offline) throw conflict()
      const {rows,check}=await read()
      const row=unique(rows,id)
      if (!row?.sent || row.version!==version) throw conflict()
      return checkReceipt(row,check)
    }),
    discard:(id,version)=>serialize(()=>discard(id,version)),
    async apply(id,version,revision,choices={}) {
      const decisions = {...choices}
      return serialize(()=>apply(id,version,revision,decisions))
    },
  }
  async function stage(item,version) {
    if (!vault.offline) throw conflict()
    const {rows,write}=await read()
    const old=unique(rows,item.id)
    if (old?.version!==version) throw conflict()
    // Another tab may have replaced the snapshot with a new master key.
    // Never write a draft that the current snapshot can no longer open.
    const {cache,key,storage}=session()
    const snapshot=storage.getItem(cache)
    if (!snapshot) throw conflict()
    const {items,binding}=await decryptSnapshot(key,cache,snapshot)
    if (item.id==null || old?.request) {
      if (!binding || snapshot!==session().snapshot || old?.sent || (old && old.type!==item.type) ||
          ![1,2,3,4,5].includes(item.type) || typeof item.name!=='string' || !item.name.trim() ||
          item.key || item.revisionDate || item.attachments?.length || item.organizationId || item.collectionIds?.length ||
          item.reprompt || item.deletedDate || item.folderId!=null || item.login?.fido2Credentials?.length ||
          item.edit===false || item.viewPassword===false) throw conflict()
      const request=old?.request || crypto.randomUUID()
      const after={type:item.type}
      for (const k of [...keys,'secureNote']) if (item[k]!=null) after[k]=item[k]
      const fields=keys.filter(k=>k!=='passwordHistory' && after[k]!=null)
      const draft={id:'new:'+request,request,version:crypto.randomUUID(),binding:old?.binding ?? binding,name:item.name,
        type:item.type,at:Date.now(),fields,after}
      await write([...rows.filter(r=>r.id!==draft.id),draft])
      return
    }
    const base=unique(items,item.id)
    const draft=makeDraft(base,item)
    if (old && reconcile(old,base).status!=='ready') throw conflict()
    await write([...rows.filter(r=>r.id!==item.id),draft])
  }
  async function checkReceipt(row,check) {
    if (!row.request || row.id!=='new:'+row.request || !/^[0-9a-f-]{36}$/.test(row.request)) throw conflict()
    const receipt=await createOnline(row,true)
    check()
    if (receipt?.status==='inactive' || receipt?.status==='absent') return receipt.status
    if (receipt?.status!=='active' || typeof receipt.id!=='string' || !/^[a-f0-9-]{36}$/.test(receipt.id)) throw conflict()
    const saved=unique(await readOnline(receipt.id),receipt.id)
    check()
    if (!supported(saved)) throw conflict()
    return saved.type===row.type && !saved.favorite && !saved.folderId && !saved.attachments?.length &&
      [...keys,'secureNote'].every(k=>same(saved,row.after,k)) ? 'matched' : 'different'
  }
  async function apply(id,version,revision,decisions) {
    if (vault.offline) throw conflict()
    const {rows,check} = await read()
    const draft=unique(rows,id)
    if (!draft || draft.version!==version) throw conflict()
    if (draft.request) {
      if (revision!=null || Object.keys(decisions).length ||
          id!=='new:'+draft.request || !/^[0-9a-f-]{36}$/.test(draft.request)) throw conflict()
      // Freeze edits before sending. On a lost response use the same receipt.
      if (!draft.sent) {
        const state=await read()
        check()
        await state.write(rows.map(r=>r===draft?{...r,sent:true}:r))
      }
      const pending=await read()
      const row=unique(pending.rows,id)
      if (row?.version!==version || !row.sent) throw conflict()
      if (draft.sent) {
        const status=await checkReceipt(row,pending.check)
        if (status==='matched') return discard(id,version)
        if (status==='inactive') throw Error('条目已移出活动列表，未重新创建。')
        if (status==='different') throw Error('线上条目已有改动，保留本机草稿。')
        // Only an explicit absence, never a timeout or 404, permits retry.
      }
      const receipt=await createOnline(row)
      pending.check()
      if (!receipt?.id) throw conflict()
      const saved=unique(await readOnline(),receipt.id)
      pending.check()
      if (!supported(saved) || saved.type!==row.type || row.fields.some(k=>!same(saved,row.after,k)))
        throw conflict()
      return discard(id,version)
    }
    const current=unique(await readOnline(),id)
    check()
    const {status,blocked=[]}=reconcile(draft,current)
    if (status==='missing' || current?.revisionDate!==revision ||
        Object.keys(decisions).length!==blocked.length ||
        blocked.some(k=>!['local','remote'].includes(decisions[k]))) throw conflict()
    const local = draft.fields.filter(k=>decisions[k]!=='remote')
    if (local.some(k=>!same(current,draft.after,k))) {
      const merged = {...current}
      for (const k of local.flatMap(part)) merged[k] = draft.after[k]
      await vault.save(merged)
      check()
      const saved=unique(await readOnline(),id)
      check()
      if (!supported(saved) || saved.key!==draft.key || saved.type!==current.type ||
          draft.fields.some(k=>!same(saved,merged,k))) throw conflict()
    }
    await discard(id,version)
  }
}
