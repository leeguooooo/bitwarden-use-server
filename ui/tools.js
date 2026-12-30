import {random} from './crypto.js'
export function password(){
  const alphabet='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_'
  return [...random(24)].map(v=>alphabet[v&63]).join('')
}
export function matches(item,url){
  if(!url || item?.type!==1 || item.reprompt || !Array.isArray(item.login?.uris))return false
  let page
  try{page=new URL(url)}catch{return false}
  if(page.protocol!=='https:'||page.username||page.password)return false
  return item.login.uris.some(rule=>{
    if(typeof rule?.uri!=='string')return false
    let saved
    try{saved=new URL(rule.uri)}catch{return false}
    if(saved.protocol!=='https:'||saved.username||saved.password||saved.origin!==page.origin)return false
    switch(rule.match){
      case null: case undefined: case 0: case 1: return true
      case 2: return page.href.startsWith(saved.href)
      case 3: return page.href===saved.href
      default: return false // Regex, Never and future policies require manual selection.
    }
  })
}
export function search(items,query,website){
  const words=query.toLowerCase().split(/\s+/)
  return items.filter(i=>{
    const haystack=[i.name,i.login?.username,...(i.login?.uris||[]).map(v=>v.uri)].join(' ').toLowerCase()
    return words.every(w=>haystack.includes(w))
  }).sort((a,b)=>Number(matches(b,website))-Number(matches(a,website))||Number(!!b.favorite)-Number(!!a.favorite)||a.name.localeCompare(b.name))
}
const fingerprint=i=>JSON.stringify([i.name,i.type,i.login?.username,i.login?.uris?.[0]?.uri])
export function preview(json,current){
  if(json.encrypted||!Array.isArray(json.items))throw Error('需要 Bitwarden 未加密 JSON')
  const seen=new Set(current.map(fingerprint))
  const plan={items:[],duplicates:0,unsupported:0}
  for(const i of json.items){
    if(!i?.name||![1,2,3,4,5].includes(i.type)||i.organizationId||i.folderId||i.deletedDate||i.reprompt||i.attachments?.length||i.login?.fido2Credentials?.length){
      plan.unsupported++;continue
    }
    if(seen.has(fingerprint(i))){plan.duplicates++;continue}
    seen.add(fingerprint(i))
    const entry={}
    for(const field of ['name','type','favorite','notes','login','card','identity','sshKey','secureNote','fields','passwordHistory']){
      if(i[field]!=null)entry[field]=structuredClone(i[field])
    }
    plan.items.push(entry)
  }
  return plan
}
export async function migrate(vault,plan){
  let saved=0
  for(const item of plan.items){
    try{await vault.save(item);saved++}
    catch{throw Error('已导入 '+saved+' 条，后续未写入。请刷新后重新预览。')}
  }
  return saved
}
