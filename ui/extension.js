import {currentSite,personalFields} from './sites.js'
import { matches } from './tools.js'
import { totp } from './totp.js'

export async function fillLogin(api, tab, item, stillSelected, mode='login') {
  const changed = () => { throw Error('页面或账号已变更，请重新选择') }
  const unsafe = () => { throw Error('请检查当前页面是否只有一个安全的登录表单') }
  const { id:tabId, url } = tab || {}
  if (!Number.isInteger(tabId) || !matches(item,url) || !stillSelected()) changed()
  const {username,password,totp:seed}=item.login
  if (!['login','username','otp'].includes(mode)) changed()
  const chosen=mode==='otp'?seed:mode==='username'?username:password
  if (typeof chosen!=='string' || !chosen) changed()
  async function check() {
    const [live] = await api.tabs.query({active:true,currentWindow:true})
    if (!stillSelected() || !matches(item,url) || live?.id!==tabId || live.url!==url ||
        live.pendingUrl || tab.url!==url || tab.id!==tabId ||
        item.login.username!==username || item.login.password!==password || item.login.totp!==seed) changed()
  }
  await check()
  // Preflight receives the destination and action only. Never send the saved
  // credentials, including the TOTP seed, to determine which field is eligible.
  const unavailable = () => { throw Error('浏览器无法确认目标文档，未填入任何内容') }
  if (typeof api.scripting?.executeScript !== 'function') unavailable()
  const probe=await api.scripting.executeScript({
    target:{tabId,frameIds:[0]},world:'ISOLATED',func:fillForm,args:[url,'','',mode,true],
  })
  if (probe?.length!==1 || probe[0]?.frameId!==0 || probe[0].error) changed()
  if (typeof probe[0].documentId !== 'string' || !probe[0].documentId.trim()) unavailable()
  const {documentId,result}=probe[0]
  if (!['username','otp','login','password'].includes(result) ||
      (result!==mode && !(mode==='login' && result==='password'))) unsafe()
  if (!stillSelected()) changed()
  const oneTime=mode==='otp' ? await totp(seed) : null
  await check()
  if (oneTime && oneTime.expires<=Date.now()+1000) throw Error('验证码即将过期，请稍后再试')
  const args=[url, result==='login' || result==='username'?username||'':'',
    result==='otp'?oneTime.code:result==='username'?'':password,result,false]
  if (oneTime) args.push(oneTime.expires)
  const [answer]=await api.scripting.executeScript({
    target:{tabId,documentIds:[documentId]},world:'ISOLATED',func:fillForm,args,
  })
  if (answer?.frameId!==0 || answer.documentId!==documentId || answer.error || answer.result!==true) unsafe()
}

