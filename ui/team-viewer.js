// Run synchronously in <head>. Only the client module handles transport and decryption.
;(() => {
  'use strict'
  let fragment = location.hash
  function stripLink() {
    try {
      history.replaceState(null, '', location.pathname)
      return !location.hash && !location.search
    } catch {
      fragment = ''
      location.replace(location.pathname)
      return false
    }
  }
  if (!stripLink()) return
  function acceptable(hash) {
    return window.top === window && window.isSecureContext && hash.startsWith('#v1.') && hash.length <= 200
  }
  if (!acceptable(fragment)) fragment = ''

  const messages = {
    en: {
      languages: 'Language', preview: 'Team preview · Test data only',
      ready: 'View shared items', readyText: 'Check the server address before connecting. You choose which item to open.',
      server: 'Server', connect: 'Connect', loading: 'Connecting…', invalid: 'Link unavailable',
      invalidText: 'Open the complete link from your team in a secure browser window.',
      ended: 'Disconnected', endedText: 'This page has been cleared. Open the original link again to reconnect.',
      failed: 'Could not connect', failedText: 'Check your connection and reopen the original link. If access has changed, ask for a new link.',
      listing: 'Shared with you', disconnect: 'Disconnect', empty: 'No items are shared with you.',
      hint: 'Open one item at a time. Its values disappear after 30 seconds.',
      open: 'View', loadingItem: 'Opening…', hide: 'Hide now', seconds: (n) => 'Hides in ' + n + ' s',
      unavailable: 'Item unavailable. It may have changed, or your access may have ended.',
      privacy: 'Switching windows disconnects this page. Keep your original link private.',
    },
    'zh-CN': {
      languages: '语言', preview: '团队预览 · 仅限测试数据',
      ready: '查看团队共享的条目', readyText: '请先核对服务器地址。连接后，由你选择要打开的条目。',
      server: '服务器', connect: '连接', loading: '正在连接…', invalid: '链接不可用',
      invalidText: '请在安全的浏览器窗口中打开团队发来的完整链接。',
      ended: '已断开连接', endedText: '本页内容已清除。请重新打开原链接以连接。',
      failed: '无法连接', failedText: '请检查网络并重新打开原链接。如果权限已变更，请申请新链接。',
      listing: '共享给我的条目', disconnect: '断开连接', empty: '暂时没有共享给你的条目。',
      hint: '每次只能查看一个条目，字段值会在 30 秒后隐藏。',
      open: '查看', loadingItem: '正在打开…', hide: '立即隐藏', seconds: (n) => n + ' 秒后隐藏',
      unavailable: '无法打开此条目。条目可能已更新，或你的访问权限已失效。',
      privacy: '切换窗口会自动断开连接。请妥善保管原链接。',
    },
    ja: {
      languages: '言語', preview: 'チームプレビュー · テストデータ専用',
      ready: '共有された項目を見る', readyText: '接続前にサーバーのアドレスを確認してください。接続後に開く項目を選べます。',
      server: 'サーバー', connect: '接続する', loading: '接続中…', invalid: 'リンクが無効です',
      invalidText: '安全なブラウザーでチームから届いた完全なリンクを開いてください。',
      ended: '切断しました', endedText: '表示内容を消去しました。再接続するには元のリンクを開いてください。',
      failed: '接続できません', failedText: '通信状態を確認し、元のリンクを開き直してください。権限が変更された場合は新しいリンクを依頼してください。',
      listing: '共有された項目', disconnect: '切断する', empty: '共有された項目はありません。',
      hint: '一度に表示できる項目は 1 件です。値は 30 秒後に非表示になります。',
      open: '表示', loadingItem: '読込中…', hide: '今すぐ隠す', seconds: (n) => 'あと ' + n + ' 秒で非表示',
      unavailable: '項目が更新されたか、アクセス権が失効した可能性があります。',
      privacy: 'ウィンドウを切り替えると接続が切れます。元のリンクは大切に保管してください。',
    },
  }

  const $ = (id) => document.getElementById(id)
  function node(tag, text, cls) {
    const el = document.createElement(tag)
    if (text !== undefined) el.textContent = text
    if (cls) el.className = cls
    return el
  }
  let language = /^zh/i.test(navigator.language) ? 'zh-CN' : /^ja/i.test(navigator.language) ? 'ja' : 'en'
  let words = messages[language]
  let state = fragment ? 'ready' : 'invalid'
  let credentials = null, api = null, resources = [], current = null
  let revision = 0, mounted = false

  function clearItem() {
    revision++
    if (!current) return
    clearTimeout(current.deadline)
    clearInterval(current.interval)
    for (const field of current.panel.querySelectorAll('dt,dd')) field.textContent = ''
    current.panel.replaceChildren()
    current.panel.remove()
    current.button.disabled = false
    current.button.textContent = words.open
    current.button.setAttribute('aria-expanded', 'false')
    current = null
  }

  function end(reason = 'ended') {
    fragment = ''
    credentials = api = null
    resources = []
    state = reason
    clearItem()
    if (mounted) render()
  }

  // Register before DOMContentLoaded so a backgrounded link cannot reconnect
  // on return. A newer request or a closed session invalidates all earlier reads.
  function leave() {
    if (fragment || credentials || state === 'loading') end()
  }
  window.addEventListener('blur', leave)
  window.addEventListener('pagehide', leave)
  window.addEventListener('hashchange', () => {
    // Opening the original link in the same tab can be a fragment navigation.
    const next = location.hash
    const stripped = stripLink()
    leave()
    if (stripped && acceptable(next) && !document.hidden) {
      fragment = next
      state = 'ready'
      if (mounted) render()
    }
  })
  document.addEventListener('visibilitychange', () => { if (document.hidden) leave() })
  document.addEventListener('freeze', leave)
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    if (current) {
      const { button } = current
      clearItem()
      button.focus()
    } else leave()
  })

  function valid(turn) {
    return revision === turn && !document.hidden
  }

  function safeText(text) {
    return typeof text === 'string' && text.length && !text.includes(credentials.token) &&
      !text.includes(credentials.secret)
  }

  async function connect(event) {
    if (!event.isTrusted || state !== 'ready' || !fragment || document.hidden) return
    state = 'loading'
    const turn = ++revision
    render()
    try {
      const client = await import('./team-client.js')
      if (!valid(turn)) return
      api = client
      credentials = api.parseMemberLink(fragment)
      fragment = ''
      if (!credentials) return end('invalid')
      const list = await api.memberResources(location.origin, credentials)
      if (!valid(turn)) return
      if (!Array.isArray(list) || !list.every((r) =>
        [r.id, r.vaultId, r.environment, r.version].every(safeText))) return end('failed')
      resources = list
      state = 'connected'
      render()
      $('listing').focus()
    } catch {
      if (valid(turn)) end('failed')
    }
  }

  async function read(event, index) {
    const button = event.currentTarget
    if (!event.isTrusted || state !== 'connected' || !button.isConnected || document.hidden) return
    if (current?.button === button) return clearItem()
    clearItem()
    const turn = revision
    $('status').textContent = ''
    const panel = node('div', undefined, 'reveal')
    current = { panel, button }
    button.disabled = true
    button.textContent = words.loadingItem
    try {
      const pairs = await api.memberRead(location.origin, credentials, resources[index])
      if (!valid(turn)) return
      if (!Array.isArray(pairs) || !pairs.length || !pairs.every((pair) =>
        Array.isArray(pair) && pair.length === 2 && pair.every(safeText))) throw Error()
      const head = node('div', undefined, 'revealHead')
      const clock = node('span', words.seconds(30))
      const hide = node('button', words.hide)
      hide.type = 'button'
      hide.onclick = () => {
        if (!valid(turn)) return
        clearItem()
        button.focus()
      }
      head.append(clock, hide)
      const fields = node('dl')
      for (const [name, value] of pairs) {
        const term = node('dt', name)
        const description = node('dd', value)
        term.dir = description.dir = 'auto'
        fields.append(term, description)
      }
      panel.append(head, fields)
      button.closest('li').append(panel)
      button.setAttribute('aria-expanded', 'true')
      button.textContent = words.hide
      button.disabled = false
      const expires = Date.now() + 30000
      current.deadline = setTimeout(() => { if (valid(turn)) clearItem() }, 30000)
      current.interval = setInterval(() => {
        if (!valid(turn)) return
        const left = Math.ceil((expires - Date.now()) / 1000)
        if (left <= 0) clearItem()
        else clock.textContent = words.seconds(left)
      }, 1000)
      hide.focus()
    } catch {
      if (!valid(turn)) return
      clearItem()
      $('status').textContent = words.unavailable
    }
  }

  function render() {
    document.documentElement.lang = language
    $('languages').setAttribute('aria-label', words.languages)
    for (const button of $('languages').children)
      button.setAttribute('aria-pressed', String(button.lang === language))
    for (const el of document.querySelectorAll('[data-copy]')) el.textContent = words[el.dataset.copy]
    $('resources').replaceChildren()
    $('status').textContent = ''
    const connected = state === 'connected'
    $('welcome').hidden = connected
    $('access').hidden = !connected
    if (!connected) {
      const key = state === 'loading' ? 'ready' : state
      $('headline').textContent = words[key]
      $('description').textContent = words[key + 'Text']
      $('connect').hidden = !['ready', 'loading'].includes(state)
      $('cancel').hidden = state !== 'loading'
      $('connect').disabled = state !== 'ready'
      $('connect').textContent = state === 'loading' ? words.loading : words.connect
      return
    }
    if (!resources.length) $('status').textContent = words.empty
    resources.forEach((resource, index) => {
      const row = node('li')
      const summary = node('div', undefined, 'summary')
      const info = node('div')
      info.id = 'summary-' + index
      info.append(node('bdi', resource.vaultId + ' / ' + resource.environment),
        node('small', resource.id))
      const button = node('button', words.open)
      button.type = 'button'
      button.setAttribute('aria-expanded', 'false')
      button.setAttribute('aria-describedby', info.id)
      button.onclick = (event) => read(event, index)
      summary.append(info, button)
      row.append(summary)
      $('resources').append(row)
    })
  }

  document.addEventListener('DOMContentLoaded', () => {
    mounted = true
    $('origin').textContent = location.origin
    $('connect').onclick = connect
    $('cancel').onclick = $('disconnect').onclick = () => end()
    for (const button of $('languages').children) {
      button.onclick = () => {
        if (state === 'connected') clearItem()
        language = button.lang
        words = messages[language]
        render()
      }
    }
    if (document.hidden) leave()
    render()
    document.querySelector('main').hidden = false
  }, { once: true })
})()
