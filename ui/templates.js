import { editableField } from './fields.js'

// Templates seed a new secure note. Store localized labels as ordinary field
// names, never a private schema identifier. No template contains sample values.
// A leading + marks a non-sensitive label. Every other value starts hidden.
const labels = {
  password: ['密码', 'Password', 'パスワード'],
  site: ['网站', 'Website', 'ウェブサイト'],
  user: ['用户名', 'Username', 'ユーザー名'],
  provider: ['服务商', 'Provider', 'サービス提供元'],
  host: ['主机地址', 'Host', 'ホスト'],
  port: ['端口', 'Port', 'ポート'],
  email: ['邮箱地址', 'Email address', 'メールアドレス'],
  expiry: ['到期日', 'Expiration date', '有効期限'],
  issued: ['签发日期', 'Issue date', '発行日'],
  issuer: ['签发机构', 'Issuing authority', '発行機関'],
  holder: ['持有人姓名', 'Holder name', '名義人'],
  birth: ['出生日期', 'Date of birth', '生年月日'],
  address: ['地址', 'Address', '住所'],
  pin: ['个人识别码', 'PIN', '暗証番号'],
  file: ['文件名', 'File name', 'ファイル名'],
  description: ['文档说明', 'Document description', '書類の説明'],
  version: ['版本', 'Version', 'バージョン'],
  apiId: ['密钥 ID', 'Key ID', 'キー ID'],
  apiKey: ['API 密钥', 'API key', 'API キー'],
  apiSecret: ['客户端密钥', 'Client secret', 'クライアントシークレット'],
  endpoint: ['接口地址', 'Endpoint', 'エンドポイント'],
  bank: ['银行名称', 'Bank name', '銀行名'],
  branch: ['分行', 'Branch', '支店'],
  account: ['账号', 'Account number', '口座番号'],
  routing: ['银行路由号码', 'Routing number', 'ルーティング番号'],
  iban: ['国际银行账号', 'IBAN', '国際銀行口座番号'],
  network: ['区块链网络', 'Blockchain network', 'ブロックチェーンネットワーク'],
  wallet: ['钱包地址', 'Wallet address', 'ウォレットアドレス'],
  recovery: ['恢复短语', 'Recovery phrase', 'リカバリーフレーズ'],
  privateKey: ['私钥', 'Private key', '秘密鍵'],
  engine: ['数据库引擎', 'Database engine', 'データベースエンジン'],
  database: ['数据库名称', 'Database name', 'データベース名'],
  connection: ['连接字符串', 'Connection string', '接続文字列'],
  license: ['驾驶证号码', 'License number', '運転免許証番号'],
  vehicle: ['准驾车型', 'License class', '免許の種類'],
  incoming: ['收件服务器', 'Incoming server', '受信サーバー'],
  outgoing: ['发件服务器', 'Outgoing server', '送信サーバー'],
  patient: ['患者姓名', 'Patient name', '患者氏名'],
  clinic: ['医疗机构', 'Healthcare provider', '医療機関'],
  visit: ['就诊日期', 'Visit date', '受診日'],
  record: ['病历号', 'Record number', '診察券番号'],
  treatment: ['诊疗记录', 'Treatment details', '診療内容'],
  organization: ['机构', 'Organization', '団体名'],
  member: ['会员编号', 'Membership number', '会員番号'],
  permit: ['许可证号码', 'Permit number', '許可証番号'],
  activity: ['活动类型', 'Activity', '活動内容'],
  area: ['许可区域', 'Permitted area', '許可区域'],
  passport: ['护照号码', 'Passport number', '旅券番号'],
  nationality: ['国籍', 'Nationality', '国籍'],
  program: ['奖励计划名称', 'Program name', 'プログラム名'],
  rewards: ['奖励账号', 'Rewards number', 'ポイント会員番号'],
  level: ['会员等级', 'Tier', '会員ランク'],
  protocol: ['协议', 'Protocol', 'プロトコル'],
  ssn: ['社会保障号', 'Social Security number', '社会保障番号'],
  software: ['软件名称', 'Software name', 'ソフトウェア名'],
  productKey: ['许可证密钥', 'License key', 'ライセンスキー'],
  purchase: ['购买日期', 'Purchase date', '購入日'],
  ssid: ['无线网络名称', 'Network name (SSID)', 'ネットワーク名（SSID）'],
  wifi: ['无线网络密码', 'Wi-Fi password', 'Wi-Fi パスワード'],
  admin: ['管理地址', 'Admin address', '管理画面 URL'],
  adminPassword: ['管理员密码', 'Admin password', '管理者パスワード'],
}

