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
  if (!res.ok || (path.startsWith('/tasks') && res.status!==200))
    throw Object.assign(Error('Team access unavailable'), { status:res.status })
  return res.json()
}
export async function memberResources(origin,credentials) {
  const {orgId,memberId,resources} = await requestMember(origin,credentials,'','GET')
  check(orgId===credentials.orgId && memberId===credentials.memberId && Array.isArray(resources))
  check(resources.every(validResource))
  return resources.map(({id,vaultId,environment,version})=>({id,vaultId,environment,version}))
}
// Task requests carry only an opaque ID and the reviewed version. A task is
// never a resource read. Keep the server response strictly metadata-only.
const taskStates = new Set(['ready','requested','claimed','succeeded','failed','stopped','canceled','expired','invalid','unknown'])
const taskFields = ['id','memberId','resourceId','version','vaultId','environment','action','state',
  'createdAt','expiresAt','requestedAt','claimedAt','finishedAt']
const taskTime = value => Number.isSafeInteger(value) && value >= 0 && value <= 253402300799999
const taskBindings = new WeakMap()
function taskRecord(row, credentials) {
  check(row && !Array.isArray(row) && Object.keys(row).length === taskFields.length &&
    taskFields.every(k=>Object.hasOwn(row,k)))
  check(['id','memberId','resourceId','version'].every(k=>typeof row[k]==='string' && uuid.test(row[k])))
  check(row.memberId===credentials.memberId && taskStates.has(row.state))
  check(['vaultId','environment'].every(k=>typeof row[k]==='string' && scope.test(row[k])))
  check(typeof row.action==='string' && /^[a-z][a-z0-9-]{0,47}$/.test(row.action))
  check(['vaultId','environment','action'].every(k=>!row[k].includes(credentials.token) &&
    !row[k].includes(credentials.secret)))
  check(taskTime(row.createdAt) && taskTime(row.expiresAt) && row.expiresAt>row.createdAt)
  let previous=row.createdAt
  for (const value of [row.requestedAt,row.claimedAt,row.finishedAt]) {
    if (value===null) continue
    check(taskTime(value) && value>=previous)
    previous=value
  }
  if (row.state==='ready') check(row.requestedAt===null && row.claimedAt===null && row.finishedAt===null)
  if (row.state==='requested') check(row.requestedAt!==null && row.claimedAt===null && row.finishedAt===null)
  return Object.freeze(row)
}
export async function memberTasks(origin,credentials) {
  check(typeof credentials?.orgId==='string' && uuid.test(credentials.orgId) &&
    typeof credentials.memberId==='string' && uuid.test(credentials.memberId))
  const result=await requestMember(origin,credentials,'/tasks','GET')
  check(result && Object.keys(result).length===3 && result.orgId===credentials.orgId &&
    result.memberId===credentials.memberId && Array.isArray(result.tasks) && result.tasks.length<=200)
  const seen=new Set()
  return result.tasks.map(row=>{
    const task=taskRecord(row,credentials)
    check(!seen.has(task.id))
    seen.add(task.id)
    taskBindings.set(task,{origin,credentials})
    return task
  })
}
export async function requestMemberTask(origin,credentials,task) {
  const binding=taskBindings.get(task)
  check(binding && binding.origin===origin && binding.credentials===credentials &&
    task.state==='ready' && task.expiresAt>Date.now())
  // Consume this exact review even if the connection is lost after commit.
  taskBindings.delete(task)
  const result=await requestMember(origin,credentials,'/tasks/'+task.id+'/request','POST',task.version)
  check(result?.ok===true && Object.keys(result).length===1)
  return {ok:true}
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
  // Authenticate both grant sources. Otherwise an inherited reader could
  // silently become a direct reader the next time a resource is saved.
  function ids(values) {
    check(Array.isArray(values) && values.length<=32 && values.every(isId))
    check(new Set(values).size===values.length)
    return [...values].sort()
  }
  function groupBinding(orgId,g) {
    check(isId(g.id) && isId(g.version))
    return ['team-group-v1',orgId,g.id,g.version,ids(g.memberIds),ids(g.resourceIds)]
  }
  function related(groups,id) {
    return groups.filter(g=>g.resourceIds.includes(id))
  }
  function binding(orgId,resource,groups) {
    const attached=related(groups,resource.id)
    const original=resourceBinding(orgId,resource)
    if (!attached.length) {
      check(resource.directIds===undefined)
      return original
    }
    return ['grouped-v1',original,ids(resource.directIds),attached.map(g=>g.id).sort()]
  }
  function labelValue(value) {
    check(typeof value==='string' && value.length<=100 && value.trim() && !/[\p{Cc}\p{Cf}]/u.test(value))
    return value.trim()
  }
  async function groupList(result) {
    const groups=[]
    const seen=new Set()
    for (const row of result.groups || []) {
      check(!seen.has(row.id))
      seen.add(row.id)
      const {label}=await unpack(groupBinding(result.orgId,row),row.wrapped)
      groups.push({id:row.id,version:row.version,label:labelValue(label),
        memberIds:ids(row.memberIds),resourceIds:ids(row.resourceIds)})
    }
    return groups
  }
  function activeIds(members) {
    const now=Date.now()
    const current=m=>m.active && (m.expiresAt===null || m.expiresAt>now)
    const staff=new Set(members.filter(m=>m.kind==='employee' && current(m)).map(m=>m.id))
    return new Set(members.filter(m=>current(m) && (m.kind==='employee' ||
      (m.kind==='guest' && staff.has(m.sponsorId)))).map(m=>m.id))
  }
  async function contents(orgId,resource,groups) {
    check(validResource(resource))
    const row=await request('/resources/'+resource.id)
    const signed=binding(orgId,resource,groups)
    check(JSON.stringify(binding(orgId,row,groups))===JSON.stringify(signed))
    const fields=await unpack(signed,row.ownerWrapped)
    verifyFields(fields)
    return fields
  }
  async function encryptResource(state,r,fields,directIds,groups) {
    const {orgId,members}=state
    const active=activeIds(members)
    const attached=related(groups,r.id)
    check(directIds.every(id=>active.has(id)))
    const inherited=attached.flatMap(g=>g.memberIds).filter(id=>active.has(id))
    const memberIds=ids([...new Set([...directIds,...inherited])])
    const row={...r,memberIds,...(attached.length ? {directIds} : {})}
    verifyFields(fields)
    const plain=utf8.encode(JSON.stringify(fields))
    try {
      const ownerWrapped=await pack(binding(orgId,row,groups),JSON.parse(decode(plain)))
      const envelopes=[]
      for (const memberId of memberIds) {
        const m=members.find(member=>member.id===memberId)
        const {secret}=await memberData(orgId,m)
        const ciphertext=await encryptFor(secret,context(orgId,m.id,r),plain)
        envelopes.push({memberId,ciphertext})
      }
      const input={...r,ownerWrapped,envelopes}
      check(JSON.stringify(input).length<=524288)
      return {input,row}
    } finally { plain.fill(0) }
  }
  // Keep the authenticated state private. Never trust a mutated copy passed
  // back from the UI as the list of previous recipients.
  let snapshot
  let issuedGroups=new WeakMap()
  async function changeGroup(previous, draft) {
    const state=snapshot
    check(state && Array.isArray(state.groups))
    const before=previous ? issuedGroups.get(previous) : null
    check(!previous || before)
    const active=activeIds(state.members)
    const after=draft ? {
      id:before?.id || crypto.randomUUID(),version:crypto.randomUUID(),label:labelValue(draft.label),
      memberIds:ids(draft.memberIds).filter(id=>active.has(id)),resourceIds:ids(draft.resourceIds),
    } : null
    check(before || after)
    if (after) check(draft.memberIds.every(id=>active.has(id) || before?.memberIds.includes(id)))
    const groups=state.groups.filter(g=>g.id!==before?.id)
    if (after) groups.push(after)
    const impacted=new Set([...(before?.resourceIds||[]),...(after?.resourceIds||[])])
    const updates=[]
    let total=0
    for (const id of impacted) {
      const original=state.resources.find(r=>r.id===id)
      check(original)
      const fields=await contents(state.orgId,original,state.groups)
      const directIds=ids(original.directIds ?? original.memberIds).filter(id=>active.has(id))
      const r={id,version:crypto.randomUUID(),vaultId:original.vaultId,environment:original.environment}
      const {input}=await encryptResource(state,r,fields,directIds,groups)
      const update={previousVersion:original.version,directIds,resource:input}
      total+=JSON.stringify(update).length
      check(total<=8388608)
      updates.push(update)
    }
    const input={updates}
    if (after) {
      const {id,version,memberIds,resourceIds,label}=after
      Object.assign(input,{id,version,memberIds,resourceIds,
        wrapped:await pack(groupBinding(state.orgId,after),{label})})
    }
    check(snapshot===state && JSON.stringify(input).length<=8388608)
    const path='/groups'+(before?'/'+before.id:'')
    snapshot=null
    await request(path, after ? (before?'PUT':'POST') : 'DELETE',input,before?.version)
    return after || {ok:true}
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
    async machineReview(memberId,people) {
      const ids=new Set(people.map(p=>p.id))
      check(snapshot && isId(memberId) && ids.has(memberId))
      const rows=[]
      let after='',remaining
      do {
        const out=await request('/machines/review/'+memberId+(after?'/'+after:''))
        check(out.orgId===snapshot.orgId && out.memberId===memberId &&
          Number.isSafeInteger(out.remaining) && out.remaining>=0 &&
          (remaining===undefined || remaining===out.remaining) &&
          Array.isArray(out.data) && out.data.length===Math.min(100,out.remaining))
        for (const row of out.data) {
          check(Object.keys(row).length===10 && ids.has(row.memberId) && isId(row.id) && row.id>after &&
            isId(row.resourceId) && isId(row.version) &&
            [row.vaultId,row.environment].every(s=>typeof s==='string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(s)) &&
            ['active','revoked','invalid','expired','exhausted','running','unknown'].includes(row.state) &&
            [row.used,row.released,row.uncertain].every(n=>Number.isSafeInteger(n) && n>=0 && n<=100) &&
            row.used>=row.released && row.used>=row.uncertain)
          rows.push(row)
          after=row.id
        }
        remaining=out.remaining-out.data.length
      } while (remaining)
      return rows
    },
    async taskReview(memberId,people) {
      check(isId(memberId) && snapshot && Array.isArray(people))
      const ids=new Set(people.map(m=>m.id))
      check(ids.has(memberId) && ids.size===people.length)
      const out=await request('/tasks/review/'+memberId)
      check(out.orgId===snapshot.orgId && out.memberId===memberId && Array.isArray(out.rows) && out.rows.length===ids.size)
      const taskIds=new Set()
      const rows=out.rows.map(row=>{
        check(ids.delete(row.memberId) && Object.keys(row).length===7)
        const {granted,requested,dispatched,uncertain,lastDispatchAt,active}=row
        check([granted,requested,dispatched,uncertain].every(n=>Number.isSafeInteger(n) && n>=0))
        check(granted>=requested && requested>=dispatched && requested>=uncertain)
        check(dispatched ? taskTime(lastDispatchAt) : lastDispatchAt===null)
        check(Array.isArray(active) && active.length<=granted)
        for(const task of active) {
          check(Object.keys(task).length===6 && isId(task.id) && !taskIds.has(task.id) &&
            isId(task.resourceId) && typeof task.action==='string' && /^[a-z][a-z0-9-]{0,47}$/.test(task.action) &&
            ['ready','requested','claimed'].includes(task.state) && taskTime(task.expiresAt) &&
            (task.dispatchAt===null || (task.state==='claimed' && taskTime(task.dispatchAt))))
          taskIds.add(task.id)
        }
        check(taskIds.size<=100)
        return {...row,unresolved:[]}
      })
      const byId=new Map(rows.map(row=>[row.memberId,row]))
      let remaining=rows.reduce((n,row)=>n+row.uncertain,0),cursor=''
      while (remaining>0) {
        const page=await request('/tasks/review/'+memberId+'/unknown'+(cursor?'/'+cursor:''))
        check(page.orgId===out.orgId && page.memberId===memberId && Object.keys(page).length===4 &&
          Array.isArray(page.data) && page.data.length>0 && page.data.length<=Math.min(remaining,100))
        for (const task of page.data) {
          const person=byId.get(task.memberId)
          check(person && person.unresolved.length<person.uncertain && Object.keys(task).length===9 &&
            isId(task.id) && task.id>cursor && !taskIds.has(task.id) && validResource({...task,id:task.resourceId}) &&
            isId(task.resourceId) && isId(task.version) && typeof task.vaultId==='string' &&
            typeof task.environment==='string' && typeof task.action==='string' &&
            /^[a-z][a-z0-9-]{0,47}$/.test(task.action) && taskTime(task.claimedAt) &&
            (task.dispatchAt===null || (taskTime(task.dispatchAt) && task.dispatchAt>=task.claimedAt)))
          cursor=task.id
          person.unresolved.push(task)
          remaining--
        }
        check(remaining ? page.next===cursor : page.next===null)
      }
      return rows
    },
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
      const groups=await groupList(result)
      getKey()
      snapshot={orgId,members:result.members,resources:structuredClone(resources),groups:structuredClone(groups)}
      issuedGroups=new WeakMap(groups.map((g,i)=>[g,snapshot.groups[i]]))
      return {orgId,members,resources,groups,events,eventCount,eventThrough,changes,changeCount,changeThrough}
    },
    async invite({label,kind='employee',sponsorId=null,expiresAt=null}) {
      validOrigin(vault.origin)
      label=labelValue(label)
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
    putGroup(options) { return changeGroup(options.previous || null, options) },
    removeGroup(previous) { return changeGroup(previous,null) },
    async read(resource) {
      const state=await request()
      return contents(state.orgId,resource,await groupList(state))
    },
    async put({vaultId,environment,fields,memberIds,previous=null}) {
      const directIds=ids(memberIds)
      check(!previous || (validResource(previous) && vaultId===previous.vaultId && environment===previous.environment))
      const r={id:previous?.id || crypto.randomUUID(),vaultId,environment,version:crypto.randomUUID()}
      check(validResource(r))
      const state=await request()
      const groups=await groupList(state)
      if (previous && (previous.directIds || related(groups,r.id).length)) {
        await contents(state.orgId,previous,groups)
      }
      const {input,row}=await encryptResource(state,r,fields,directIds,groups)
      if (row.directIds) input.directIds=directIds
      check(JSON.stringify(input).length<=524288)
      await request('/resources'+(previous?'/'+r.id:''),previous?'PUT':'POST',input,previous?.version)
      return row
    },
    async remove(resource) {
      check(validResource(resource))
      return request('/resources/'+resource.id,'DELETE',undefined,resource.version)
    },
    // Who the server may already have released any version of this resource to.
    // Works for deleted resources too. Never infers that a value was decrypted.
    async exposure(id) {
      check(isId(id))
      const out=await request('/resources/'+id+'/exposure')
      check(out.id===id && isId(out.orgId) && typeof out.complete==='boolean' && Array.isArray(out.rows))
      const seen=new Set()
      const rows=out.rows.map(row=>{
        const {memberId,grants,deliveries,lastDeliveryAt,machineStarts,lastMachineAt,taskStarts,lastTaskAt,unfinished}=row
        check(isId(memberId) && !seen.has(memberId))
        seen.add(memberId)
        check([grants,deliveries,machineStarts,taskStarts,unfinished].every(n=>Number.isSafeInteger(n) && n>=0))
        check(unfinished<=machineStarts+taskStarts)
        for (const [count,at] of [[deliveries,lastDeliveryAt],[machineStarts,lastMachineAt],[taskStarts,lastTaskAt]])
          check(count ? taskTime(at) : at===null)
        return {memberId,grants,deliveries,lastDeliveryAt,machineStarts,lastMachineAt,taskStarts,lastTaskAt,unfinished}
      })
      return {orgId:out.orgId,id,complete:out.complete,rows}
    },
    // Remove every reader, group link, scheduled grant and pending task in one
    // write. Other resources in the same groups keep their readers.
    async stop(resource) {
      check(validResource(resource))
      const state=await request()
      const groups=await groupList(state)
      const fields=await contents(state.orgId,resource,groups)
      const {id,vaultId,environment}=resource
      const patches=[], remaining=[]
      for (const g of groups) {
        if (!g.resourceIds.includes(id)) { remaining.push(g); continue }
        const next={...g,version:crypto.randomUUID(),resourceIds:g.resourceIds.filter(x=>x!==id)}
        remaining.push(next)
        patches.push({id:g.id,previousVersion:g.version,version:next.version,
          wrapped:await pack(groupBinding(state.orgId,next),{label:g.label})})
      }
      const {input,row}=await encryptResource(state,{id,version:crypto.randomUUID(),vaultId,environment},fields,[],remaining)
      const body={resource:input,groups:patches}
      check(JSON.stringify(body).length<=524288)
      snapshot=null
      await request('/resources/'+id+'/stop','POST',body,resource.version)
      return row
    },
  }
}
