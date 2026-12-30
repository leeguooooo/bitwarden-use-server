import { brandName } from '../ui/brand.js'
import { mkdirSync, copyFileSync, writeFileSync } from 'node:fs'
const path = 'dist/extension/'
mkdirSync(path, { recursive: true })
mkdirSync(path + 'icons/', { recursive: true })
for (const f of [
  'icons/32x32.png',
  'icons/128x128.png',
  'index.html',
  'style.css',
  'app.js',
  'brand.js',
  'messages.js',
  'i18n.js',
  'extras.js',
  'storage.js',
  'client.js',
  'review.js',
  'totp.js',
  'offline.js',
  'backup.js',
  'biometric.js',
  'crypto.js',
  'migration.js',
  'import-csv.js',
  'onepux.js',
  'tools.js',
  'extension.js',
  'mark.svg',
  'vault-art.svg',
  'dusk.svg',
  'icons.js',
])
  copyFileSync('ui/' + f, path + f)
for (const locale of ['en', 'zh_CN', 'zh_TW', 'ja']) {
  const dir = path + '_locales/' + locale
  mkdirSync(dir, { recursive: true })
  const label = brandName(locale)
  const message =
    locale === 'ja'
      ? label + ' · KeyTomo プレビュー'
      : locale === 'zh_CN'
        ? label + ' · KeyTomo 预览版'
        : locale === 'zh_TW'
          ? label + ' · KeyTomo 預覽版'
          : 'KeyTomo · Preview'
  writeFileSync(dir + '/messages.json', JSON.stringify({ appName: { message } }, null, 2))
}
writeFileSync(
  path + 'manifest.json',
  JSON.stringify(
    {
      manifest_version: 3,
      name: '__MSG_appName__',
      default_locale: 'en',
      icons: { 32: 'icons/32x32.png', 128: 'icons/128x128.png' },
      version: '0.2.0',
      minimum_chrome_version: '106',
      content_security_policy: {
        extension_pages:
          "default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; connect-src https: http://localhost:* http://127.0.0.1:*",
      },
      action: { default_popup: 'index.html' },
      permissions: ['activeTab', 'scripting'],
      commands: { _execute_action: { suggested_key: { default: 'Alt+Shift+U' } } },
    },
    null,
    2,
  ),
)
