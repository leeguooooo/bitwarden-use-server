import { totp } from './totp.js'
let codeTimer
import { review } from './review.js'
import { createBackup, previewBackup, restoreBackup } from './backup.js'
let paused,
  filter = 'all',
  account = '',
  report = review([])
import { Vault } from './client.js'
import { password, search, matches, preview, migrate } from './tools.js'
const $ = (id) => document.getElementById(id)
const extension = location.protocol === 'chrome-extension:'
let activeTab
if (extension) document.documentElement.classList.add('popup')
const web =
  !extension && ['https:', 'http:'].includes(location.protocol) && location.hostname !== 'tauri.localhost'
$('server').value = web ? location.origin : localStorage.getItem('endpoint') || ''
$('server').readOnly = web
$('email').value = localStorage.getItem('email') || ''
let vault,
  items = [],
  current,
  page,
  timer,
  toast,
  creating = false,
  editing
function say(text) {
  const el = $('message')
  const parent = document.querySelector('dialog[open]') || document.body
  parent.append(el)
  el.textContent = text
  el.hidden = false
  clearTimeout(toast)
  toast = setTimeout(() => (el.hidden = true), 4000)
}
function guard(fn) {
  return async (event) => {
    event?.preventDefault()
    const button = event?.submitter || event?.currentTarget
    if (button) button.disabled = true
    try {
      await fn(event)
    } catch (e) {
      say(e.message)
    } finally {
      if (button) button.disabled = false
    }
  }
}
function el(tag, text, cls) {
  const n = document.createElement(tag)
  if (text != null) n.textContent = text
  if (cls) n.className = cls
  return n
}
function button(label, fn, cls) {
  const b = el('button', label, cls)
  b.onclick = guard(fn)
  return b
}
function ask(title, detail, action) {
  $('prompt').textContent = title
  $('explain').textContent = detail
  const v = vault
  $('yes').onclick = guard(async () => {
    if (v !== vault) return
    $('confirm').close()
    await action()
  })
  $('confirm').onclose = () => {
    $('yes').onclick = null
    $('folders').onchange = null
    $('mapLabel').hidden = true
    $('folders').checked = false
  }
  $('confirm').showModal()
}
$('no').onclick = () => $('confirm').close()
function resetTimer() {
  clearTimeout(timer)
  if (vault) timer = setTimeout(() => lock(true), 120000)
}
function lock(automatic = false) {
  clearTimeout(codeTimer)
  if (automatic === true && vault?.touchEnabled?.()) {
    vault.suspend()
    paused = vault
  } else {
    vault?.lock()
    paused?.lock()
    paused = null
  }
  $('resume').hidden = !paused
  $('description').textContent = $('network').textContent = ''
  $('archiveForm').reset()
  $('settings').hidden = true
  filter = 'all'
  report = review([])
  vault = current = editing = page = activeTab = null
  items = []
  for (const id of ['rows', 'detail', 'prompt', 'explain']) $(id).replaceChildren()
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close()
  $('edit').reset()
  $('count').textContent = ''
  $('query').value = $('file').value = $('pass').value = $('repeat').value = $('code').value = ''
  $('vault').hidden = $('lock').hidden = true
  $('auth').hidden = false
  $('message').hidden = true
  $('submit').disabled = false
  offlineOption()
}
for (const event of ['pointerdown', 'keydown']) document.addEventListener(event, resetTimer)
window.addEventListener('pagehide', lock)
document.addEventListener('visibilitychange', () => {
  if (document.hidden && vault) lock(true)
})
$('lock').onclick = lock
$('mode').onclick = () => {
  creating = !creating
  offlineOption()
  $('setupFields').hidden = !creating
  $('mode').textContent = creating ? '已有密码库' : '创建新密码库'
  $('submit').textContent = creating ? '创建并解锁' : '解锁'
  $('title').textContent = creating ? '初始化私人密码库' : '解锁密码库'
}
async function offlineOption() {
  const email = $('email').value.trim(),
    origin = $('server').value.trim()
  $('offline').hidden = true
  if (creating || !email || !origin) return
  try {
    const has = await new Vault(origin).hasOffline?.(email)
    if (!creating && email === $('email').value.trim() && origin === $('server').value.trim())
      $('offline').hidden = !has
  } catch {}
}
for (const id of ['email', 'server']) $(id).addEventListener('input', offlineOption)
offlineOption()
// Never change an in-progress form when a slow status request completes.
if (web) {
  const lockedForm = $('auth')
  let touched = false
  for (const name of ['input', 'click'])
    lockedForm.addEventListener(
      name,
      () => {
        touched = true
      },
      { once: true },
    )
  new Vault(location.origin)
    .request('/v1/info')
    .then((info) => {
      if (
        info.registration === true &&
        !creating &&
        !touched &&
        !vault &&
        lockedForm.matches(':not([hidden])')
      )
        $('mode').click()
    })
    .catch(() => {})
}
$('auth').onsubmit = guard(async (event) => {
  const v = new Vault($('server').value.trim()),
    email = $('email').value.trim(),
    pass = $('pass').value
  if (creating && (!$('code').value || pass !== $('repeat').value))
    throw Error('检查初始化码和两次输入的主密码')
  paused?.lock()
  paused = null
  $('resume').hidden = true
  vault?.lock()
  vault = v
  resetTimer()
  if (creating) {
    await v.setup(email, pass, $('code').value.trim())
    if (v !== vault) return
    $('mode').click()
  }
  $('pass').value = $('repeat').value = $('code').value = ''
  if (v !== vault) return
  if (event.submitter === $('offline') && !creating) await v.unlockOffline(email, pass)
  else await v.unlock(email, pass)
  if (v !== vault) return
  localStorage.setItem('endpoint', v.origin)
  localStorage.setItem('email', email)
  account = email
  await enter()
})
$('resume').onclick = guard(async () => {
  const v = paused
  if (!v || $('server').value.trim() !== v.origin || account !== $('email').value.trim())
    throw Error('请使用原来的服务和邮箱')
  await v.resume(account)
  if (v !== paused || document.hidden) {
    v.lock()
    return
  }
  vault = v
  paused = null
  $('pass').value = ''
  await enter()
})
async function enter() {
  resetTimer()
  $('auth').hidden = true
  $('lock').hidden = $('vault').hidden = $('settings').hidden = false
  for (const id of ['import', 'add', 'refresh', 'restore']) $(id).hidden = !!vault.offline
  $('query').focus()
  await refresh()
}
async function refresh() {
  const v = vault
  const data = await v.list()
  if (v !== vault) return
  items = data
  report = review(items)
  $('network').textContent = v.offline
    ? '离线只读 · ' + new Date(v.cachedAt).toLocaleString()
    : v.cacheError || ''
  $('network').hidden = !$('network').textContent
  if (extension) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (v !== vault) return
    activeTab = tab
    page = tab?.url
  }
  render()
}
$('connect').onclick = () =>
  ask(
    '连接 Bitwarden 客户端',
    '在官方应用选择自托管，填入 ' +
      vault.origin +
      ' 后登录。现有 bwu 请先选择独立 RBW_PROFILE，再设置 base_url 和 email。',
    () => navigator.clipboard.writeText(vault.origin),
  )
