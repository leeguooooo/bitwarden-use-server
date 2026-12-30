// Installed by the shell before any document scripts.
document.addEventListener(
  'DOMContentLoaded',
  () => {
    let locale
    try {
      locale = globalThis.localStorage?.getItem('keytomo.locale')
    } catch {}
    const lang = (locale || globalThis.navigator?.language || 'zh-CN').split(/[-_]/)[0]
    const [unsupported, https] = {
      zh: ['当前系统内置浏览器缺少必要的安全功能。请更新系统或 WebView。', '请输入 HTTPS 服务器地址'],
      ja: [
        'セキュリティ機能が不足しています。OS または WebView を更新してください。',
        'HTTPS のサーバー URL を入力してください',
      ],
    }[lang] || ['Update your operating system or WebView to use this vault.', 'Enter an HTTPS server URL']
    if (
      !globalThis.isSecureContext ||
      !globalThis.crypto?.subtle ||
      !globalThis.crypto?.randomUUID ||
      !globalThis.HTMLDialogElement?.prototype.showModal
    ) {
      document.body.replaceChildren(unsupported)
      return
    }
    const input = document.getElementById('server')
    input.pattern = 'https://.+'
    input.title = https
  },
  { once: true },
)
