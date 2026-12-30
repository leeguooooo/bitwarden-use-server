import { parseShare, openShare } from './share.js'

const lang = navigator.language.split('-')[0]
const text = (en,zh,ja) => lang === 'zh' ? zh : lang === 'ja' ? ja : en
document.documentElement.lang = text('en','zh-CN','ja')
let token = parseShare(location.hash)
history.replaceState(null, '', location.pathname)
const info = document.querySelector('#info')
const data = document.querySelector('dl')
const claim = document.querySelector('#claim')
const clear = document.querySelector('#clear')
const unavailable = text('This link is invalid, expired or unavailable.', '链接无效、已过期或不可用。','リンクが無効か期限切れ、または利用できません。')
document.querySelector('h1').textContent = text('Shared fields', '分享给你的内容', '共有された内容')
claim.textContent = text('Open once','查看一次','1 回表示')
clear.textContent = text('Clear now','立即清除','今すぐ消去')
info.textContent = token ? text('Opening uses one view. Never enter a password here. Treat shared content as untrusted.',
  '打开会消耗一次查看次数。请勿在此输入密码，谨慎核对分享内容。',
  '表示回数を1回消費します。ここにパスワードは入力せず、共有内容をよく確認してください。') : unavailable
claim.hidden = !token
let ended = false, timer
function wipe() {
  ended = true
  token = null
  clearTimeout(timer)
  data.replaceChildren()
  claim.hidden = clear.hidden = true
  info.textContent = text('Cleared.','已清除。','消去しました。')
}
clear.onclick = wipe
window.addEventListener('pagehide',wipe)
// Reopening a link in the same tab changes only the fragment. Start a new
// document so a previous request can never render into the next recipient view.
window.addEventListener('hashchange', () => {
  wipe()
  if (location.hash) location.reload()
})
document.addEventListener('visibilitychange',()=>{if (document.hidden && claim.disabled) wipe()})
claim.onclick = async () => {
  if (!token || document.hidden || ended || claim.disabled) return
  claim.disabled = true
  const { id, secret } = token
  token = null
  try {
    const response = await fetch('/v1/shares/' + id + '/claim', {
      method:'POST',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
      signal:AbortSignal.timeout(15000),
    })
    if (!response.ok) throw Error()
    const fields = await openShare(location.origin,secret,(await response.json()).ciphertext)
    if (ended || document.hidden) return wipe()
    for (const [label,value] of fields) {
      const name = document.createElement('dt'), content = document.createElement('dd')
      name.textContent = label
      content.textContent = value
      name.dir = content.dir = 'auto'
      data.append(name,content)
    }
    clear.hidden = false
    info.textContent = text('Clears in 60 seconds or when you leave.', '60 秒后或离开页面时清除。','60 秒後またはページを離れると消去されます。')
    timer = setTimeout(wipe,60000)
  } catch {
    if (!ended) info.textContent = unavailable
  } finally { claim.hidden = true }
}
