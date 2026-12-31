import {receiverKey,forgetReceiver} from './receiver-key.js'
import { parseShare, parseMailShare, openShare, parseBoundShare, unlockBoundShare, receivingCode, checkReceiver } from './share.js'

const lang = navigator.language.split('-')[0]
const text = (en,zh,ja) => lang === 'zh' ? zh : lang === 'ja' ? ja : en
document.documentElement.lang = text('en','zh-CN','ja')
const setup=!location.hash && !location.search
let token = parseShare(location.hash) || parseBoundShare(location.hash) || parseMailShare(location.hash)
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
const tools=document.querySelector('#receiving')
let ended = false, timer, displayed
let changes
if (setup && typeof BroadcastChannel==='function') {
  try {
    changes=new BroadcastChannel('keytomo-share-key-change')
    changes.onmessage=()=>{ if (displayed) void refreshReceiver(displayed) }
  } catch { /* Focus and copy checks do not depend on this optimization. */ }
}
async function refreshReceiver(version) {
  if (ended || !version || displayed!==version) return false
  const pair=await receiverKey().catch(()=>null)
  if (ended || displayed!==version) return false
  if (pair?.version!==version) {
    displayed=null
    tools.replaceChildren()
    setupReceiver()
    info.textContent=text('The receiving key changed. Get the current code before sharing it.',
      '接收密钥已变化，请重新获取接收码。','受取鍵が変更されました。受取コードを再取得してください。')
    return false
  }
  return true
}
window.addEventListener('focus',()=>{ if (displayed) void refreshReceiver(displayed) })
document.addEventListener('visibilitychange',async()=>{
  if (!setup || ended) return
  if (document.hidden) { tools.hidden=true; return }
  if (displayed) await refreshReceiver(displayed)
  if (!ended && !document.hidden) tools.hidden=false
})
if (token?.wrapped) info.textContent=text(
  'Only the browser that created the receiving code can open this link. Opening uses one view. Do not enter a password.',
  '请用生成接收码的浏览器打开。领取会消耗一次查看次数，无需输入密码。',
  '受取コードを作成したブラウザーで開いてください。表示回数を1回消費します。パスワードは不要です。')
