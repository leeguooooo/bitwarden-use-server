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

/** What the agent keeps for the phone, or for a permission that exists. */
export function offerItems(items, wanted) {
  return items.filter(item => !item.deletedDate && !item.reprompt && (!wanted || wanted.has(item.id.toLowerCase()))).flatMap(item => {
    const sites = itemSites(item)
    if (!sites.length || !item.login.password) return []
    return [{ item: item.id, title: item.name || sites[0], sites, username: item.login.username ?? '', password: item.login.password,
      ...(item.login.totp && { totp: item.login.totp }) }]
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

export function setupGrants({ $, getVault, getItems, getAccount, el, button, say, ask, t }) {
  let timer, shown
  const vaultId = () => getVault().origin + ' ' + getAccount()
  async function sync(state) {
    if (!supported()) return
    try {
      if (state !== 'ready') return void await tell('app_state', { state })
      const active = getVault(), vault = vaultId(), items = getItems()
      await tell('app_state', { state, vault, accounts: accountIndex(items) })
      // Changed and deleted logins follow. Only what the agent already holds
      // is sent again, unless the owner chose to keep every login ready.
      const { rule, items: kept, vault: keptFor } = await tell('offers', { vault })
      const { grants: rows } = await tell('list')
      const wanted = new Set([...(keptFor === vault ? kept : []), ...rows.map(row => row.item)])
      if (getVault() !== active) return
      if (wanted.size || (rule === 'all' && keptFor === vault))
        await tell('offers', { vault, items: offerItems(items, rule === 'all' && keptFor === vault ? null : wanted), complete: true })
    } catch { /* Not turned on. */ }
  }
  function decide(request) {
    const { item, values, problem } = approval(request, getItems())
    const refuse = () => tell('deny', { requestId: request.requestId }).catch(() => {})
    const active = getVault()
    let answered = false
    const places = request.frames.join(', ')
    const retry = request.kind === 'retry'
    const detail = problem ? t(problem, { site: request.site })
      : [t(retry ? 'grantAskRetry' : 'grantAsk', { name: item.name, user: item.login.username, site: places }),
        request.project && t('grantProject', { project: request.project }),
        request.reason && t('grantReason', { reason: request.reason }),
        request.caller && t('grantCaller', { caller: request.caller })].filter(Boolean).join('\n')
    if (!problem && request.chosen) {
      // Answered on the phone; the agent has checked that. Hand the login over.
      tell('approve', values).then(() => say(t('grantDone')), () => {}).finally(() => { shown = null })
      return
    }
    ask(t('grantTitle'), detail, async event => {
      answered = true
      const term = $('grantTerm').value
      if (!event?.isTrusted || getVault() !== active) return refuse()
      // The agent asks for Touch ID or the Mac password now. Without it nothing is stored.
      try {
        await tell('approve', { ...values, ...(!retry && { term }) })
        say(t('grantDone'))
      } catch (e) { say(t(e.code === 'canceled' ? 'grantCanceled' : 'grantFailed')) }
    })
    if (problem) $('yes').hidden = true
    $('grantTerm').replaceChildren(...request.choices.filter(term => term !== 'retry').map(term => new Option(t('grantTerm_' + term), term)))
    $('grantTermLabel').hidden = !!problem || retry
    // Locking closes the question too. That is not a no: it is asked again after the unlock.
    $('confirm').addEventListener('close', () => setTimeout(() => { shown = null; if (!answered && getVault() === active) void refuse() }), { once: true })
  }
  async function poll() {
    clearTimeout(timer)
    const active = getVault()
    if (!active || !supported()) return
    try {
      const { requests } = await tell('pending')
      if (getVault() === active) {
        // Answered on the phone meanwhile, or over: nothing left to ask here.
        if (shown && $('confirm').open && !requests.some(request => request.requestId === shown && !request.chosen)) $('confirm').close()
        const next = requests.find(request => request.chosen) ?? requests[0]
        if (next && !shown && (next.chosen || !document.querySelector('dialog[open]'))) {
          shown = next.requestId
          decide(next)
        }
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
        el('p', t('grantState_' + row.state) + ' · ' + (row.term === 'today' ? t('grantUntil', { date: row.expiresAt.slice(0, 10) }) : t('grantTerm_' + row.term))))
      if (row.project) card.append(el('p', t('grantProject', { project: row.project })))
      if (row.held) card.append(el('p', t('grantHeld')))
      card.append(button(t('grantRevoke'), async () => {
        await tell('revoke', { grant: row.id })
        await show()
      }))
      root.append(card)
    }
    if (rows && !root.childElementCount) root.append(el('p', t('grantEmpty')))
    $('grantPhone').hidden = !rows
    if (rows) await showPhone()
  }
  async function showPhone() {
    const vault = vaultId()
    const [{ devices }, kept] = await Promise.all([tell('devices'), tell('offers', { vault })])
    const mine = kept.vault === vault
    $('grantRule').value = mine ? kept.rule : 'off'
    $('grantDevices').replaceChildren(...devices.map(device => {
      const card = el('section', null, 'historyRow')
      card.append(el('h3', device.name), el('p', device.code), button(t('grantUnpair'), async () => {
        await tell('unpair', { device: device.id })
        await show()
      }))
      return card
    }))
    if (!devices.length) $('grantDevices').append(el('p', t('grantNoPhone')))
    const chosen = new Set(mine ? kept.items : [])
    $('grantPick').replaceChildren(...offerItems(getItems()).map(item => {
      const label = el('label'), box = el('input')
      box.type = 'checkbox'
      box.value = item.item
      box.checked = chosen.has(item.item.toLowerCase())
      label.append(box, el('span', item.title + ' · ' + item.username))
      return label
    }))
    $('grantPick').hidden = $('grantRule').value !== 'chosen'
    $('grantRuleSave').hidden = true
  }
  $('grantRule').onchange = () => {
    $('grantPick').hidden = $('grantRule').value !== 'chosen'
    $('grantRuleSave').hidden = false
  }
  $('grantPick').onchange = () => { $('grantRuleSave').hidden = false }
  $('grantRuleSave').onclick = async event => {
    if (!event.isTrusted) return
    const rule = $('grantRule').value
    const chosen = [...$('grantPick').querySelectorAll('input:checked')].map(box => box.value.toLowerCase())
    const rows = (await tell('list')).grants
    const wanted = rule === 'all' ? null : new Set([...chosen, ...rows.map(row => row.item)])
    try {
      await tell('offers', { vault: vaultId(), rule, chosen, items: offerItems(getItems(), wanted), complete: true })
      say(t('grantRuleSaved'))
    } catch (e) { say(t(e.code === 'canceled' ? 'grantCanceled' : 'grantFailed')) }
    await show()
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
