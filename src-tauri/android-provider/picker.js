import { Vault, endpoint } from './client.js'
import { candidates, validBinding, codeChoice } from './policy.js'

const ui = (id) => document.getElementById(id)
const lang = navigator.language.split('-')[0]
document.documentElement.lang = lang === 'zh' || lang === 'ja' ? lang : 'en'
const copy = (en, zh, ja) => ({ zh, ja })[lang] || en
const fragment=location.hash.slice(1)
const isCode=fragment.startsWith('otp:')
const binding=decodeURIComponent(isCode ? fragment.slice(4) : fragment)
if (!validBinding(binding) || window !== top || !isSecureContext || !window.keytomoChoice) {
  document.body.replaceChildren('KeyTomo · unavailable')
  throw Error('Unavailable')
}
ui('to').textContent = isCode ? copy(
  'Fill an authenticator code in this app', '为此应用填入动态验证码', 'このアプリに認証コードを入力',
) : copy(
  'Destination app and signing certificate',
  '目标应用和签名证书',
  '送信先アプリと署名証明書',
)
ui('binding').textContent = binding
ui('hint').textContent = copy(
  'Only logins with this exact URI can be filled. Verify the app and your own server before unlocking.',
  '仅匹配保存了上方完整地址的登录项。解锁前请核对目标应用和自己的服务器。',
  '上記の URI を登録したログイン項目のみが対象です。アプリとご自身のサーバーを確認してください。',
)
ui('serverLabel').textContent = copy('Your HTTPS server', '自己的 HTTPS 服务器', 'HTTPS サーバー')
ui('emailLabel').textContent = copy('Email', '邮箱', 'メールアドレス')
ui('passLabel').textContent = copy('Master password', '主密码', 'マスターパスワード')
ui('codeLabel').textContent = copy(
  'Second factor, if enabled',
  '动态验证码（如已开启）',
  '二段階認証コード（有効な場合）',
)
ui('unlock').textContent = copy('Find matching accounts', '查找匹配账号', '一致するアカウントを検索')
const form = document.querySelector('form')
form.addEventListener('submit', async (event) => {
  event.preventDefault()
  if (!event.isTrusted || ui('unlock').disabled) return
  ui('unlock').disabled = true
  ui('status').textContent = ''
  let vault
  try {
    const server = endpoint(ui('server').value.trim())
    if (!server.startsWith('https://') || server === location.origin) throw Error()
    vault = new Vault(server, null)
    await vault.unlock(ui('email').value.trim(), ui('pass').value, ui('code').value)
    const matches = candidates(await vault.list(), binding, isCode?'otp':'password')
    if (!matches.length) {
      ui('status').textContent = copy(
        'No account matches this app signature.',
        '没有匹配此应用签名的账号。',
        '署名に一致する項目がありません。',
      )
      return
    }
    form.remove()
    for (const item of matches) {
      const choice = document.createElement('button')
      choice.textContent = item.name + ' · ' + item.login.username
      choice.dir = 'auto'
      choice.onclick = (event) => {
        if (!event.isTrusted || document.hidden || !document.hasFocus()) return
        if (!choice.isConnected) return
        ui('accounts').replaceChildren()
        if (isCode) {
          const pending=codeChoice(item,binding)
          const bridge=window.keytomoChoice
          bridge.onmessage=async ({data})=>{
            bridge.onmessage=null
            try {
              if (document.hidden || !document.hasFocus()) throw Error()
              const response=await pending.approve(data)
              if (document.hidden || !document.hasFocus()) throw Error()
              bridge.postMessage(JSON.stringify(response))
            } catch {
              ui('status').textContent=copy(
                'Code unavailable or expiring. Close and try again.',
                '验证码不可用或即将过期，请关闭后重试。','認証コードが無効か期限間近です。閉じて再試行してください。',
              )
            }
          }
          bridge.postMessage(JSON.stringify(pending.request))
          return
        }
        window.keytomoChoice.postMessage(
          JSON.stringify({
            binding,
            user: item.login.username,
            password: item.login.password,
          }),
        )
      }
      ui('accounts').append(choice)
    }
  } catch {
    ui('status').textContent = copy(
      'Unable to unlock. Check the server, credentials and second factor.',
      '解锁失败，请检查服务器、账号密码和验证码。',
      'サーバー、アカウント、認証コードを確認してください。',
    )
  } finally {
    form.reset()
    if (form.isConnected) ui('unlock').disabled = false
    await vault?.lock()
  }
})
