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
