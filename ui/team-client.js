// The owner wraps member keys with the unlocked personal key. A member only
// receives a random credential and a separate key for that member's envelopes.
import { random, seal, open, b64 } from './crypto.js'
const utf8 = new TextEncoder()
const decode = bytes => new TextDecoder('utf-8',{ fatal:true }).decode(bytes)
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const scope = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const url64 = bytes => b64(bytes).replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '')
function check(condition) {
  if (!condition) throw Error('登录或参数错误')
}
function bytes64(text) {
  check(typeof text === 'string' && /^[A-Za-z0-9_-]{1,87382}$/.test(text))
  const data = Uint8Array.from(atob(text.replaceAll('-','+').replaceAll('_','/')), c=>c.charCodeAt(0))
  check(url64(data) === text)
  return data
}
function validOrigin(origin) {
  const parsed = new URL(origin)
  check(parsed.origin === origin && (parsed.protocol === 'https:' ||
    (parsed.protocol === 'http:' && ['localhost','127.0.0.1'].includes(parsed.hostname))))
}
function validResource(r) {
  return r && uuid.test(r.id) && uuid.test(r.version) && scope.test(r.vaultId) && scope.test(r.environment)
}
function verifyFields(fields) {
  check(Array.isArray(fields) && fields.length > 0 && fields.length <= 512)
  for (const pair of fields) {
    check(Array.isArray(pair) && pair.length === 2 && pair.every(x=>typeof x==='string' && x.length))
  }
  check(utf8.encode(JSON.stringify(fields)).byteLength <= 60000)
}
function context(orgId, memberId, r) {
  check(uuid.test(orgId) && uuid.test(memberId) && validResource(r))
  return utf8.encode(JSON.stringify(['keytomo/team/v1',orgId,memberId,r.id,r.vaultId,r.environment,r.version]))
}
async function memberKey(secret,usage) {
  const raw = bytes64(secret)
  try {
    check(raw.byteLength===32)
    return await crypto.subtle.importKey('raw',raw,'AES-GCM',false,[usage])
  } finally { raw.fill(0) }
}
async function encryptFor(secret, aad, payload) {
  const iv = random(12)
  const key = await memberKey(secret,'encrypt')
  const box = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},key,payload)
  const packed = new Uint8Array(iv.length+box.byteLength)
  packed.set(iv)
  packed.set(new Uint8Array(box),iv.length)
  return url64(packed)
}
export function parseMemberLink(hash) {
  if (typeof hash !== 'string' || hash.length>200) return null
  const [version,orgId,memberId,token,secret,...rest] = hash.split('.')
  if (rest.length || version!=='#v1' || !uuid.test(orgId) || !uuid.test(memberId) ||
    !/^[a-f0-9]{64}$/.test(token) || !/^[A-Za-z0-9_-]{43}$/.test(secret)) return null
  try { bytes64(secret).fill(0) } catch { return null }
  return Object.freeze({orgId,memberId,token,secret})
}

async function requestMember(origin,credentials,path,method,expectedVersion) {
  validOrigin(origin)
  check(/^[a-f0-9]{64}$/.test(credentials?.token))
  const res=await fetch(origin+'/v1/member'+path,{
    headers:{authorization:'Team '+credentials.token,...(expectedVersion?{'if-match':expectedVersion}:{})},method,cache:'no-store',
    credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:AbortSignal.timeout(20000),
  })
  if (!res.ok) throw Error('Team access unavailable')
  return res.json()
}
export async function memberResources(origin,credentials) {
  const {orgId,memberId,resources} = await requestMember(origin,credentials,'','GET')
  check(orgId===credentials.orgId && memberId===credentials.memberId && Array.isArray(resources))
  check(resources.every(validResource))
  return resources.map(({id,vaultId,environment,version})=>({id,vaultId,environment,version}))
}
export async function memberRead(origin,credentials,resource) {
  check(validResource(resource))
  const row = await requestMember(origin,credentials,'/resources/'+resource.id,'POST',resource.version)
  const {orgId,memberId,secret} = credentials
  check(['id','version','environment','vaultId'].every(k=>row[k]===resource[k]))
  const box=bytes64(row.ciphertext)
  check(box.length>=29 && box.length<=65536)
  const key=await memberKey(secret,'decrypt')
  const data=new Uint8Array(await crypto.subtle.decrypt({
    name:'AES-GCM',iv:box.slice(0,12),additionalData:context(orgId,memberId,resource),
  },key,box.slice(12)))
  try {
    const fields=JSON.parse(decode(data))
    verifyFields(fields)
    return fields
  } finally { data.fill(0) }
}