// Chrome serializes this function. Keep it independent of module scope.
export function fillForm(expected, user, secret, mode='login', probe=false, expires=0) {
  function onPage() {
    return self === top && !document.hidden && location.protocol === 'https:' && location.href === expected
  }
  function visible(i) {
    if (
      !i.isConnected ||
      i.matches(':disabled, [readonly]') ||
      i.closest('[hidden],[inert],[aria-hidden=true]')
    )
      return false
    const rect = i.getBoundingClientRect()
    if (
      rect.width < 8 ||
      rect.height < 8 ||
      rect.right <= 0 ||
      rect.bottom <= 0 ||
      rect.left >= innerWidth ||
      rect.top >= innerHeight
    )
      return false
    for (let node = i; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.visibility !== 'visible' || style.opacity === '0' || style.pointerEvents === 'none') return false
    }
    const x=(Math.max(0,rect.left)+Math.min(innerWidth,rect.right))/2
    const y=(Math.max(0,rect.top)+Math.min(innerHeight,rect.bottom))/2
    return document.elementFromPoint(x,y)===i
  }
  function safeForm(form) {
    if (!form) return true
    const read = (key) => Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, key).get.call(form)
    let action
    try { action=new URL(read('action')) } catch { return false }
    if (read('method') !== 'post' || action.protocol!=='https:' || action.origin !== location.origin ||
        action.username || action.password) return false
    return ![...read('elements')].some((i) => i.hasAttribute('formaction') || i.hasAttribute('formmethod'))
  }
  function purpose(input) {
    const tokens = (input.getAttribute('autocomplete') || '').trim().toLowerCase().split(/\s+/)
    if (tokens.length>1 && tokens[0].startsWith('section-')) tokens.shift()
    if (tokens.length>1 && tokens.at(-1)==='webauthn') tokens.pop()
    return tokens.length === 1 ? tokens[0] : 'ambiguous'
  }
  if (typeof mode==='string' && mode.startsWith('field:')) {
    if (!onPage() || new URL(expected).username || new URL(expected).password) return false
    const token=mode.split(':')[1]
    if (!['cc-name','cc-number','cc-exp-month','cc-exp-year','cc-csc','given-name','additional-name',
        'family-name','organization','address-line1','address-line2','address-line3','address-level2',
        'address-level1','postal-code','country-name','tel','email'].includes(token)) return false
    const targets=[]
    for (const input of document.querySelectorAll('input[autocomplete],select[autocomplete]')) {
      const parts=input.getAttribute('autocomplete').trim().toLowerCase().split(/\s+/)
      const code=token==='country-name' && parts.at(-1)==='country'
      if (!code && parts.at(-1)!==token) continue
      if (/^section-[a-z0-9_-]+$/.test(parts[0])) parts.shift()
      const scope=['shipping','billing'].includes(parts[0])?':'+parts.shift():''
      if (parts.length!==1 || !visible(input)) return false
      const dropdown=input.localName==='select'
      if (code && !dropdown) return false
      const suffix=dropdown?(code?':country-select':':select'):''
      targets.push({input,kind:'field:'+token+scope+suffix,dropdown,code})
    }
    if (targets.length!==1) return false
    const [{input,kind,dropdown,code}]=targets
    const types=token==='email'?['text','email']:token==='cc-csc'?['text','tel','password']:
      ['tel','cc-number','cc-exp-month','cc-exp-year','postal-code'].includes(token)?['text','tel']:['text']
    if (!input.form || !safeForm(input.form) || input.value || input.closest('[aria-disabled=true],[aria-readonly=true]') ||
        input.hasAttribute('list') || input.closest('fieldset:disabled') ||
        (probe?mode!=='field:'+token:mode!==kind)) return false
    if (dropdown) {
      if (!['cc-exp-month','cc-exp-year','address-level1','address-level2','country-name'].includes(token) ||
          input.type!=='select-one' || input.multiple || input.size>1 ||
          input.options.length>2000 || input.options.length===0) return false
      if (probe) return kind
      if (typeof secret!=='string' || !secret.trim()) return false
      // Match displayed text, never infer a region from a similarly named option.
      // Only a country-code field can consume a two-letter code directly.
      const month=token==='cc-exp-month'
      const year=token==='cc-exp-year'
      const validMonth=value=>/^(?:0?[1-9]|1[0-2])$/.test(value)
      if ((month && !validMonth(secret)) || (year && !/^[1-9][0-9]{3}$/.test(secret)) ||
          (code && !/^[A-Za-z]{2}$/.test(secret))) return false
      const options=Array.from(input.options)
      const matches=options.filter(option=>{
        const label=option.label.trim()
        if (month) return validMonth(label) && Number(label)===Number(secret)
        if (code) return option.value.toUpperCase()===secret.toUpperCase()
        return label===secret.trim()
      })
      if (matches.length!==1) return false
      const [option]=matches
      const value=option.value
      if (!value.trim() || !option.label.trim() ||
          option.closest('[hidden],[disabled],[inert],[aria-hidden=true],[aria-disabled=true]') ||
          options.some(other=>other!==option && other.value===value) ||
          (month && (!validMonth(value) || Number(value)!==Number(secret))) ||
          (year && value!==secret) || (code && !/^[A-Za-z]{2}$/.test(value))) return false
      for (let node=option; node!==input; node=node.parentElement) {
        const style=getComputedStyle(node)
        if (style.display==='none' || style.visibility!=='visible' || style.opacity==='0') return false
      }
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(input,value)
      for (const type of ['input','change']) input.dispatchEvent(new Event(type,{bubbles:true}))
      return input.isConnected && option.selected && input.value===value && input.options[input.selectedIndex]===option
    }
    if (!types.includes(input.type)) return false
    if (probe) return kind
    if (typeof secret!=='string' || !secret || (input.maxLength>=0 && input.maxLength<secret.length)) return false
    set(input,secret)
    return input.value===secret
  }
  if (!onPage() || !['login','password','username','otp'].includes(mode)) return false
  if (mode==='username' || mode==='otp') {
    const otp=mode==='otp'
    const wanted=otp?'one-time-code':'username'
    const allowed=otp?['text','tel','password']:['text','email']
    const targets=[...document.querySelectorAll('input')].filter(i=>
      purpose(i)===wanted && visible(i))
    if (targets.length!==1) return false
    const input=targets[0]
    if (!allowed.includes(input.type) || !safeForm(input.form)) return false
    if (probe) return mode
    const value=otp?secret:user
    if (typeof value!=='string' || !value || (input.maxLength>=0 && input.maxLength<value.length) ||
        (otp && (!/^\d{6,8}$/.test(value) || !Number.isFinite(expires) || Date.now()>=expires))) return false
    if (input.value && input.value!==value) return false
    set(input,value)
    return true
  }
  const fields = [...document.querySelectorAll('input[type=password]')].filter(visible)
  if (fields.length !== 1) return false
  const pwd = fields[0],
    form = pwd.form
  const valid = () =>
    onPage() &&
    pwd.form === form &&
    pwd.type === 'password' &&
    visible(pwd) &&
    ['', 'on', 'off', 'current-password'].includes(purpose(pwd)) &&
    safeForm(form)
  if (!valid()) return false
  const candidates = [...document.querySelectorAll('input')].filter(
    (i) =>
      i.form === form &&
      visible(i) &&
      ['text', 'email'].includes(i.type) &&
      ['', 'on', 'off', 'username', 'email'].includes(purpose(i)),
  )
  const names = candidates.filter((i) => purpose(i) === 'username')
  if (names.length > 1 || (!names.length && candidates.length > 1)) return false
  const login = names[0] || candidates[0]
  function set(i, value) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, value)
    for (const type of ['input', 'change']) i.dispatchEvent(new Event(type, { bubbles: true }))
  }
  if (probe) return login?'login':'password'
  if ((mode==='password' && login) || (mode==='login' && !login)) return false
  if (login && login.value && login.value!==user) return false
  if (!secret || (pwd.maxLength>=0 && pwd.maxLength<secret.length) ||
      (login && user && login.maxLength>=0 && login.maxLength<user.length)) return false
  if (login && user) set(login, user)
  if (!valid() || [...document.querySelectorAll('input[type=password]')].filter(visible).length!==1 ||
      (login && user && (!visible(login) || login.form !== form || login.value !== user)))
    return false
  set(pwd, secret)
  return true
}

