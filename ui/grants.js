// Unattended site sign-in on the Mac app. The vault is only open here, so this
// is where one item is handed to the local agent, after the owner confirms.
import { supported } from './biometric.js'
import { personalAccess } from './personal-access.js'

/** The https origins an item may be filled on: saved, exact, no wildcards. */
export function itemSites(item) {
  if (item?.type !== 1 || !personalAccess(item) || !Array.isArray(item.login?.uris)) return []
  const sites = new Set()
  for (const rule of item.login.uris) {
    if (![null, undefined, 0, 1, 2, 3].includes(rule?.match)) continue
    try {
      const url = new URL(rule.uri)
      if (url.protocol === 'https:' && !url.username && !url.password) sites.add(url.origin)
    } catch { /* Not a web address. */ }
  }
  return [...sites]
}

/** What the agent may list while the vault is open. No password, no seed. */
export function accountIndex(items) {
  return items.filter(item => !item.deletedDate && !item.reprompt).flatMap(item => {
    const sites = itemSites(item)
    if (!sites.length || !item.login.password) return []
    return [{ item: item.id, title: item.name ?? '', username: item.login.username ?? '', sites,
      totp: !!item.login.totp, passkey: !!item.login.fido2Credentials?.length }]
  })
}

export async function tell(op, values = {}) {
  if (!supported()) throw Error('unreachable')
  let reply
  try {
    reply = JSON.parse(await globalThis.__TAURI_INTERNALS__.invoke('agent', { message: JSON.stringify({ v: 1, op, ...values }) }))
  } catch { throw Object.assign(Error('unreachable'), { code: 'unreachable' }) }
  if (reply.ok !== true) throw Object.assign(Error(reply.code), { code: reply.code })
  return reply
}

/** The message that hands over exactly one item, or why it cannot be sent. */
export function approval(request, items) {
  const item = items.find(i => i.id?.toLowerCase() === request.item)
  if (!item || item.deletedDate || item.reprompt || !item.login?.password || !item.login?.username) return { problem: 'grantNoItem' }
  if (!itemSites(item).includes(request.site)) return { problem: 'grantWrongSite', item }
  return { item, values: { requestId: request.requestId, title: item.name || request.site, username: item.login.username,
    password: item.login.password, ...(item.login.totp && { totp: item.login.totp }) } }
}

export function setupGrants({ $, getVault, getItems, el, button, say, ask, t }) {
  let timer, shown
  async function sync(state) {
    if (!supported()) return
    try { await tell('app_state', { state, ...(state === 'ready' && { accounts: accountIndex(getItems()) }) }) } catch { /* Not turned on. */ }
  }
  function decide(request) {
    const { item, values, problem } = approval(request, getItems())
    const refuse = () => tell('deny', { requestId: request.requestId }).catch(() => {})
    const active = getVault()
    let answered = false
    const places = request.frames.join(', ')
    const detail = problem ? t(problem, { site: request.site })
      : t(request.once ? 'grantAskOnce' : 'grantAsk', { name: item.name, user: item.login.username, site: places, days: request.days })
        + (request.caller ? '\n' + t('grantCaller', { caller: request.caller }) : '')
    ask(t('grantTitle'), detail, async event => {
      answered = true
      const once = request.once || $('grantOnce').checked
      if (!event?.isTrusted || getVault() !== active) return refuse()
      // The agent asks for Touch ID or the Mac password now. Without it nothing is stored.
      try {
        await tell('approve', { ...values, once })
        say(t('grantDone'))
      } catch (e) { say(t(e.code === 'canceled' ? 'grantCanceled' : 'grantFailed')) }
    })
    if (problem) $('yes').hidden = true
    $('grantOnce').checked = false
    $('grantOnceLabel').hidden = !!problem || request.once
    $('confirm').addEventListener('close', () => setTimeout(() => { shown = null; if (!answered) void refuse() }), { once: true })
  }
  async function poll() {
    clearTimeout(timer)
    const active = getVault()
    if (!active || !supported()) return
    try {
      const { requests } = await tell('pending')
      if (getVault() === active && requests.length && !shown && !document.querySelector('dialog[open]')) {
        shown = requests[0].requestId
        decide(requests[0])
      }
    } catch { /* Not turned on, or not this Mac. */ }
    if (getVault() === active) timer = setTimeout(poll, 2000)
  }
  async function show() {
    const root = $('grantRows')
    root.replaceChildren()
    let rows
    try { rows = (await tell('list')).grants } catch { rows = null }
    $('grantOn').hidden = rows !== null
    for (const row of rows ?? []) {
      if (row.state === 'revoked') continue
      const card = el('section', null, 'historyRow')
      card.append(el('h3', row.title), el('p', row.site),
        el('p', t('grantState_' + row.state) + ' · ' + (row.once ? t('grantOnceShort') : t('grantUntil', { date: row.expiresAt.slice(0, 10) }))))
      card.append(button(t('grantRevoke'), async () => {
        await tell('revoke', { grant: row.id })
        await show()
      }))
      root.append(card)
    }
    if (rows && !root.childElementCount) root.append(el('p', t('grantEmpty')))
  }
  $('grants').onclick = async () => {
    await show()
    $('preferences').close()
    $('grantDialog').showModal()
  }
  $('grantClose').onclick = () => $('grantDialog').close()
  $('grantOn').onclick = async () => {
    const result = await globalThis.__TAURI_INTERNALS__.invoke('agent_enable', { on: true }).catch(() => 0)
    if (result !== 1) return say(t(result === 2 ? 'grantAllow' : 'grantFailed'))
    // launchd starts it a moment later.
    for (let i = 0; i < 20; i++) {
      try { await tell('status'); break } catch { await new Promise(r => setTimeout(r, 250)) }
    }
    await sync(getVault() ? 'ready' : 'locked')
    void poll()
    await show()
  }
  return {
    supported,
    opened() { void sync('ready'); void poll() },
    changed() { if (getVault()) void sync('ready') },
    closed() { clearTimeout(timer); shown = null; void sync('locked') },
  }
}
