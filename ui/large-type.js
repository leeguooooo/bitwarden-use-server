import { locale } from './i18n.js'

const copy = {
  'zh-CN': {
    title: '放大显示', close: '关闭', previous: '上一页', next: '下一页',
    hint: '每格下方是位置。30 秒后或切换窗口时自动关闭。',
    digit: '数字', character: '字符', space: '空格', tab: '制表符', newline: '换行',
    unsupported: '当前浏览器无法安全拆分这些字符。',
  },
  en: {
    title: 'Large type', close: 'Close', previous: 'Previous', next: 'Next',
    hint: 'Positions appear below each character. Closes after 30 seconds or when you switch windows.',
    digit: 'Digit', character: 'Character', space: 'Space', tab: 'Tab', newline: 'Line break',
    unsupported: 'This browser cannot safely separate these characters.',
  },
  ja: {
    title: '拡大表示', close: '閉じる', previous: '前へ', next: '次へ',
    hint: '各文字の下に位置を表示します。30 秒後、または別のウィンドウに移ると閉じます。',
    digit: '数字', character: '文字', space: '空白', tab: 'タブ', newline: '改行',
    unsupported: 'このブラウザーでは文字を正しく区切れません。',
  },
}
const pageSize = 32
let active

function node(tag, className, text) {
  const el = document.createElement(tag)
  if (className) el.className = className
  if (text !== undefined) el.textContent = text
  return el
}

function cell(segment, index, strings) {
  const digit = /^\p{Decimal_Number}\p{Mark}*$/u.test(segment)
  let glyph = segment
  let kind = digit ? strings.digit : strings.character
  if (segment === ' ') [glyph, kind] = ['␠', strings.space]
  else if (segment === '\t') [glyph, kind] = ['⇥', strings.tab]
  else if (/^(?:\r\n?|\n)$/.test(segment)) [glyph, kind] = ['↵', strings.newline]
  else if (/^[\p{White_Space}\p{Control}\p{Format}]+$/u.test(segment))
    glyph = Array.from(segment, (c) => 'U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')).join(' ')
  const cls = digit ? ' largeTypeDigit' : glyph !== segment ? ' largeTypeSpace' : ''
  const li = node('li', 'largeTypeCell' + cls)
  const number = node('small', 'largeTypeIndex', String(index))
  number.setAttribute('aria-label', kind + ' ' + index)
  const symbol = node('bdi', 'largeTypeGlyph', glyph)
  if (kind !== strings.character && !digit) symbol.setAttribute('aria-label', kind)
  li.append(symbol, number)
  return li
}

function wipeGrid(grid) {
  for (const li of grid.children) li.firstElementChild.textContent = ''
  grid.replaceChildren()
}

export function clearLargeType() {
  if (!active) return
  const view = active
  active = null
  view.events.abort()
  clearTimeout(view.timer)
  view.segments = null
  view.value = ''
  view.heading.textContent = ''
  wipeGrid(view.grid)
  view.dialog.replaceChildren()
  if (view.dialog.open) view.dialog.close()
  view.dialog.remove()
}

function draw(view) {
  const { grid, strings, dialog, pages, segments, value } = view
  wipeGrid(grid)
  view.nav?.remove()
  view.nav = null
  const page = pages.length - 1
  if (!segments && /[^\x20-\x7e]/.test(value)) {
    view.hint.textContent = strings.unsupported
    return
  }
  let offset = pages[page]
  for (let i = 0; i < pageSize && offset < value.length; i++) {
    const glyph = segments ? segments.containing(offset).segment : value[offset]
    grid.append(cell(glyph, page * pageSize + i + 1, strings))
    offset += glyph.length
  }
  if (page === 0 && offset === value.length) return
  const nav = node('div', 'largeTypeNav')
  const previous = node('button', '', strings.previous)
  const next = node('button', '', strings.next)
  previous.type = next.type = 'button'
  previous.disabled = page === 0
  next.disabled = offset === value.length
  const range = node('span', '', (page * pageSize + 1) + '–' + (page * pageSize + grid.children.length))
  range.setAttribute('role', 'status')
  nav.append(previous, range, next)
  view.nav = nav
  dialog.append(nav)
  function turn(forward) {
    if (active !== view || view.nav !== nav) return
    if (forward) pages.push(offset)
    else pages.pop()
    draw(view)
    const preferred = forward ? view.nav.lastElementChild : view.nav.firstElementChild
    const alternate = forward ? view.nav.firstElementChild : view.nav.lastElementChild
    const target = preferred.disabled ? alternate : preferred
    target.focus()
  }
  previous.addEventListener('click', () => turn(false), { once: true })
  next.addEventListener('click', () => turn(true), { once: true })
}

// A modal owns a single temporary reference to the original value. Native
// dialog handles focus trapping and Escape. Never place the value in attributes.
export function largeType(label, value) {
  clearLargeType()
  if (document.hidden || typeof value !== 'string' || value.length === 0) return
  const strings = copy[locale] || copy.en
  const dialog = node('dialog', 'largeType')
  dialog.setAttribute('translate', 'no')
  dialog.setAttribute('aria-label', strings.title)
  dialog.setAttribute('aria-describedby', 'large-type-hint')
  const header = node('div', 'largeTypeHeader')
  const heading = node('h2', '', label || strings.title)
  heading.dir = 'auto'
  const close = node('button', '', strings.close)
  close.autofocus = true
  close.type = 'button'
  header.append(heading, close)
  const hint = node('p', 'largeTypeHint', strings.hint)
  hint.id = 'large-type-hint'
  const grid = node('ol', 'largeTypeGrid')
  grid.dir = 'ltr'
  grid.setAttribute('role', 'list')
  dialog.append(header, hint, grid)
  const events = new AbortController()
  const view = {
    dialog, heading, hint, grid, events, strings, value, pages: [0],
    segments: typeof Intl.Segmenter === 'function'
      ? new Intl.Segmenter(locale, { granularity: 'grapheme' }).segment(value) : null,
  }
  active = view
  try {
    const options = { signal: events.signal }
    close.addEventListener('click', clearLargeType, options)
    dialog.addEventListener('cancel', clearLargeType, options)
    dialog.addEventListener('close', clearLargeType, options)
    window.addEventListener('blur', clearLargeType, options)
    window.addEventListener('pagehide', clearLargeType, options)
    document.addEventListener('visibilitychange', clearLargeType, options)
    document.addEventListener('freeze', clearLargeType, options)
    view.timer = setTimeout(clearLargeType, 30000)
    draw(view)
    document.body.append(dialog)
    dialog.showModal()
  } catch {
    clearLargeType()
  }
}