let mailTimer
if (setup) setupReceiver()
else if (token?.request) setupMail()
function wipe() {
  ended = true
  displayed=null
  changes?.close()
  token = null
  clearTimeout(timer)
  clearTimeout(mailTimer)
  data.replaceChildren()
  tools.replaceChildren()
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
claim.onclick = async event => {
  if (!event.isTrusted || !token || token.request || document.hidden || ended || claim.disabled) return
  claim.disabled = true
  const link=token
  const {id}=link
  token = null
  try {
    let secret=link.secret,proof
    if (link.wrapped) {
      try {
        const pair=await receiverKey()
        const opened=await unlockBoundShare(location.origin,link,pair.privateKey)
        secret=opened.secret
        proof=opened.proof
      } catch {
        if (!ended) info.textContent=text(
          'Cannot open in this browser. Use the original browser profile and link. No view was spent.',
          '此浏览器无法打开。请使用原来的浏览器配置和原链接，未消耗查看次数。',
          'このブラウザーでは開けません。元のプロファイルとリンクを使ってください。表示回数は消費されていません。')
        return
      }
    }
    if (ended || document.hidden) return wipe()
    const response = await fetch('/v1/shares/' + id + (proof?'/claim-bound':'/claim'), {
      headers:proof?{authorization:'Share '+proof}:{},
      method:'POST',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:proof?'same-origin':'no-referrer',
      signal:AbortSignal.timeout(15000),
    })
    if (!response.ok) throw Error()
    const fields = await openShare(location.origin,secret,(await response.json()).ciphertext)
    showFields(fields)
  } catch {
    if (!ended) info.textContent = unavailable
  } finally { claim.hidden = true }
}

function setupReceiver() {
  document.querySelector('h1').textContent=text('Receive in this browser','在此浏览器接收','このブラウザーで受け取る')
  info.textContent=text(
    'Create a public code for the sender. This browser keeps the private key. Use your own regular profile. Clearing site data or switching browsers makes existing links unreadable.',
    '生成接收码发给分享人。私钥只保存在当前浏览器，请用自己的常用浏览器。清除网站数据或更换浏览器后无法打开原链接。',
    '受取コードを作成して送信者に渡します。秘密鍵はこのブラウザーに保存されます。自分の通常のプロファイルを使ってください。サイトデータを消去すると以前のリンクは開けません。')
  const button=(label,fn)=>{
    const b=document.createElement('button')
    b.type='button'
    b.textContent=label
    b.onclick=async event=>{
      if (ended || !event.isTrusted || b.disabled || document.hidden) return
      b.disabled=true
      try { await fn() }
      catch {
        if (!ended) info.textContent=text('Could not complete this action. Check site storage and clipboard permissions.',
          '操作未完成，请检查网站存储和剪贴板权限。','操作できません。ストレージとクリップボードの権限を確認してください。')
      } finally { b.disabled=false }
    }
    tools.append(b)
    return b
  }
  button(text('Get receiving code','获取接收码','受取コードを取得'),async()=>{
    const pair=await receiverKey(true)
    const code=await receivingCode(location.origin,pair.publicKey)
    const {fingerprint}=await checkReceiver(location.origin,code)
    if (ended || document.hidden) return
    displayed=pair.version
    if (!await refreshReceiver(pair.version) || document.hidden) return
    const label=document.createElement('label')
    const value=document.createElement('textarea')
    const compare=document.createElement('p')
    const digits=document.createElement('code')
    value.readOnly=true
    value.spellcheck=false
    value.dir='ltr'
    value.value=code
    label.textContent=text('Public receiving code','公开接收码','公開受取コード')
    label.append(value)
    compare.textContent=text('Compare this fingerprint with the sender over a second trusted channel.',
      '请通过另一条可信渠道，与分享人核对以下指纹。','別の信頼できる手段で送信者と次の指紋を照合してください。')
    digits.textContent=fingerprint
    tools.replaceChildren(label)
    button(text('Copy code','复制接收码','コードをコピー'),async()=>{
      if (!await refreshReceiver(pair.version) || document.hidden) return
      await navigator.clipboard.writeText(code)
      if (!ended && displayed===pair.version) info.textContent=text('Code copied.','接收码已复制。','コピーしました。')
    })
    tools.append(compare,digits)
    const forget=button(text('Delete receiving key','删除接收密钥','受取鍵を削除'),async()=>{
      if (!confirm(text('Existing links for this key will stop working. Delete it?',
        '删除后当前密钥对应的链接将无法打开。确定删除？','この鍵のリンクが開けなくなります。削除しますか？'))) return
      if (!await refreshReceiver(pair.version)) return
      await forgetReceiver(pair)
      if (!ended) {
        displayed=null
        changes?.postMessage('changed')
        tools.replaceChildren()
        setupReceiver()
      }
    })
    forget.className='remove'
  })
}

function showFields(fields) {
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
}

function setupMail() {
  claim.hidden=true
  info.textContent=text(
    'Enter the email the sender chose. Only request a code on a site you trust. Never enter your vault password.',
    '请输入分享人指定的邮箱。只在可信网站申请验证码。不要在这里输入密码库主密码。',
    '送信者が指定したメールアドレスを入力してください。信頼できるサイトでのみコードを申請し、マスターパスワードは入力しないでください。')
  function field(label,type,id) {
    const group=document.createElement('label'),input=document.createElement('input')
    input.type=type
    input.id=id
    input.dir='ltr'
    input.required=true
    input.spellcheck=false
    input.autocomplete='off'
    group.textContent=label
    group.append(input)
    tools.append(group)
    return input
  }
  function button(label,id) {
    const node=document.createElement('button')
    node.textContent=label
    node.type='button'
    node.id=id
    tools.append(node)
    return node
  }
  const email=field(text('Recipient email','收件邮箱','受取メールアドレス'),'email','mailAddress')
  email.maxLength=254
  const send=button(text('Send verification code','发送验证码','確認コードを送信'),'sendCode')
  const code=field(text('8-digit code','8 位验证码','8桁の確認コード'),'text','mailCode')
  code.inputMode='numeric'
  code.maxLength=8
  code.pattern='[0-9]{8}'
  code.autocomplete='one-time-code'
  const open=button(claim.textContent,'mailOpen')
  code.parentNode.hidden=open.hidden=true
  let requestId,waiting=false
  const post=(link,op,body)=>fetch('/v1/shares/'+link.id+'/'+op,{
    method:'POST',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'same-origin',
    signal:AbortSignal.timeout(15000),
    headers:{authorization:'ShareMail '+link.request,'content-type':'application/json'},
    body:JSON.stringify(body),
  })
  send.onclick=async event=>{
    if (!event.isTrusted || ended || !token || document.hidden || send.disabled || waiting ||
        !email.reportValidity()) return
    const link=token
    waiting=send.disabled=email.disabled=true
    open.hidden=code.parentNode.hidden=true
    requestId=null
    code.value=''
    try {
      const result=await post(link,'request-code',{email:email.value,language:['zh','ja'].includes(lang)?lang:'en'})
      if (!result.ok) throw Error()
      const {challenge}=await result.json()
      if (typeof challenge!=='string' || !/^[a-f0-9-]{36}$/.test(challenge)) throw Error()
      if (ended || link!==token) return
      requestId=challenge
      email.disabled=false
      code.parentNode.hidden=open.hidden=false
      info.textContent=text(
        'If the address matches and delivery is available, check your inbox. Use the latest code within 10 minutes. Wait 60 seconds before requesting another. Opening spends one view.',
        '若地址匹配且邮件可投递，请查收验证码。最新验证码 10 分钟内有效，60 秒后可重新申请。成功领取会消耗一次查看次数。',
        'アドレスが一致し配信できる場合はメールが届きます。最新コードは10分有効、再申請は60秒後です。受け取りで表示回数を1回消費します。')
    } catch {
      if (!ended) { info.textContent=unavailable; email.disabled=false }
    } finally {
      waiting=false
      if (!ended) mailTimer=setTimeout(()=>{ if (!ended) send.disabled=false },60000)
    }
  }
  email.oninput=()=>{
    requestId=null
    code.value=''
    open.hidden=code.parentNode.hidden=true
  }
  open.onclick=async event=>{
    if (!event.isTrusted || !requestId || waiting || !token || ended || document.hidden || !code.reportValidity()) return
    const link=token
    waiting=claim.disabled=true
    tools.inert=true
    const entered=code.value
    code.value=''
    try {
      const response=await post(link,'claim-code',{challenge:requestId,code:entered})
      if (response.status===404 || response.status===429) {
        if (!ended) info.textContent=text('Code or link unavailable. Check the latest email or request a new code after the wait.',
          '验证码或链接不可用。请核对最新邮件，或稍后重新申请。','コードまたはリンクが無効です。最新のメールを確認するか、後で再申請してください。')
        return
      }
      if (!response.ok) throw Error()
      const fields=await openShare(location.origin,link.secret,(await response.json()).ciphertext)
      if (ended || token!==link || document.hidden) return wipe()
      token=null
      clearTimeout(mailTimer)
      tools.replaceChildren()
      showFields(fields)
    } catch {
      wipe()
      info.textContent=text('Delivery uncertain. Check with the sender before retrying.',
        '无法确认是否已领取，请先联系分享人核对次数。','受け取り状況を確認できません。再試行前に送信者に確認してください。')
    } finally {
      if (!ended && token===link) waiting=claim.disabled=tools.inert=false
    }
  }
}
