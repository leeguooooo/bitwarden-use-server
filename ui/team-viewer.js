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
      taskTitle: 'One-time tasks', taskLoad: 'View tasks', taskRefresh: 'Refresh status',
      taskHint: 'Request a preset action without seeing its secret or output. The owner must approve it on a trusted computer.',
      taskLoading: 'Checking tasks…', taskEmpty: 'No tasks assigned.', taskSending: 'Submitting request…',
      taskUnsupported: 'Tasks are unavailable on this server. Shared items above are unaffected.',
      taskError: 'Could not check tasks. Refresh status to try again.',
      taskUncertain: 'Submission unconfirmed. Do not resend. Refresh status to check what happened.',
      taskConflict: 'This task changed, expired, or was already requested. Refresh status.',
      taskSent: 'Request submitted. Waiting for the owner to approve it. Refresh status to check progress.',
      taskExpires: 'Expires', taskReview: 'Review request', taskCancel: 'Cancel', taskSubmit: 'Submit once',
      confirmTitle: 'Request this task?', taskWarning: 'You can request it only once. The owner still needs to approve it on a trusted computer.',
      states: {ready:'Available', requested:'Awaiting approval', claimed:'Claimed by owner',
        stopped:'Not started', succeeded:'Succeeded', failed:'Failed', canceled:'Canceled', expired:'Expired',
        invalid:'No longer valid', unknown:'Outcome unknown'},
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
      taskTitle: '一次性任务', taskLoad: '查看任务', taskRefresh: '刷新状态',
      taskHint: '你可以申请预设操作，无法查看密钥和执行输出。所有者还需在可信机器上批准执行。',
      taskLoading: '正在核对任务…', taskEmpty: '暂时没有分配给你的任务。', taskSending: '正在提交申请…',
      taskUnsupported: '当前服务不支持任务申请，仍可查看上方共享的条目。',
      taskError: '未能核对任务，请手动刷新状态。', taskUncertain: '申请结果未确认，请勿重复提交。请刷新状态核对。',
      taskConflict: '任务已变更、过期或已申请，请刷新状态。',
      taskSent: '已提交申请，等待所有者批准。请刷新状态查看进度。',
      taskExpires: '到期时间', taskReview: '核对申请', taskCancel: '取消', taskSubmit: '确认申请一次',
      confirmTitle: '申请这个任务？', taskWarning: '每个任务只能申请一次。执行前仍需所有者在可信机器上批准。',
      states: {ready:'可申请', requested:'等待批准', claimed:'所有者已领取',
        stopped:'未启动', succeeded:'执行成功', failed:'执行失败', canceled:'已取消', expired:'已过期',
        invalid:'已失效', unknown:'结果未知'},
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
      taskTitle: '一度限りのタスク', taskLoad: 'タスクを見る', taskRefresh: '状況を更新',
      taskHint: '秘密情報や出力を表示せず、設定済みの操作を申請できます。実行には所有者が信頼できる端末で承認する必要があります。',
      taskLoading: '確認中…', taskEmpty: '割り当てられたタスクはありません。', taskSending: '申請中…',
      taskUnsupported: 'このサーバーではタスクを利用できません。上の共有項目は引き続き表示できます。',
      taskError: 'タスクを確認できません。状況を更新してください。', taskUncertain: '申請結果を確認できません。再送せずに状況を更新してください。',
      taskConflict: '変更済み、期限切れ、または申請済みです。状況を更新してください。',
      taskSent: '申請しました。所有者の承認待ちです。状況を更新して進捗を確認できます。',
      taskExpires: '有効期限', taskReview: '申請内容を確認', taskCancel: 'キャンセル', taskSubmit: '一度だけ申請',
      confirmTitle: 'このタスクを申請しますか？', taskWarning: '申請は1回限りです。実行には所有者が信頼できる端末で承認する必要があります。',
      states: {ready:'申請可能', requested:'承認待ち', claimed:'所有者が受け取り済み',
        stopped:'未起動', succeeded:'成功', failed:'失敗', canceled:'キャンセル済み', expired:'期限切れ',
        invalid:'無効', unknown:'結果不明'},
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
  let taskTurn = 0, taskTimer, taskMessage = '', tasks = [], confirming = null
  const attempted = new Set()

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
    resetTasks()
    attempted.clear()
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
    if (confirming) {
      e.preventDefault()
      cancelTask()
      return
    }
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
    if (taskMessage === 'taskSending') return
    if (tasks.length || taskMessage === 'taskLoading') {
      resetTasks()
      renderTasks()
    }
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
    } catch (error) {
      if (!valid(turn)) return
      if (error?.status === 401 || error?.status === 403) return end()
      clearItem()
      $('status').textContent = words.unavailable
    }
  }

  function cancelTask() {
    confirming = null
    if (!mounted) return
    $('taskConfirm').close()
    $('taskSummary').textContent = ''
  }
  function resetTasks(message = '') {
    taskTurn++
    clearTimeout(taskTimer)
    cancelTask()
    tasks = []
    taskMessage = message
    if (mounted) {
      $('tasks').replaceChildren()
      $('taskStatus').textContent = ''
    }
  }
  function taskActive(turn) {
    return turn === taskTurn && state === 'connected' && credentials && !document.hidden
  }
  function describe(task) {
    const expiry = new Date(task.expiresAt).toLocaleString(language)
    return [task.vaultId + ' / ' + task.environment, task.resourceId,
      words.taskExpires + ' · ' + expiry]
  }
  function renderTasks() {
    clearTimeout(taskTimer)
    const enabled = state === 'connected' && api?.memberTasks && api?.requestMemberTask
    $('taskPanel').hidden = !enabled
    if (!enabled) return
    const turn = taskTurn
    const now = Date.now()
    const busy = taskMessage === 'taskLoading' || taskMessage === 'taskSending'
    $('loadTasks').disabled = busy
    $('loadTasks').textContent = taskMessage || tasks.length ? words.taskRefresh : words.taskLoad
    $('taskStatus').textContent = taskMessage ? words[taskMessage] : ''
    $('tasks').replaceChildren()
    let deadline = Infinity
    tasks = tasks.map((task, index) => {
      const expired = task.expiresAt <= now
      // Completion and uncertain outcomes must remain distinguishable from
      // an unclaimed request that simply passed its deadline.
      let label = task.state
      if (expired && ['ready','requested'].includes(label)) label = 'expired'
      else if (label === 'ready' && attempted.has(task.id)) label = 'unknown'
      const row = node('li')
      $('tasks').append(row)
      if (expired || !task.id || ['expired','invalid','canceled'].includes(label)) {
        if (confirming?.task === task) cancelTask()
        row.textContent = words.states[label]
        return {state:label}
      }
      deadline = Math.min(deadline, task.expiresAt)
      const info = node('div')
      info.id = 'task-' + index
      const header = node('div',undefined,'taskHeader')
      header.append(node('bdi',task.action),node('span',words.states[label],'tag'))
      info.append(header, ...describe(task).map(text=>node('small',text)))
      row.append(info)
      if (label === 'ready') {
        const review = node('button',words.taskReview)
        review.type = 'button'
        review.setAttribute('aria-describedby',info.id)
        review.onclick = event => {
          if (!event.isTrusted || !taskActive(turn) || !review.isConnected || attempted.has(task.id)) return
          if (task.expiresAt <= Date.now()) return renderTasks()
          clearItem()
          confirming = { task, turn }
          $('taskSummary').textContent = [task.action,...describe(task)].join('\n')
          $('taskConfirm').showModal()
        }
        row.append(review)
      }
      return task
    })
    if (Number.isFinite(deadline)) taskTimer = setTimeout(() => {
      if (taskActive(turn)) renderTasks()
    }, Math.min(2147483647,Math.max(1,deadline - Date.now())))
  }
  async function loadTasks(event) {
    if (!event.isTrusted || !taskActive(taskTurn) || !api.memberTasks || confirming ||
        taskMessage === 'taskSending' || taskMessage === 'taskLoading') return
    clearItem()
    resetTasks('taskLoading')
    renderTasks()
    const turn = taskTurn
    try {
      const result = await api.memberTasks(location.origin, credentials)
      if (!taskActive(turn)) return
      tasks = result
      taskMessage = tasks.length ? '' : 'taskEmpty'
    } catch (error) {
      if (!taskActive(turn)) return
      if (error?.status === 401 || error?.status === 403) return end()
      taskMessage = error?.status === 404 ? 'taskUnsupported' : 'taskError'
    }
    renderTasks()
  }
  async function submitTask(event) {
    if (!event.isTrusted || !confirming || !$('taskConfirm').open) return
    const { task, turn } = confirming
    if (!taskActive(turn) || attempted.has(task.id)) return cancelTask()
    if (task.expiresAt <= Date.now()) {
      cancelTask()
      return renderTasks()
    }
    attempted.add(task.id)
    resetTasks('taskSending')
    renderTasks()
    const pending = taskTurn
    try {
      await api.requestMemberTask(location.origin, credentials, task)
      if (!taskActive(pending)) return
      taskMessage = task.expiresAt <= Date.now() ? 'taskConflict' : 'taskSent'
    } catch (error) {
      if (!taskActive(pending)) return
      if (error?.status === 401 || error?.status === 403) return end()
      taskMessage = error?.status === 409 ? 'taskConflict' : 'taskUncertain'
    }
    renderTasks()
    $('loadTasks').focus()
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
    renderTasks()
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
    $('loadTasks').onclick = loadTasks
    $('taskCancel').onclick = cancelTask
    $('taskConfirm').oncancel = cancelTask
    $('taskSubmit').onclick = submitTask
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