const catalog = new Map([
  ['password', ['独立密码', 'Password', 'パスワード', 'password site']],
  ['document', ['文档', 'Document', '書類', 'file description +version']],
  ['api', ['API 凭据', 'API credentials', 'API 認証情報', '+provider apiId apiKey apiSecret endpoint expiry']],
  ['bank', ['银行账户', 'Bank account', '銀行口座', 'bank branch holder account routing iban pin']],
  ['wallet', ['加密钱包', 'Crypto wallet', '暗号資産ウォレット', '+network wallet recovery privateKey password']],
  ['database', ['数据库', 'Database', 'データベース', '+engine host port database user password connection']],
  ['driver', ['驾照', 'Driver’s license', '運転免許証', 'holder license vehicle birth address issuer issued expiry']],
  ['email', ['邮箱', 'Email account', 'メールアカウント', 'email user password incoming outgoing']],
  ['medical', ['病历', 'Medical record', '診療記録', 'patient clinic visit record treatment']],
  ['membership', ['会员', 'Membership', '会員証', 'organization holder member pin expiry']],
  ['permit', ['户外许可', 'Outdoor permit', 'アウトドア許可証', 'permit holder activity area issuer issued expiry']],
  ['passport', ['护照', 'Passport', 'パスポート', 'holder passport nationality birth issuer issued expiry']],
  ['rewards', ['奖励计划', 'Rewards program', 'ポイントプログラム', 'program holder rewards level pin expiry']],
  ['server', ['服务器', 'Server', 'サーバー', 'host port +protocol user password']],
  ['ssn', ['社会保障号', 'Social Security number', '社会保障番号', 'holder ssn birth']],
  ['software', ['软件许可', 'Software license', 'ソフトウェアライセンス', '+software +version productKey holder email purchase expiry']],
  ['router', ['无线路由器', 'Wireless router', '無線ルーター', 'ssid wifi admin user adminPassword pin']],
])

function localeIndex(locale) {
  const language = String(locale).toLowerCase().split(/[-_]/)[0]
  return language === 'zh' ? 0 : language === 'ja' ? 2 : 1
}

export function listTemplates(locale) {
  const index = localeIndex(locale)
  return Array.from(catalog, ([id, row]) => ({ id, name: row[index] }))
}

function invalid() {
  throw new RangeError('Invalid item template')
}

export function templateFields(id, locale) {
  if (!catalog.has(id)) invalid()
  const index = localeIndex(locale)
  return catalog.get(id)[3].split(' ').map((token) => ({
    type: token.startsWith('+') ? 0 : 1,
    name: labels[token.replace(/^\+/, '')][index],
    value: '',
  }))
}

const encoder = new TextEncoder()
const maxBytes = 64 * 1024
function bytes(value) {
  if (typeof value !== 'string' || value.length > maxBytes || /[\uD800-\uDFFF]/u.test(value)) invalid()
  return encoder.encode(value).length
}

// Only for new entries. A user can reorder, rename, add or remove fields before
// saving. Preserve blanks for future editing but reject an entirely blank form.
// Bound total plaintext plus field count to fit the Worker's encrypted body cap.
export function buildTemplate(id, draft) {
  if (!catalog.has(id) || !draft || typeof draft !== 'object') invalid()
  const { name, fields, notes = null } = draft
  if (!Array.isArray(fields) || !fields.length || fields.length > 512) invalid()
  let size = bytes(name)
  if (!name.trim() || size > 512) invalid()
  if (notes !== null) size += bytes(notes)
  let populated = false
  const output = []
  for (const field of fields) {
    if (!editableField(field) || Object.keys(field).some((k) => !['type', 'name', 'value'].includes(k))) invalid()
    const labelSize = bytes(field.name)
    if (!field.name.trim() || labelSize > 512) invalid()
    size += labelSize + bytes(field.value)
    if (size > maxBytes) invalid()
    if (field.value.trim()) populated = true
    output.push({ type: field.type, name: field.name, value: field.value })
  }
  if (!populated) invalid()
  return { type: 2, secureNote: { type: 0 }, name, fields: output, notes }
}