$('connect').addEventListener('click', () => {
  $('yes').textContent = '复制服务地址'
})
$('confirm').addEventListener('close', () => {
  $('yes').textContent = '确认'
})
$('refresh').onclick = guard(refresh)
$('query').oninput = () => render()
const filters = [...document.querySelectorAll('[data-filter]')]
for (const btn of filters)
  btn.onclick = () => {
    filter = btn.dataset.filter
    render()
  }
function render() {
  for (const btn of filters) btn.setAttribute('aria-pressed', String(btn.dataset.filter === filter))
  const query = $('query').value
  const results = search(items, query, page).filter(
    (i) => filter === 'all' || (filter === 'favorite' ? i.favorite : report[filter].has(i.id)),
  )
  $('count').textContent = extension
    ? '本站 ' + results.filter((i) => matches(i, page)).length + ' · 共 ' + results.length + ' 条'
    : results.length + ' 条记录'
  const rows = $('rows')
  rows.replaceChildren()
  if (!results.length) rows.append(el('p', items.length ? '没有匹配项' : '从新建或导入开始'))
  for (const item of results) {
    const row = button('', () => show(item), 'row')
    const label = el('span', item.name)
    label.append(el('small', item.login?.username || '私人条目'))
    row.append(el('i', item.name[0].toUpperCase()), label)
    if (matches(item, page)) row.append(el('small', '本站'))
    row.dataset.id = item.id
    rows.append(row)
  }
  show(results[0], false)
}
async function fill(event, item) {
  const v = vault,
    tab = activeTab
  if (!event?.isTrusted || !v || !extension) return
  const { fillLogin } = await import('./extension.js')
  await fillLogin(
    chrome,
    tab,
    item,
    () => v === vault && item === current && tab === activeTab && !document.hidden,
  )
  window.close()
}
function show(item, selected = true) {
  clearTimeout(codeTimer)
  const box = $('detail')
  box.replaceChildren()
  current = item
  box.parentElement.classList.toggle('selected', selected && !!item)
  if (!item) return
  for (const row of $('rows').children) row.classList.toggle('active', row.dataset.id === item.id)
  box.append(
    button('‹ 返回', () => show(item, false), 'back'),
    el('h2', item.name),
  )
  if (extension && matches(item, page) && item.login?.password) {
    const target = el('p', new URL(page).origin)
    target.dir = 'ltr'
    box.append(
      target,
      button('填入此账号', (event) => fill(event, item), 'primary'),
    )
  }
  function field(label, value, hidden = false) {
    if (!value) return
    const block = el('div', null, 'field'),
      val = el('div', hidden ? '••••••••••' : value)
    block.append(
      el('small', label),
      val,
      button('复制', async () => {
        await navigator.clipboard.writeText(value)
        say('已复制到系统剪贴板')
      }),
    )
    if (hidden)
      block.append(
        button('显示 / 隐藏', () => (val.textContent = val.textContent === value ? '••••••••••' : value)),
      )
    box.append(block)
  }
  field('账号', item.login?.username)
  field('密码', item.login?.password, true)
  if (item.login?.totp) {
    const result = el('span')
    const otp = el('div', null, 'bar')
    const read = async () => {
      const { code, expires } = await totp(item.login.totp)
      if (!otp.isConnected || current !== item) return
      const left = Math.ceil((expires - Date.now()) / 1000)
      result.textContent = code + ' · ' + Math.max(0, left) + ' 秒'
      codeTimer = setTimeout(() => {
        if (left > 1) read().catch(() => {})
        else result.textContent = '已过期'
      }, 1000)
    }
    otp.append(
      button('查看动态验证码', async () => {
        clearTimeout(codeTimer)
        await read()
      }),
      result,
      button('复制验证码', async () => {
        const { code } = await totp(item.login.totp)
        if (otp.isConnected && current === item) {
          await navigator.clipboard.writeText(code)
          say('已复制动态验证码')
        }
      }),
    )
    box.append(otp)
  }
  for (const u of item.login?.uris || []) field('网址', u.uri)
  field('备注', item.notes, true)
  for (const f of item.fields || []) field(f.name || '自定义字段', f.value, true)
  const labels = {
    number: '卡号',
    brand: '品牌',
    cardholderName: '持卡人',
    expMonth: '有效月',
    expYear: '有效年',
    code: '安全码',
    firstName: '名字',
    lastName: '姓氏',
    phone: '电话',
    email: '邮箱',
    address1: '地址',
    privateKey: '私钥',
    publicKey: '公钥',
    keyFingerprint: '指纹',
  }
  for (const [k, value] of Object.entries(item.card || item.identity || item.sshKey || {}))
    field(labels[k] || k, value, true)
  if (report.reused.has(item.id)) box.append(el('p', '这个密码也用于其他条目。请为每个账号设置不同的密码。'))
  if (vault.offline) return
  const actions = el('div', null, 'bar')
  actions.append(
    button(item.favorite ? '取消收藏' : '收藏此条', async () => {
      const v = vault
      await v.save({ ...item, favorite: !item.favorite })
      if (v === vault) await refresh()
    }),
  )
  if (item.type === 1) actions.append(button('编辑', () => edit(item)))
  actions.append(
    button('删除', () =>
      ask('永久删除该条目？', '无法撤销。', async () => {
        await vault.remove(item)
        await refresh()
      }),
    ),
  )
  box.append(actions)
}
function edit(item) {
  editing = item
  $('name').value = item?.name || ''
  $('uri').value = item?.login?.uris?.[0]?.uri || ''
  $('user').value = item?.login?.username || ''
  $('secret').value = item?.login?.password || ''
  $('otp').value = item?.login?.totp || ''
  $('notes').value = item?.notes || ''
  $('editor').showModal()
}
$('add').onclick = () => edit(null)
$('gen').onclick = () => {
  $('secret').value = password()
  $('secret').type = 'text'
}
$('cancel').onclick = () => $('editor').close()
$('editor').onclose = () => {
  $('secret').type = 'password'
  $('edit').reset()
  editing = null
}
$('edit').onsubmit = guard(async () => {
  const item = structuredClone(editing || { type: 1, login: {} })
  item.name = $('name').value
  item.notes = $('notes').value || null
  item.login ??= {}
  item.login.username = $('user').value
  item.login.password = $('secret').value
  if ($('otp').value !== (item.login.totp || '')) {
    item.login.totp = $('otp').value.trim() || null
    if (item.login.totp) await totp(item.login.totp)
  }
  const uri = $('uri').value
  if (uri !== (item.login.uris?.[0]?.uri || ''))
    item.login.uris = [...(uri ? [{ uri, match: 1 }] : []), ...(item.login.uris || []).slice(1)]
  if (!vault || !$('editor').open) return
  await vault.save(item)
  $('editor').close()
  await refresh()
})
$('import').onclick = () => $('file').click()
$('file').onchange = guard(async () => {
  const v = vault,
    file = $('file').files[0]
  $('file').value = ''
  if (!file) return
  if (file.size > 20000000) throw Error('文件超过 20 MB')
  const raw = await file.text()
  if (v !== vault) return
  let json
  try {
    json = JSON.parse(raw)
  } catch {
    throw Error('JSON 格式无效')
  }
  let plan = preview(json, items)
  const labels = {
    invalid: '格式不支持',
    shared: '组织条目',
    deleted: '已删除',
    reprompt: '需重新验证',
    attachment: '附件',
    passkey: '通行密钥',
    folder: '文件夹',
    unknown: '未知字段',
    fieldConflict: '字段重名',
  }
  const update = () => {
    $('prompt').textContent = '导入 ' + plan.items.length + ' 条？'
    const reasons = Object.entries(plan.reasons)
      .map(([key, n]) => (labels[key] || key) + ' ' + n)
      .join('、')
    $('explain').textContent =
      '重复 ' +
      plan.duplicates +
      ' 条，跳过 ' +
      plan.unsupported +
      ' 条。' +
      (reasons ? reasons + '。' : '') +
      '映射文件夹 ' +
      plan.mappedFolders +
      ' 条。原文件不会上传。'
  }
  ask('', '', async () => {
    try {
      say('已导入 ' + (await migrate(v, plan)) + ' 条')
    } finally {
      if (v === vault) await refresh()
    }
  })
  $('mapLabel').hidden = !plan.reasons.folder
  $('folders').onchange = () => {
    plan = preview(json, items, { folderMode: $('folders').checked ? 'field' : 'skip' })
    update()
  }
  update()
})
document.addEventListener('keydown', (e) => {
  if ($('vault').hidden || document.querySelector('dialog[open]')) return
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
    e.preventDefault()
    $('query').select()
  }
  if (e.key === 'Escape') lock()
  if (['ArrowDown', 'ArrowUp'].includes(e.key) && e.target === $('query')) {
    e.preventDefault()
    const rows = [...$('rows').querySelectorAll('.row')]
    const index = rows.findIndex((row) => row.classList.contains('active'))
    const row = rows[index + (e.key === 'ArrowDown' ? 1 : -1)]
    if (row) {
      show(
        items.find((i) => i.id === row.dataset.id),
        false,
      )
      row.scrollIntoView({ block: 'nearest' })
    }
  }
  if (e.key === 'Enter' && e.target === $('query') && current) show(current)
})