// Probe only the requested purpose. Keep the value in the popup until the
// owner confirms the displayed origin. The returned permission is single use.
export async function preparePersonalFill(api,tab,item,key,selected) {
  const reject=()=>{ throw Error('无法确认唯一的安全空白输入框，请检查页面后重试') }
  const origin=currentSite(tab)
  const field=personalFields(item).find(row=>row.key===key)
  if (!origin || !field || !selected() || !api.scripting?.executeScript) reject()
  const {id:tabId,url}=tab
  const mode='field:'+field.token
  const valid=()=>selected() && tab.id===tabId && tab.url===url && currentSite(tab)===origin &&
    personalFields(item).some(row=>row.key===key && row.value===field.value && row.token===field.token)
  async function verify() {
    const [active]=await api.tabs.query({active:true,currentWindow:true})
    if (!valid() || active?.id!==tabId || active.url!==url || currentSite(active)!==origin) reject()
  }
  await verify()
  const probe=await api.scripting.executeScript({
    target:{tabId,frameIds:[0]},world:'ISOLATED',func:fillForm,args:[url,'','',mode,true],
  })
  const doc=probe?.[0]
  const kinds=[mode,mode+':shipping',mode+':billing']
  if (['cc-exp-month','cc-exp-year','address-level1','address-level2','country-name'].includes(field.token)) {
    for (const kind of [...kinds]) {
      kinds.push(kind+':select')
      if (field.token==='country-name') kinds.push(kind+':country-select')
    }
  }
  if (probe?.length!==1 || doc?.frameId!==0 || doc.error || typeof doc.documentId!=='string' ||
      !doc.documentId.trim() || !kinds.includes(doc.result)) reject()
  const {documentId,result}=doc
  await verify()
  const until=performance.now()+30000
  let spent=false
  const scope=result.split(':')[2]
  return { origin,dropdown:result.endsWith(':select') || result.endsWith(':country-select'),scope:['shipping','billing'].includes(scope)?scope:'',async confirm() {
    if (spent || !valid()) reject()
    spent=true
    await verify()
    if (performance.now()>=until || !valid()) reject()
    const replies=await api.scripting.executeScript({
      target:{tabId,documentIds:[documentId]},world:'ISOLATED',func:fillForm,
      args:[url,'',field.value,result,false],
    })
    const answer=replies?.[0]
    if (replies?.length!==1 || answer?.frameId!==0 || answer.error || answer.documentId!==documentId ||
        answer.result!==true) reject()
  }}
}
