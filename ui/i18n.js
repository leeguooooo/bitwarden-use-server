import { messages } from './messages.js'

const storageKey = 'keytomo.locale'
const locales = ['zh-CN', 'en', 'ja']

export function resolveLocale(preference, device) {
  if (locales.includes(preference)) return preference
  const language = String(device).split(/[-_]/)[0].toLowerCase()
  return language === 'zh' ? 'zh-CN' : language === 'ja' ? 'ja' : 'en'
}
function readPreference() {
  if (typeof document === 'undefined') return null
  try {
    const value = localStorage.getItem(storageKey)
    return locales.includes(value) ? value : ''
  } catch {
    return ''
  }
}

export let preference = readPreference()
export let locale = resolveLocale(preference, globalThis.navigator?.language)
export function setLocale(value) {
  preference = locales.includes(value) ? value : ''
  locale = resolveLocale(preference, globalThis.navigator?.language)
  try {
    if (preference) localStorage.setItem(storageKey, preference)
    else localStorage.removeItem(storageKey)
  } catch {
    /* Private browsing can disable storage. Keep this session usable. */
  }
}

export function t(key, values = {}) {
  if (!Object.hasOwn(messages, key)) throw new Error('Missing translation: ' + key)
  const template = messages[key][locales.indexOf(locale)]
  return template.replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ''))
}

// Touch only explicitly marked UI text. Never translate user-entered labels, URLs or vault data.
export function localize(root = document) {
  for (const node of root.querySelectorAll('[data-i18n]')) node.textContent = t(node.dataset.i18n)
  for (const attr of ['aria-label', 'placeholder', 'title']) {
    const binding = 'data-i18n-' + attr
    for (const node of root.querySelectorAll('[' + binding + ']'))
      node.setAttribute(attr, t(node.getAttribute(binding)))
  }
}

// Lower layers also serve the CLI. Accept known application errors only;
// browser and native errors may include sensitive URLs or server content.
const errorKeys = new Map()
for (const [key, variants] of Object.entries(messages)) {
  for (const text of variants) if (!text.includes('{')) errorKeys.set(text, key)
}
const trusted = new WeakSet()
export function localizedError(message) {
  const error = new Error(message)
  trusted.add(error)
  return error
}
export function errorText(error) {
  if (trusted.has(error)) return error.message
  const message = error?.message
  if (errorKeys.has(message)) return t(errorKeys.get(message))
  if (error?.name === 'NotAllowedError') return t('denied')
  if (error?.name === 'TimeoutError') return t('timeout')
  if (/^服务错误 \d{3}$/.test(message)) return t('serverError', { status: message.slice(-3) })
  if (/^已确认导入 \d+ 条，当前条目状态未知。请同步后重新预览。$/.test(message))
    return t('importInterrupted', { count: message.match(/\d+/)[0] })
  if (/^已收到 \d+ 条写入确认，恢复未能完整核验。请同步后重新预览备份。$/.test(message))
    return t('restoreInterrupted', { count: message.match(/\d+/)[0] })
  if (error?.name === 'TypeError' && /fetch|network|load failed/i.test(message)) return t('network')
  if (error?.name === 'TypeError' && /invalid url|invalid base|valid url/i.test(message))
    return t('invalidURL')
  return t('failed')
}
