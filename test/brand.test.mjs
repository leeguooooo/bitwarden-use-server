import test from 'node:test'
import assert from 'node:assert/strict'
import { brandName, brandTitle } from '../ui/brand.js'
import { realpathSync } from 'node:fs'
test('brand follows the device locale and falls back to KeyTomo', () => {
  for (const lang of ['zh-CN', 'zh-Hant', 'zh_TW']) assert.equal(brandName(lang), '一串')
  assert.equal(brandName('ja-JP'), 'キートモ')
  for (const lang of ['en-US', 'fr', undefined]) assert.equal(brandName(lang), 'KeyTomo')
})
test('previous CLI names still use the same executable', () => {
  for (const name of ['bwu', 'keytuft'])
    assert.equal(realpathSync('bin/keytomo'), realpathSync('bin/' + name))
})

test('browser titles identify the product in each locale', () => {
  assert.match(brandTitle('en'), /KeyTomo · Password Manager/)
  assert.match(brandTitle('zh'), /一串 · KeyTomo 密码管理器/)
  assert.match(brandTitle('ja'), /キートモ · KeyTomo パスワードマネージャー/)
})