$('settings').onclick = guard(async () => {
  const v = vault,
    enabled = await v.hasOffline?.(account)
  if (v !== vault) return
  $('description').textContent = account + ' · ' + v.origin
  $('cache').textContent = enabled ? '删除离线快照' : '开启离线查看'
  $('touch').hidden = !Vault.touchSupported?.() || v.offline || v.touchEnabled?.()
  $('export').hidden = (!web && !extension) || !!v.offline
  $('preferences').showModal()
})
$('dismiss').onclick = () => $('preferences').close()
$('touch').onclick = guard(async () => {
  const v = vault
  await v.enableTouch(account)
  if (v !== vault) return
  $('preferences').close()
  say('已启用。自动锁定后可用 Touch ID，手动锁定将结束本次会话。')
})
$('cache').onclick = guard(async () => {
  const v = vault,
    wasOffline = v.offline
  const enabled = await v.hasOffline(account)
  if (v !== vault) return
  if (enabled) await v.disableOffline(account)
  else {
    if (web) {
      if (!navigator.serviceWorker) throw Error('此浏览器不支持离线打开')
      const reg = await navigator.serviceWorker.register('/sw.js')
      const installing = reg.installing
      if (installing)
        await new Promise((resolve, reject) => {
          const changed = () => {
            if (['activated', 'installed'].includes(installing.state)) resolve()
            if (installing.state === 'redundant') reject(Error('无法保存离线页面'))
          }
          installing.addEventListener('statechange', changed)
          changed()
        })
      if (!reg.active && !reg.waiting) throw Error('离线页面未就绪')
    }
    if (v !== vault) return
    await v.enableOffline()
  }
  if (v !== vault) return
  $('preferences').close()
  if (wasOffline) lock()
  else await refresh()
  say(enabled ? '离线快照已删除' : '已保存只读加密快照')
})
for (const mode of ['export', 'restore'])
  $(mode).onclick = () => {
    const restoring = mode === 'restore'
    $('preferences').close()
    $('archiveForm').reset()
    $('archiveTitle').textContent = restoring ? '恢复密码库条目' : '创建加密备份'
    $('archiveSubmit').textContent = restoring ? '预览恢复' : '下载备份'
    $('selectBackup').hidden = !restoring
    $('verifyBackup').hidden = restoring
    $('archiveFile').required = restoring
    $('archiveAgain').required = !restoring
    $('archive').showModal()
  }
