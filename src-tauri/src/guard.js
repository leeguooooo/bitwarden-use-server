// Installed by the shell before any document scripts.
document.addEventListener('DOMContentLoaded', () => {
  if (!globalThis.isSecureContext || !globalThis.crypto?.subtle ||
      !globalThis.crypto?.randomUUID || !globalThis.HTMLDialogElement?.prototype.showModal) {
    document.body.replaceChildren('当前系统内置浏览器缺少必要的安全功能。请更新系统或 WebView。')
    return
  }
  const input = document.getElementById('server')
  input.pattern = 'https://.+'
  input.title = '请输入 HTTPS 服务器地址'
}, { once: true })
