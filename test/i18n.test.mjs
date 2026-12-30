import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { messages } from '../ui/messages.js'
import { locale, setLocale, resolveLocale, t, localize, errorText, localizedError } from '../ui/i18n.js'

test('locale follows explicit preference before device language; storage failure is non-fatal', () => {
  assert.equal(resolveLocale('ja', 'zh-CN'), 'ja')
  assert.equal(resolveLocale('invalid', 'zh-Hant'), 'zh-CN')
  assert.equal(resolveLocale(undefined, 'JA_jp'), 'ja')
  assert.equal(resolveLocale(null, 'fr'), 'en')
  let remembered
  globalThis.localStorage = {
    setItem(k, v) {
      assert.equal(k, 'keytomo.locale')
      remembered = v
    },
    removeItem() {
      remembered = undefined
    },
  }
  try {
    setLocale('ja')
    assert.equal(remembered, 'ja')
    assert.equal(locale, 'ja')
    setLocale('')
    assert.equal(remembered, undefined)
    globalThis.localStorage.setItem = () => {
      throw Error('storage denied')
    }
    setLocale('zh-CN')
    assert.equal(t('unlock'), '解锁')
  } finally {
    delete globalThis.localStorage
    setLocale('en')
  }
})

test('all three catalogs include every UI key with matching placeholders', () => {
  const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
  for (const [key, values] of Object.entries(messages)) {
    assert.equal(values.length, 3, key)
    for (const value of values) {
      assert.ok(value.trim(), key)
      assert.deepEqual(placeholders(value), placeholders(values[0]), key)
    }
  }
  const html = readFileSync(new URL('../ui/index.html', import.meta.url), 'utf8')
  for (const match of html.matchAll(/data-i18n(?:-[\w-]+)?="(\w+)"/g))
    assert.ok(Object.hasOwn(messages, match[1]), match[1])
  const app = readFileSync(new URL('../ui/app.js', import.meta.url), 'utf8')
  for (const match of app.matchAll(/\bt\(['"](\w+)['"]/g))
    assert.ok(Object.hasOwn(messages, match[1]), match[1])
  for (const f of ['messages', 'i18n', 'extras', 'storage', 'migration', 'import-csv', 'onepux']) {
    for (const path of ['../scripts/extension.mjs', '../ui/sw.js']) {
      assert.ok(readFileSync(new URL(path, import.meta.url), 'utf8').includes(f + '.js'))
    }
  }
})

test('only marked labels are localized; substitutions and custom labels are not interpreted', () => {
  const label = { dataset: { i18n: 'password' }, textContent: '密码' }
  const unmarked = { textContent: '密码' }
  setLocale('en')
  localize({ querySelectorAll: (selector) => (selector === '[data-i18n]' ? [label] : []) })
  assert.equal(label.textContent, 'Password')
  assert.equal(unmarked.textContent, '密码')
  const title = '密码 $& {label} <strong>Notes</strong>'
  assert.equal(t('copy', { label: title }), 'Copy ' + title)
  setLocale('ja')
  assert.equal(t('copy', { label: title }), title + 'をコピー')
})

test('guard recognizes application errors and suppresses arbitrary secret-bearing messages', () => {
  setLocale('en')
  assert.equal(errorText(Error('已锁定')), 'Vault locked.')
  assert.equal(errorText(Error('服务错误 503')), 'Server error 503')
  assert.equal(errorText(Error('需要动态验证码或恢复码')), t('mfaRequired'))
  assert.equal(
    errorText(Error('已确认导入 6 条，当前条目状态未知。请同步后重新预览。')),
    t('importInterrupted', { count: 6 }),
  )
  assert.equal(errorText(Error('https://example.invalid/?token=secret')), t('failed'))
  assert.equal(errorText(localizedError('Test message')), 'Test message')
  setLocale('ja')
  assert.equal(errorText(Error('Attachment exceeds 1 MiB')), t('largeAttachment'))
  assert.equal(errorText(Error('URI checksum mismatch')), t('badChecksum'))
})