$('archiveCancel').onclick = () => $('archive').close()
$('archive').onclose = () => $('archiveForm').reset()
$('archiveForm').onsubmit = guard(async () => {
  const v = vault,
    pass = $('archivePass').value
  if ($('selectBackup').hidden) {
    if (pass !== $('archiveAgain').value) throw Error('两次备份密码不一致')
    const data = await createBackup(await v.list(), pass)
    if (v !== vault || !$('archive').open) return
    const link = el('a')
    link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
    link.download = 'keytuft-' + new Date().toISOString().slice(0, 10) + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    $('archive').close()
    return
  }
  const file = $('archiveFile').files[0]
  if (!file || file.size > 32 * 1024 * 1024) throw Error('请选择 32 MiB 以内的备份')
  const plan = await previewBackup(await file.text(), pass, await v.list())
  if (v !== vault || !$('archive').open) return
  $('archive').close()
  if (!plan.items.length) {
    say('所有条目都已存在')
    return
  }
  ask(
    '恢复 ' + plan.items.length + ' 条？',
    '已跳过 ' + plan.duplicates + ' 条重复记录，保留现有条目。',
    async () => {
      try {
        const count = await restoreBackup(v, plan)
        if (v === vault) say('已恢复并核验 ' + count + ' 条')
      } finally {
        if (v === vault) await refresh()
      }
    },
  )
})
