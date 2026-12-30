import test from 'node:test'
import assert from 'node:assert/strict'
import { setLocale } from '../ui/i18n.js'
import { largeType, clearLargeType } from '../ui/large-type.js'

// Minimal local DOM. Native focus trapping and visuals need browser coverage.
class Element extends EventTarget {
  children = []
  attrs = {}
  text = ''
  constructor(tag) {
    super()
    this.tag = tag
  }
  setAttribute(key, value) { this.attrs[key] = value }
  append(...nodes) {
    this.children.push(...nodes)
    for (const node of nodes) node.parent = this
  }
  replaceChildren() {
    for (const node of this.children) node.parent = null
    this.children = []
  }
  remove() {
    if (!this.parent) return
    this.parent.children = this.parent.children.filter((node) => node !== this)
    this.parent = null
  }
  get firstElementChild() { return this.children.at(0) }
  get lastElementChild() { return this.children.at(-1) }
  get textContent() { return this.text + this.children.map((c) => c.textContent).join('') }
  set textContent(value) {
    this.replaceChildren()
    this.text = value
  }
  focus() { document.activeElement = this }
  showModal() { this.open = true }
  close() {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')) }
}

function fixture(t) {
  // Keep setLocale isolated from both real user settings and Node's storage shim.
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: { setItem() {}, removeItem() {} },
  })
  const doc = new EventTarget()
  doc.body = new Element('body')
  doc.createElement = (tag) => new Element(tag)
  globalThis.document = doc
  globalThis.window = new EventTarget()
  t.after(() => {
    clearLargeType()
    delete globalThis.document
    delete globalThis.window
    setLocale('')
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage)
    else delete globalThis.localStorage
  })
  setLocale('en')
  return doc.body
}

test('extended grapheme clusters, localized digit markers, invisible characters and no HTML insertion', (t) => {
  const body = fixture(t)
  const segments = ['a\u0301', '👩‍👩‍👧‍👧', '🇯🇵', '４', '٢', ' ', '\t', '\r\n', '\u202e', '<', '&']
  largeType('<test>', segments.join(''))
  const dialog = body.firstElementChild
  const [header, hint, grid] = dialog.children
  assert.equal(dialog.tag, 'dialog')
  assert.equal(dialog.open, true)
  assert.equal(dialog.attrs['aria-describedby'], hint.id)
  assert.equal(dialog.attrs.translate, 'no')
  assert.equal(header.firstElementChild.textContent, '<test>')
  assert.equal(header.lastElementChild.autofocus, true)
  assert.equal(grid.tag, 'ol')
  assert.equal(grid.dir, 'ltr')
  assert.equal(grid.children.length, segments.length)
  assert.deepEqual(grid.children.map((c) => c.firstElementChild.textContent),
    [...segments.slice(0, 5), '␠', '⇥', '↵', 'U+202E', '<', '&'])
  for (const [i, cell] of grid.children.entries()) {
    assert.equal(cell.lastElementChild.textContent, String(i + 1))
    assert.equal(cell.className.includes('largeTypeDigit'), i === 3 || i === 4)
    assert.equal(cell.firstElementChild.tag, 'bdi')
    assert.equal(cell.firstElementChild.children.length, 0)
  }
})

test('paging never splits a character, clears old glyphs and keeps absolute positions', (t) => {
  const body = fixture(t)
  largeType('label', 'A'.repeat(31) + '👨‍👦' + 'e\u0301')
  const dialog = body.firstElementChild
  const grid = dialog.children[2]
  const last = grid.lastElementChild.firstElementChild
  assert.equal(last.textContent, '👨‍👦')
  assert.equal(dialog.lastElementChild.firstElementChild.disabled, true)
  dialog.lastElementChild.lastElementChild.click()
  assert.equal(last.textContent, '')
  assert.equal(grid.children.length, 1)
  assert.equal(grid.firstElementChild.firstElementChild.textContent, 'e\u0301')
  assert.equal(grid.firstElementChild.lastElementChild.textContent, '33')
  assert.equal(dialog.lastElementChild.lastElementChild.disabled, true)
  assert.equal(document.activeElement, dialog.lastElementChild.firstElementChild)
  dialog.lastElementChild.firstElementChild.click()
  assert.equal(grid.firstElementChild.lastElementChild.textContent, '1')
  assert.equal(document.activeElement, dialog.lastElementChild.lastElementChild)
})

test('blur, page transitions, Escape, close, explicit lock and timeout wipe text synchronously', (t) => {
  const body = fixture(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const dismiss of [
    () => window.dispatchEvent(new Event('blur')),
    () => window.dispatchEvent(new Event('pagehide')),
    () => document.dispatchEvent(new Event('visibilitychange')),
    () => document.dispatchEvent(new Event('freeze')),
    (d) => d.dispatchEvent(new Event('cancel')),
    (d) => d.close(),
    (d) => d.firstElementChild.lastElementChild.click(),
    () => clearLargeType(),
    () => t.mock.timers.tick(30000),
  ]) {
    largeType('private label', 'synthetic')
    const dialog = body.firstElementChild
    const heading = dialog.firstElementChild.firstElementChild
    const glyph = dialog.children[2].firstElementChild.firstElementChild
    assert.equal(glyph.textContent, 's')
    dismiss(dialog)
    assert.equal(body.children.length, 0)
    assert.equal(dialog.textContent, '')
    assert.equal(heading.textContent, '')
    assert.equal(glyph.textContent, '')
    clearLargeType()
  }
})

test('localized singleton cannot reappear after replacement, a stale timer or a hidden launch', (t) => {
  const body = fixture(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  setLocale('zh-CN')
  largeType('test', '1')
  const previous = body.firstElementChild
  assert.equal(previous.attrs['aria-label'], '放大显示')
  t.mock.timers.tick(1000)
  setLocale('ja')
  largeType('test', '2')
  assert.equal(previous.textContent, '')
  previous.dispatchEvent(new Event('close'))
  t.mock.timers.tick(29000)
  assert.equal(body.children.length, 1)
  assert.equal(body.firstElementChild.attrs['aria-label'], '拡大表示')
  t.mock.timers.tick(1000)
  assert.equal(body.children.length, 0)
  document.hidden = true
  largeType('test', '3')
  assert.equal(body.children.length, 0)
})

test('fail closed for unsupported Unicode segmentation and modal startup failures', (t) => {
  const body = fixture(t)
  const original = Intl.Segmenter
  t.after(() => { Intl.Segmenter = original })
  Intl.Segmenter = undefined
  largeType('test', '👨‍👦')
  assert.ok(!body.textContent.includes('👨'))
  assert.equal(body.firstElementChild.children[2].children.length, 0)
  largeType('test', 'ASCII')
  assert.equal(body.firstElementChild.children[2].children.length, 5)
  t.mock.method(Element.prototype, 'showModal', () => { throw Error('test failure') })
  largeType('test', 'ASCII')
  assert.equal(body.children.length, 0)
})
