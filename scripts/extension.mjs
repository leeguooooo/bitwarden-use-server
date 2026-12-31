import { brandName } from '../ui/brand.js'
import { mkdirSync, copyFileSync, writeFileSync } from 'node:fs'
const firefox = process.argv[2] === '--firefox'
const safari = process.argv[2] === '--safari'
if (process.argv.length !== (firefox || safari ? 3 : 2)) throw Error('Expected --firefox, --safari or no arguments')
const path = safari ? 'dist/safari/' : firefox ? 'dist/firefox/' : 'dist/extension/'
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
  'activity.js',
  'review.js',
  'totp.js',
  'offline.js',
  'drafts.js',
  'backup.js',
  'backup-dialog.js',
  'biometric.js',
  'grants.js',
  'crypto.js',
  'migration.js',
  'import-csv.js',
  'onepux.js',
  'import-documents.js',
  'tools.js',
  'personal-access.js',
  'search-panel.js',
  'generate.js',
  'words.js',
  'fields.js',
  'templates.js',
  'sites.js',
  'share.js',
  'team-client.js',
  'team-manager.js',
  'large-type.js',
  'profiles.js',
  'field-editor.js',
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
  const [name, description] = {
    en: ['KeyTomo – Self-hosted Password Manager', 'Open your own KeyTomo vault, find accounts and fill the login you select on a matching HTTPS site.'],
    zh_CN: [label + ' · KeyTomo 自托管密码管理器', '连接自己的 KeyTomo 密码库，查找账号，在匹配的 HTTPS 网站上选择并填入登录信息。'],
    zh_TW: ['KeyTomo 自架密碼管理器', '連接自己的 KeyTomo 密碼庫，搜尋帳號，並在相符的 HTTPS 網站填入選取的登入資料。'],
    ja: [label + ' · KeyTomo パスワードマネージャー', '自分の KeyTomo サーバーに接続し、アカウントを検索。HTTPS サイトに一致するログイン情報を選んで入力できます。'],
  }[locale]
  if (name.length > 75 || description.length > 132) throw Error('Extension metadata is too long')
  writeFileSync(dir + '/messages.json', JSON.stringify({
    appName: { message: name },
    appDescription: { message: description },
  }, null, 2))
}
writeFileSync(
  path + 'manifest.json',
  JSON.stringify(
    {
      manifest_version: 3,
      name: '__MSG_appName__',
      default_locale: 'en',
      description: '__MSG_appDescription__',
      homepage_url: 'https://keytomo.leeguoo.com/',
      icons: { 32: 'icons/32x32.png', 128: 'icons/128x128.png' },
      version: '0.3.2',
      ...(firefox ? {
        browser_specific_settings: {
          gecko: {
            id: 'keytomo@leeguoo.com',
            strict_min_version: '153.0',
            data_collection_permissions: {
              required: ['authenticationInfo', 'personallyIdentifyingInfo'],
            },
          },
        },
      } : safari ? {} : { minimum_chrome_version: '106' }),
      content_security_policy: {
        extension_pages:
          "default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; connect-src https: http://localhost:* http://127.0.0.1:*",
      },
      action: { default_popup: 'index.html', default_title: '__MSG_appName__' },
      permissions: ['activeTab', 'scripting'],
      ...(!safari && { commands: { _execute_action: { suggested_key: { default: 'Alt+Shift+U' } } } }),
    },
    null,
    2,
  ),
)
