// Localize only the product name. The vault UI currently uses Simplified Chinese.
export function brandName(locale) {
  switch (String(locale).toLowerCase().split(/[-_]/)[0]) {
    case 'zh':
      return '一串'
    case 'ja':
      return 'キートモ'
    default:
      return 'KeyTomo'
  }
}

export function brandTitle(locale) {
  const name = brandName(locale)
  if (name === '一串') return '一串 · KeyTomo 密码管理器'
  if (name === 'キートモ') return 'キートモ · KeyTomo パスワードマネージャー'
  return 'KeyTomo · Password Manager'
}