export function teamClient(vault,getKey) {
  const root = '/v1/team'
  async function request(suffix='',method='GET',body,version) {
    getKey()
    const result=await vault.request(root+suffix,method,body,version?{'if-match':version}:{})
    getKey()
    return result
  }
  async function pack(binding,payload) {
    const data=utf8.encode(JSON.stringify([binding,payload]))
    try { return await seal(getKey(),data) } finally { data.fill(0) }
  }
  async function unpack(binding,ciphertext) {
    const data=await open(getKey(),ciphertext)
    try {
      getKey()
      const [actual,payload]=JSON.parse(decode(data))
      check(JSON.stringify(actual)===JSON.stringify(binding))
      return payload
    } finally { data.fill(0) }
  }
  const memberData=(orgId,m)=>unpack(['team-member-v1',orgId,m.id,m.kind,m.sponsorId,m.expiresAt],m.wrapped)
  function resourceBinding(orgId,r) {
    check(Array.isArray(r.memberIds) && r.memberIds.every(id=>typeof id==='string' && uuid.test(id)))
    check(new Set(r.memberIds).size===r.memberIds.length)
    return ['team-resource-v1',orgId,r.id,r.version,r.vaultId,r.environment,[...r.memberIds].sort()]
  }
  const isId = value => typeof value === 'string' && uuid.test(value)
  function auditRow(row, changes) {
    const { seq, memberId, resourceId, version, at } = row
    check(Number.isSafeInteger(at) && at >= 0)
    if (!changes) {
      check(isId(memberId) && isId(resourceId) && isId(version))
      return { seq, memberId, resourceId, version, at }
    }
    const { kind, granted, removed } = row
    for (const list of [granted, removed])
      check(Array.isArray(list) && list.every(isId) && new Set(list).size === list.length)
    if (resourceId === null) {
      check(isId(memberId) && version === null && ['baseline','invite','revoke'].includes(kind))
      check(!granted.length && !removed.length)
    } else {
      check(memberId === null && isId(resourceId) && isId(version))
      check(['baseline','create','update','delete'].includes(kind))
      check(!granted.some(id => removed.includes(id)))
    }
    return { seq, memberId, resourceId, version, at, kind, granted, removed }
  }
  async function auditPage(changes, {after=0,through,from,until}={}) {
    const search=new URLSearchParams()
    for (const [key,value] of Object.entries({after,through,from,until})) {
      if (value===undefined) continue
      check(Number.isSafeInteger(value) && value>=0)
      search.set(key,String(value))
    }
    const page=await request((changes ? '/changes?' : '/events?') + search)
    check(isId(page.orgId) && Array.isArray(page.data) && page.data.length<=100)
    check(Number.isSafeInteger(page.through) && page.through>=after && (through===undefined || through===page.through))
    let last=after
    const data=page.data.map(row => {
      check(Number.isSafeInteger(row.seq) && row.seq>last && row.seq<=page.through)
      last=row.seq
      return auditRow(row, changes)
    })
    check(page.next===null || (data.length===100 && page.next===last))
    return {orgId:page.orgId,through:page.through,next:page.next,data}
  }
  async function loadHistory(changes,orgId,count,through) {
    check(Number.isSafeInteger(count) && count>=0 && Number.isSafeInteger(through) && through>=count)
    const rows=[]
    let after=0
    while (after!==null && rows.length<count) {
      const page=await auditPage(changes,{after,through})
      check(page.orgId===orgId)
      rows.push(...page.data)
      after=page.next
    }
    check(rows.length===count && (count===0 || after===null))
    return rows
  }
  return {
    eventsPage: options => auditPage(false,options),
    changesPage: options => auditPage(true,options),
    async overview({history=true}={}) {
      const result=await request()
      const {orgId,resources,eventCount=result.events.length,eventThrough,changeCount,changeThrough}=result
      check(isId(orgId))
      const events = history && eventCount>result.events.length
        ? await loadHistory(false,orgId,eventCount,eventThrough) : result.events
      // A legacy server cannot supply historical assignments. Do not imply
      // that an absent log is evidence nobody had access.
      const changes = history && changeCount!==undefined
        ? await loadHistory(true,orgId,changeCount,changeThrough) : undefined
      const members=[]
      for (const m of result.members) {
        const {id,kind,sponsorId,active,expiresAt}=m
        const {label}=await memberData(orgId,m)
        members.push({id,kind,sponsorId,active,expiresAt,label})
      }
      getKey()
      return {orgId,members,resources,events,eventCount,eventThrough,changes,changeCount,changeThrough}
    },
    async invite({label,kind='employee',sponsorId=null,expiresAt=null}) {
      validOrigin(vault.origin)
      check(typeof label==='string' && label.trim().length && label.length<=100)
      const {orgId}=await request()
      check(uuid.test(orgId))
      const id=crypto.randomUUID()
      const token=Array.from(random(32),x=>x.toString(16).padStart(2,'0')).join('')
      const raw=random(32),secret=url64(raw)
      raw.fill(0)
      const tokenHash=url64(await crypto.subtle.digest('SHA-256',utf8.encode(token)))
      const wrapped=await pack(['team-member-v1',orgId,id,kind,sponsorId,expiresAt],{label:label.trim(),secret})
      await request('/members','POST',{id,kind,sponsorId,expiresAt,tokenHash,wrapped})
      return {id,link:vault.origin+'/team#v1.'+[orgId,id,token,secret].join('.')}
    },
    async revoke(id) {
      check(uuid.test(id))
      return request('/members/'+id,'DELETE')
    },
    async read(resource) {
      check(validResource(resource))
      const {orgId}=await request()
      const row=await request('/resources/'+resource.id)
      check(JSON.stringify(resourceBinding(orgId,row))===JSON.stringify(resourceBinding(orgId,resource)))
      const fields=await unpack(resourceBinding(orgId,resource),row.ownerWrapped)
      verifyFields(fields)
      return fields
    },
    async put({vaultId,environment,fields,memberIds,previous=null}) {
      check(Array.isArray(memberIds) && memberIds.length<=32 && memberIds.length===new Set(memberIds).size)
      check(!previous || (validResource(previous) && vaultId===previous.vaultId && environment===previous.environment))
      memberIds=[...memberIds]
      const r={id:previous?.id || crypto.randomUUID(),vaultId,environment,version:crypto.randomUUID()}
      check(validResource(r))
      verifyFields(fields)
      const plain=utf8.encode(JSON.stringify(fields))
      try {
        const {orgId,members}=await request()
        const ownerWrapped=await pack(resourceBinding(orgId,{...r,memberIds}),JSON.parse(decode(plain)))
        const envelopes=[]
        for (const memberId of memberIds) {
          const m=members.find(member=>member.id===memberId && member.active)
          check(m)
          const {secret}=await memberData(orgId,m)
          const ciphertext=await encryptFor(secret,context(orgId,m.id,r),plain)
          envelopes.push({memberId,ciphertext})
        }
        const input={...r,ownerWrapped,envelopes}
        check(JSON.stringify(input).length<=524288)
        await request('/resources'+(previous?'/'+r.id:''),previous?'PUT':'POST',input,previous?.version)
        return {...r,memberIds:[...memberIds]}
      } finally { plain.fill(0) }
    },
    async remove(resource) {
      check(validResource(resource))
      return request('/resources/'+resource.id,'DELETE',undefined,resource.version)
    },
  }
}
