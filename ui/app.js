import { personalAccess } from './personal-access.js'
import { installSearchPanel } from './search-panel.js'
import { canDraft } from './drafts.js'
import { linkGraph, structure } from './fields.js'
import { locale, preference, setLocale, localize, t, errorText } from './i18n.js'
import { setupExtras } from './extras.js'
import { brandName, brandTitle } from './brand.js'
import { icon, emblem } from './icons.js'
import { totp } from './totp.js'
let codeTimer
import { listTemplates, templateFields, buildTemplate } from './templates.js'
import { fieldEditor } from './field-editor.js'
import { profileList, rememberProfile } from './profiles.js'
import { clearLargeType, largeType } from './large-type.js'
import { siteEditor, currentSite, personalFields, siteModeLabel } from './sites.js'
let customEditor, templateId, sites
function clearCustomEditor() {
  $('editorPreserved').hidden = true
  $('editorPreserved').textContent = ''
  resetGenerated()
  $('historyRows').replaceChildren()
  $('history').open = false
  $('history').hidden = true
  $('keepPrevious').checked = false
  $('useCurrentSite').hidden = true
  $('useCurrentSite').textContent = ''
  sites?.clear()
  sites = null
  $('documentAttachment').value = ''
  $('documentAttachment').required = false
  $('documentAttachment').disabled = $('documentPicker').hidden = true
  customEditor?.clear()
  customEditor = null
}
import { review, signInOptions } from './review.js'
import { createBackup, previewBackup, restoreBackup, verifyBackup } from './backup.js'
let paused,
  filter = 'all',
  account = '',
  report = review([])
import { Vault } from './client.js'
import { generatePassword } from './generate.js'
import { compareDocuments, search, matches, migrate, tagsFor, tagPlan, tagTree, updateLoginPassword } from './tools.js'
import { readImport, importPreview, maxImportBytes } from './migration.js'
const $ = (id) => document.getElementById(id)
function applyLanguage() {
  document.documentElement.lang = locale
  localize()
  document.title = brandTitle(locale)
  const brand = brandName(locale)
  for (const name of document.querySelectorAll('.brand-name')) {
    name.textContent = brand
    if (brand !== 'KeyTomo') name.append(el('span', 'KeyTomo', 'wordmark'))
  }
  for (const picker of document.querySelectorAll('[data-language]')) picker.value = preference || ''
}
applyLanguage()
for (const button of document.querySelectorAll('[data-privacy]')) {
  button.onclick = () => {
    const language = locale === 'zh-CN' ? 'zh' : locale === 'ja' ? 'ja' : 'en'
    $('privacyAddress').textContent = 'https://keytomo.leeguoo.com/' + language + '/privacy/'
    $('privacy').showModal()
  }
}
$('closePrivacy').onclick = () => $('privacy').close()
$('copyPrivacy').onclick = guard(() => navigator.clipboard.writeText($('privacyAddress').textContent))
const extension = ['chrome-extension:', 'moz-extension:', 'safari-web-extension:'].includes(location.protocol)
const extensionApi = extension ? (globalThis.browser || globalThis.chrome) : null
for (const node of document.querySelectorAll('[data-icon]')) node.prepend(icon(node.dataset.icon))
function menu(open) {
  $('toolMenu').setAttribute('aria-expanded', String(open))
  $('tools').classList.toggle('open', open)
}
$('toolMenu').onclick = () => menu(!$('tools').classList.contains('open'))
document.addEventListener('click', (e) => {
  if (!e.target.closest('#toolMenu')) menu(false)
})
function glyphButton(name, label, action) {
  const b = button('', action, 'iconbtn')
  b.title = label
  b.setAttribute('aria-label', label)
  b.append(icon(name))
  return b
}
let activeTab
if (extension) document.documentElement.classList.add('popup')
if (!/Mac|iPhone|iPad/.test(navigator.platform)) document.querySelector('kbd').textContent = 'Ctrl K'
const web =
  !extension && ['https:', 'http:'].includes(location.protocol) && location.hostname !== 'tauri.localhost'
function saved(key) {
  try {
    return localStorage.getItem(key) || ''
  } catch {
    return ''
  }
}
$('server').value = web ? location.origin : saved('endpoint')
$('server').readOnly = web
$('email').value = saved('email')
function bookmarks() {
  try { return web ? [] : profileList(localStorage) } catch { return [] }
}
function renderProfiles() {
  const choices = bookmarks()
  const picker = $('profileSelect')
  picker.replaceChildren(new Option(t('selectProfile'), ''))
  for (const [i, row] of choices.entries()) picker.add(new Option(row.origin + ' · ' + row.email, String(i)))
  $('profilePicker').hidden = !choices.length
  picker.onchange = () => {
    const row = choices[picker.value]
    picker.value = ''
    if (!row || $('auth').hidden || $('submit').disabled) return
    lock()
    creating = false
    $('server').value = row.origin
    $('email').value = row.email
    renderMode()
    $('pass').focus()
  }
}
renderProfiles()
$('pinProfile').onclick = guard(() => {
  if (!vault || web || vault.offline || !vault.origin.startsWith('https://')) return
  const pinned = bookmarks().some(row => row.origin === vault.origin && row.email === account)
  rememberProfile(localStorage, vault.origin, account, !pinned)
  renderProfiles()
  return renderSettings()
})
let vault,
  items = [],
  links = linkGraph([]),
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
      say(errorText(e))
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
  $('yes').onclick = guard(async (event) => {
    if (v !== vault) return
    $('confirm').close()
    await action(event)
  })
  $('confirm').onclose = () => {
    $('yes').onclick = null
    $('importReport').hidden = true
    for (const id of ['importNew', 'importSource', 'importDuplicates', 'importSkipped']) $(id).textContent = ''
    $('yes').hidden = false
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
let sessionCheck, sessionEpoch = 0
function lock(automatic = false) {
  clearSearchPanel()
  $('searchOptions').classList.remove('filtered')
  clearTags()
  clearDraftView()
  $('guideRows').replaceChildren()
  clearLargeType()
  clearTimeout(sessionCheck)
  sessionEpoch++
  extras.clearRecovery()
  $('folderFilter').replaceChildren()
  $('folderFilter').hidden = true
  $('extraFields').replaceChildren()
  extras.clear()
  $('mfaInput').value = ''
  clearTimeout(codeTimer)
  menu(false)
  for (const node of document.querySelectorAll('.badge')) node.remove()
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
  clearCustomEditor()
  $('settings').hidden = true
  filter = 'all'
  report = review([])
  vault = current = editing = page = activeTab = null
  items = []
  links = linkGraph([])
  for (const id of ['rows', 'detail', 'prompt', 'explain']) $(id).replaceChildren()
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close()
  $('edit').reset()
  updateGeneratorMode()
  $('count').textContent = ''
  $('group').textContent = t('all')
  $('query').value = $('file').value = $('pass').value = $('repeat').value = $('code').value = ''
  $('vault').hidden = $('lock').hidden = true
  $('auth').hidden = false
  $('message').hidden = true
  $('message').textContent = ''
  $('submit').disabled = false
  offlineOption()
}
for (const event of ['pointerdown', 'keydown']) document.addEventListener(event, resetTimer)
window.addEventListener('pagehide', lock)
window.addEventListener('keytomo:suspend', () => {
  if (vault) lock(true)
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden && vault) lock(true)
})
// One self-hosted web origin serves a single personal vault. A peer can
// request a lock, never an unlock. Hiding one tab must not close the next.
const lockSignal = 'keytomo:lock:v1'
let peerLocks
function lockFromPeer() {
  if (vault || paused) lock()
}
if (web) {
  try {
    peerLocks = new BroadcastChannel(lockSignal)
    peerLocks.onmessage = event => {
      if (event.data === 'lock') lockFromPeer()
    }
  } catch { /* Use the storage event when channels are unavailable. */ }
  window.addEventListener('storage', event => {
    if (event.key === lockSignal && event.newValue === 'lock') lockFromPeer()
  })
}
function lockTogether() {
  lock()
  if (!web) return
  try {
    if (peerLocks) {
      peerLocks.postMessage('lock')
      return
    }
  } catch { /* Best effort across tabs. */ }
  try {
    localStorage.setItem(lockSignal, 'lock')
    localStorage.removeItem(lockSignal)
  } catch { /* The local lock already completed. */ }
}
$('lock').onclick = lockTogether
$('mode').onclick = () => {
  creating = !creating
  renderMode()
}
function renderMode() {
  offlineOption()
  $('setupFields').hidden = !creating
  $('mode').textContent = creating ? t('existing') : t('createVault')
  $('submit').textContent = creating ? t('createUnlock') : t('unlock')
  $('title').textContent = creating ? t('initialize') : t('unlockVault')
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
    lockedForm.addEventListener(name, (event) => {
      if (!event.target.closest('.language')) touched = true
    })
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
function challenge() {
  return new Promise((resolve) => {
    const dialog = $('mfa'),
      input = $('mfaInput')
    let result = null
    $('mfaForm').onsubmit = (event) => {
      event.preventDefault()
      if (!input.value.trim()) return
      result = input.value.trim()
      dialog.close()
    }
    $('mfaCancel').onclick = () => dialog.close()
    dialog.onclose = () => {
      input.value = ''
      dialog.onclose = $('mfaForm').onsubmit = $('mfaCancel').onclick = null
      resolve(result)
      result = null
    }
    dialog.showModal()
    input.focus()
  })
}
$('auth').onsubmit = guard(async (event) => {
  const v = new Vault($('server').value.trim()),
    email = $('email').value.trim(),
    pass = $('pass').value
  if (creating && (!$('code').value || pass !== $('repeat').value)) throw Error(t('checkSetup'))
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
  else {
    try {
      await v.unlock(email, pass)
    } catch (error) {
      if (error.code !== 'MFA_REQUIRED' || v !== vault) throw error
      const code = await challenge()
      if (v !== vault) return
      if (!code) return lock()
      await v.unlock(email, pass, code)
    }
  }
  if (v !== vault) return
  try {
    localStorage.setItem('endpoint', v.origin)
    localStorage.setItem('email', email)
  } catch {
    /* The user may have disabled persistent storage. */
  }
  account = email
  await enter()
})
$('resume').onclick = guard(async () => {
  const v = paused
  if (!v || $('server').value.trim() !== v.origin || account !== $('email').value.trim())
    throw Error(t('original'))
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
  const active = vault, epoch = ++sessionEpoch
  const live = () => vault === active && epoch === sessionEpoch && !document.hidden
  active.onSessionEnded = () => {
    if (vault !== active && paused !== active) return
    lock()
    say(t('sessionExpired'))
  }
  if (!active.offline && active.request) {
    const check = async () => {
      if (!live()) return
      try {
        await active.request('/api/accounts/revision-date')
      } catch {
        // A transport outage alone is not evidence of revocation. HTTP 401 locks above.
      }
      if (live()) {
        void extras.checkRecovery(active)
        sessionCheck = setTimeout(check, 60000)
      }
    }
    sessionCheck = setTimeout(check, 60000)
  }
  resetTimer()
  $('auth').hidden = true
  $('lock').hidden = $('vault').hidden = $('settings').hidden = false
  for (const id of ['import', 'organizeTags', 'add', 'refresh', 'restore']) $(id).hidden = !!vault.offline
  if (!matchMedia('(max-width:680px)').matches) $('query').focus()
  await refresh()
  if (live()) void extras.checkRecovery(active)
}
async function refresh() {
  const v = vault
  const data = await v.list()
  if (v !== vault) return
  const folders = !v.offline && v.storage ? await v.storage().folders() : []
  if (v !== vault) return
  const picker = $('folderFilter')
  const value = picker.value
  picker.replaceChildren(new Option(t('anyFolder'), ''), new Option(t('noFolder'), '-'))
  for (const folder of folders) picker.append(new Option(folder.name, folder.id))
  picker.hidden = !folders.length
  if (folders.length && (value === '-' || folders.some((f) => f.id === value))) picker.value = value
  if (v !== vault) return
  items = data
  links = linkGraph(items)
  $('organizeTags').disabled = false
  report = review(items)
  await loadDrafts(v)
  if (v !== vault || items !== data) return
  renderStatus(v)
  if (extension) {
    const [tab] = await extensionApi.tabs.query({ active: true, currentWindow: true })
    if (v !== vault) return
    activeTab = tab
    page = tab?.url
  }
  render()
}
let draftSummary = [], editingDraft, draftRead = 0, draftProblem = false
function clearDraftView() {
  draftRead++
  $('draftRows').replaceChildren()
  $('draftReview').hidden = true
  $('draftReview').textContent = ''
  draftSummary = []
  draftProblem = false
  editingDraft = undefined
}
async function loadDrafts(v) {
  const read = ++draftRead
  let summary, failed = false
  try {
    summary = v.hasDrafts?.() ? await v.drafts().list(items) : []
  } catch {
    failed = true
    summary = []
  }
  if (read !== draftRead || vault !== v) return
  draftSummary = summary
  draftProblem = failed
  $('draftAdd').hidden = failed || !v.canCreateOffline || summary.length>=50
  $('draftReview').hidden = !failed && !summary.length
  $('draftReview').textContent = failed ? t('draftTitle') : t('draftCount',{count:summary.length})
}
// Called only after a trusted click. Keep values out of attributes and remove
// the entire preview on conceal, confirmation, closing the dialog or locking.
function draftVersion(label, row, group) {
  const block = el('div', null, 'draftVersion')
  block.append(el('strong', t(label)))
  function line(name, value) {
    if (name) block.append(el('small', name))
    const detail = el('pre', value == null || value === '' ? '—' : String(value))
    detail.dir = 'auto'
    block.append(detail)
  }
  const data = row[group]
  if (group === 'login') {
    line(t('username'), data?.username)
    line(t('password'), data?.password)
    for (const site of data?.uris || []) line(t('url')+' · '+siteModeLabel(site.match), site.uri)
    if (data?.totp) line(t('otp'),data.totp)
    line(t('passwordHistory'), row.passwordHistory?.length || 0)
  } else if (group === 'fields') {
    for (const field of data || []) {
      const meta = structure(field)
      if (meta?.kind === 'anchor') continue
      if (meta?.kind === 'section') line(t('fieldSection'),meta.value)
      else if (meta?.kind === 'related') line(t('fieldRelated'),links.targets.get(meta.value)?.name || t('relatedMissing'))
      else {
        const kind = field.linkedId != null
          ? t('draftLinkedField', { id: field.linkedId })
          : Number.isInteger(field.type) && field.type >= 0 && field.type <= 2
            ? t(['fieldText','fieldHidden','fieldBoolean'][field.type])
            : t('draftFieldType', { type: field.type ?? '?' })
        line((field.name || t('custom')) + ' · ' + kind, field.value)
      }
    }
  } else if (data && typeof data === 'object') {
    for (const key of extraKeys[group] || []) {
      if (data[key] != null && data[key] !== '') line(t(captions[key] || key),data[key])
    }
  } else line('', data)
  if (block.childElementCount === 1) line('',null)
  return block
}
function historyChanged(before, after) {
  const left = before.passwordHistory || [], right = after.passwordHistory || []
  return left.length !== right.length || left.some((entry, i) =>
    entry?.password !== right[i]?.password || entry?.lastUsedDate !== right[i]?.lastUsedDate)
}
$('draftDialog').onclose = () => {
  if (!$('draftDialog').open) $('draftRows').replaceChildren()
}
$('draftClose').onclick = () => $('draftDialog').close()
$('draftReview').onclick = guard(async () => {
  const v = vault
  if (!v) return
  await refresh()
  if (v !== vault || !$('preferences').open) return
  $('preferences').close()
  if (draftProblem) {
    const remove = await v.drafts().recovery()
    if (v !== vault) return
    if (!remove) return say(t('draftUnavailable'))
    return ask(t('draftWipe'),t('draftWipeHint'), async()=>{
      await remove()
      if (v===vault) await refresh()
    })
  }
  if (!draftSummary.length) return
  const active = () => vault === v && $('draftDialog').open
  $('draftRows').replaceChildren()
  const concealAll = []
  let view = 0
  for (const [index, draft] of draftSummary.entries()) {
    const {id,version,status} = draft
    const current = items.find(item=>item.id===id)
    const creation = status==='new' || status==='pending'
    const section = el('section',null,'historyRow')
    const heading = el('h3',draft.name)
    heading.id = 'draftName-' + index
    section.setAttribute('aria-labelledby', heading.id)
    section.append(heading,el('small',new Date(draft.at).toLocaleString(locale)))
    const labels = fields => fields.map(k=>t(k==='fields'?'custom':k)).join(' · ')
    section.append(el('p',t('draftChanges',{fields:labels(draft.fields)})))
    const choices = new Map()
    if (status === 'conflict') {
      section.append(el('p',t('draftConflict',{fields:labels(draft.blocked)})))
      if (!v.offline) for (const k of draft.blocked) {
        const label = el('label', labels([k]))
        const picker = el('select')
        picker.setAttribute('aria-describedby', heading.id)
        picker.add(new Option(t('draftChoose'),''))
        picker.add(new Option(t('draftRemote'),'remote'))
        picker.add(new Option(t('draftLocal'),'local'))
        choices.set(k,picker)
        label.append(picker)
        section.append(label)
      }
    }
    if (status === 'missing') section.append(el('p',t('draftMissing')))
    if (creation) section.append(el('p',t(status==='pending'?'draftRetryHint':'draftCreateHint')))
    const preview = el('div', null, 'draftValues')
    const revealLabel = t(creation || v.offline || status==='missing' ? 'draftReveal' : 'draftCompare')
    preview.id = 'draftValues-' + index
    preview.hidden = true
    function conceal() {
      preview.replaceChildren()
      preview.hidden = true
      reveal.textContent = revealLabel
      reveal.setAttribute('aria-expanded', 'false')
    }
    const reveal = button(revealLabel, async event => {
      if (!active() || !event.isTrusted) return
      if (!preview.hidden) return conceal()
      const pending = view
      const values = await v.drafts().inspect(id,version)
      if (!active() || !section.isConnected || pending !== view) return
      const compare = !creation && !v.offline && status !== 'missing'
      for (const k of draft.fields) {
        preview.append(el('h4',labels([k])))
        const pair = el('div',null,'draftPair')
        if (compare && k === 'login' && historyChanged(current, values))
          preview.append(el('p', t('draftHistoryChanged'), 'draftHistoryChanged'))
        if (compare) pair.append(draftVersion('draftOnlineValue',current,k))
        pair.append(draftVersion('draftLocalValue',values,k))
        preview.append(pair)
      }
      preview.hidden = false
      reveal.setAttribute('aria-expanded', 'true')
      reveal.textContent = t('draftHide')
    })
    reveal.setAttribute('aria-controls', preview.id)
    reveal.setAttribute('aria-expanded', 'false')
    concealAll.push(conceal)
    section.append(reveal,preview)
    const action = (label, operation) => button(t(label), event => {
      if (!active() || !event.isTrusted) return
      const decision = {}
      const notes = [draft.name,labels(draft.fields)]
      if (label==='draftApply') for (const [k,input] of choices) {
        if (!input.value) {
          input.focus()
          return say(t('draftChoose'))
        }
        decision[k] = input.value
        notes.push(labels([k])+' · '+input.selectedOptions[0].text)
      }
      view++
      for (const hide of concealAll) hide()
      ask(t(label),notes.join(' · '), async () => {
        if (!active() || !section.isConnected) return
        $('draftDialog').close()
        try { await operation(decision) }
        finally { if (v===vault) await refresh() }
      })
    })
    if (creation && !v.offline) {
      if (status==='pending') {
        const outcome=el('p')
        outcome.setAttribute('role','status')
        const check=button(t('draftCheckOnly'),async event=>{
          if (!event.isTrusted || !active()) return
          outcome.textContent=''
          const result=await v.drafts().checkCreation(id,version)
          if (!active() || !section.isConnected) return
          const message={absent:'draftAbsent',matched:'draftMatched',different:'draftDifferent',inactive:'draftInactive'}
          outcome.textContent=t(message[result])
        })
        section.append(check,outcome)
      }
      section.append(action(status==='pending'?'draftRetry':'draftCreate',()=>v.drafts().apply(id,version)))
    }
    if (status==='new' && v.offline && v.canCreateOffline) {
      section.append(button(t('draftContinue'),async event=>{
        if (!active() || !event.isTrusted) return
        const values=await v.drafts().inspect(id,version)
        if (!active() || !section.isConnected) return
        $('draftDialog').close()
        edit({...values,id},version)
      }))
    }
    if (!v.offline && ['ready','applied','conflict'].includes(status)) {
      section.append(action(status==='applied'?'draftComplete':'draftApply',
        decision=>v.drafts().apply(id,version,current.revisionDate,decision)))
    }
    section.append(action('draftDiscard',()=>v.drafts().discard(id,version)))
    for (const control of section.querySelectorAll('button')) control.setAttribute('aria-describedby',heading.id)
    $('draftRows').append(section)
  }
  $('draftDialog').showModal()
})
function renderStatus(v) {
  $('network').textContent = v.offline
    ? t('offlineAt', { date: new Date(v.cachedAt).toLocaleString(locale) })
    : v.cacheError
      ? errorText({ message: v.cacheError })
      : ''
  if (v.offline && !v.canCreateOffline) $('network').textContent += ' · '+t('draftUpgrade')
  if (draftProblem) $('network').textContent = t('draftUnavailable')
  if (draftSummary.length) $('network').textContent = [$('network').textContent,
    t('draftPending',{count:draftSummary.length})].filter(Boolean).join(' · ')
  $('network').hidden = !$('network').textContent
}
let tagBatch
function clearTags() {
  tagBatch = null
  $('tagApply').hidden = false
  $('tagClose').textContent = t('cancel')
  $('tagItems').replaceChildren()
  $('tagSource').replaceChildren()
  $('tagTarget').value = $('tagStatus').textContent = ''
  $('tagAll').checked = false
  $('tagSettings').disabled = $('tagClose').disabled = false
}
$('tags').onclose = clearTags
$('tags').oncancel = event => { if (tagBatch?.busy) event.preventDefault() }
$('tagClose').onclick = () => $('tags').close()
$('organizeTags').onclick = () => {
  if (!vault || vault.offline || tagBatch || $('organizeTags').disabled) return
  const visible = new Set([...$('rows').querySelectorAll('.row')].map(row => row.dataset.id))
  const rows = items.filter(item => visible.has(item.id))
  tagBatch = { rows, busy:false }
  $('tagAction').value = 'add'
  for (const {path,count} of tagTree(rows))
    $('tagSource').append(new Option(path + ' (' + count + ')', path))
  for (const item of rows) {
    const box = el('input')
    box.type = 'checkbox'
    const label = el('label')
    label.append(box, el('span', item.name + (item.login?.username ? ' · ' + item.login.username : '')))
    $('tagItems').append(label)
  }
  updateTags()
  $('tags').showModal()
}
function updateTags(event) {
  if (!tagBatch || tagBatch.busy) return
  const action = $('tagAction').value
  $('tagSourceLabel').hidden = action === 'add'
  $('tagTargetLabel').hidden = action === 'remove'
  const boxes = [...$('tagItems').querySelectorAll('input')]
  if (event?.target === $('tagAll')) for (const box of boxes) box.checked = $('tagAll').checked
  $('tagAll').checked = !!boxes.length && boxes.every(box => box.checked)
  const selected = tagBatch.rows.filter((_,i) => boxes[i].checked)
  tagBatch.plan = []
  try {
    if (selected.length) tagBatch.plan = tagPlan(selected, action, $('tagSource').value, $('tagTarget').value.trim())
    $('tagStatus').textContent = t('tagPreview',{count:tagBatch.plan.length,total:selected.length})
  } catch {
    $('tagStatus').textContent = t('tagInvalid')
  }
  const changes = new Map(tagBatch.plan.map(item => [item.id, item]))
  for (const [i,box] of boxes.entries()) {
    const row = box.parentElement
    row.querySelector('small')?.remove()
    const item = tagBatch.rows[i]
    const next = changes.get(item.id)
    if (next) row.append(el('small', (tagsFor(item).join(', ') || '—') + ' → ' + (tagsFor(next).join(', ') || '—')))
  }
  $('tagApply').disabled = !tagBatch.plan.length
}
$('tagSettings').oninput = updateTags
$('tagApply').onclick = guard(async () => {
  const batch = tagBatch, v = vault
  if (!batch || batch.busy || !v || v.offline) return
  updateTags()
  const plan = batch.plan
  if (!plan.length) return
  const active = () => batch === tagBatch && v === vault && $('tags').open
  batch.busy = $('tagSettings').disabled = $('tagClose').disabled = true
  let count = 0, synced = false
  try {
    for (const item of plan) {
      if (!active()) return
      $('tagStatus').textContent = t('tagProgress',{count,total:plan.length})
      await v.save(item)
      count++
    }
  } catch {
    // Never replay an uncertain write. Refresh before allowing a new selection.
  } finally {
    if (active()) {
      try { await refresh(); synced = true } catch {}
      if (active()) {
        if (!synced) $('organizeTags').disabled = true
        batch.busy = $('tagClose').disabled = false
        $('tagApply').hidden = true
        $('tagClose').textContent = t('close')
        $('tagStatus').textContent = t(count === plan.length ? 'tagDone' : 'tagStopped',
          {count,total:plan.length,name:plan[count]?.name}) + (synced ? '' : ' ' + t('tagRefresh'))
      }
    }
  }
})
$('connect').onclick = () =>
  ask(t('connectTitle'), t('connectBody', { origin: vault.origin }), () =>
    navigator.clipboard.writeText(vault.origin),
  )
$('connect').addEventListener('click', () => {
  $('yes').textContent = t('copyAddress')
})
$('confirm').addEventListener('close', () => {
  $('yes').textContent = t('confirm')
})
$('refresh').onclick = guard(refresh)
function visibleItems(query,countOnly=false) {
  const folder = $('folderFilter').value
  const subset = folder ? items.filter((i) => (i.folderId || '-') === folder) : items
  return search(subset, query, page,{sort:!countOnly}).filter(
    (i) => filter === 'all' || (filter === 'favorite' ? i.favorite : report[filter].has(i.id)),
  )
}
const clearSearchPanel=installSearchPanel({
  active:()=>!!vault && !$('vault').hidden,
  items:()=>items,
  count:query=>visibleItems(query,true).length,
  apply:query=>{
    $('query').value=query
    $('rows').scrollTop=0
    render()
  },
})
$('query').oninput = () => render()
$('folderFilter').onchange = () => render()
const filters = [...document.querySelectorAll('[data-filter]')]
for (const btn of filters)
  btn.onclick = () => {
    filter = btn.dataset.filter
    $('rows').scrollTop = 0
    render()
  }
function render() {
  const totals = {
    all: items.length,
    favorite: items.filter((i) => i.favorite).length,
    reused: report.reused.size,
    short: report.short.size,
    alerts: report.alerts.size,
  }
  for (const btn of filters) {
    const key = btn.dataset.filter
    btn.setAttribute('aria-pressed', String(key === filter))
    btn.querySelector('.badge')?.remove()
    if (key === filter) $('group').textContent = btn.textContent.trim()
    btn.append(el('small', totals[key], 'badge'))
  }
  const results = visibleItems($('query').value)
  $('searchOptions').classList.toggle('filtered',!!$('query').value.trim())
  $('count').textContent = extension
    ? t('countSite', { site: results.filter((i) => matches(i, page)).length, count: results.length })
    : t(results.length === 1 ? 'oneItem' : 'count', { count: results.length })
  const rows = $('rows')
  rows.replaceChildren()
  if (!results.length) {
    const message = el('div', null, 'empty')
    message.append(icon('search'), el('p', items.length ? t('noMatches') : t('start')))
    rows.append(message)
  }
  for (const item of results) {
    const row = button('', () => show(item), 'row')
    const label = el('span', item.name)
    label.append(el('small', item.login?.username || t('private')))
    row.append(emblem(item), label)
    if (item.favorite) row.append(icon('star', 'gold'))
    if (matches(item, page)) row.append(el('small', t('site')))
    row.dataset.id = item.id
    rows.append(row)
  }
  show(results[0], false)
}
async function fill(event, item, mode = 'login') {
  const v = vault,
    tab = activeTab
  if (!event?.isTrusted || !v || !extension) return
  const { fillLogin } = await import('./extension.js')
  await fillLogin(
    extensionApi,
    tab,
    item,
    () => v === vault && item === current && tab === activeTab && !document.hidden,
    mode,
  )
  window.close()
}
function personalActions(box,item,labels) {
  const tab=activeTab, v=vault
  if (!extension || !currentSite(tab) || !v || v.offline) return
  const available=personalFields(item)
  if (!available.length) return
  const panel=el('details',null,'personalFill')
  const target=el('p',currentSite(tab))
  target.dir='ltr'
  const choices=el('div',null,'stepFill')
  panel.append(el('summary',t('chooseFillField')),target,choices)
  box.append(panel)
  let request=0
  for (const {key} of available) choices.append(button(labels[key],async event=>{
    if (!event.isTrusted) return
    const seq=++request
    const selected=()=>seq===request && panel.isConnected && panel.open && !document.hidden &&
      tab===activeTab && item===current && v===vault && !v.offline
    const {preparePersonalFill}=await import('./extension.js')
    if (!selected()) return
    const permit=await preparePersonalFill(extensionApi,tab,item,key,selected)
    if (!selected() || document.querySelector('dialog[open]')) return
    const section=permit.scope ? t(permit.scope==='shipping'?'fillShipping':'fillBilling')+' · ' : ''
    ask(t('fillOneField',{label:section+labels[key]+(permit.dropdown?' · '+t('fillDropdown'):'')}),t('fieldSiteNotice',{origin:permit.origin}),async click=>{
      if (!click.isTrusted || !selected()) return
      await permit.confirm()
      window.close()
    })
  }))
}
function show(item, selected = true) {
  clearTimeout(codeTimer)
  const box = $('detail')
  box.replaceChildren()
  box.scrollTop = 0
  current = item
  box.parentElement.classList.toggle('selected', selected && !!item)
  if (!item) {
    const empty = el('div', null, 'empty')
    empty.append(
      icon('lock'),
      el('h2', items.length ? t('unselected') : t('yourVault')),
      el('p', items.length ? t('retry') : t('empty')),
    )
    box.append(empty)
    return
  }
  for (const row of $('rows').children) {
    row.classList.toggle('active', row.dataset.id === item.id)
    row.setAttribute('aria-current', String(row.dataset.id === item.id))
  }
  if (!personalAccess(item)) {
    box.append(el('p',t('personalOnly')))
    return
  }
  const head = el('div', null, 'detailHead')
  const title = el('div', null, 'itemTitle')
  title.append(
    el('h2', item.name),
    el(
      'small',
      ['', t('login'), t('secureNote'), t('card'), t('identity'), t('sshKey')][item.type] || t('private'),
    ),
  )
  const back = glyphButton('back', t('backList'), () => show(item, false))
  back.classList.add('back')
  head.append(back, emblem(item), title)
  box.append(head)
  if (extension && matches(item, page) && (item.login?.password || item.login?.username || item.login?.totp)) {
    const target = el('p', new URL(page).origin)
    target.dir = 'ltr'
    box.append(target)
    if (item.login.password) box.append(button(t('fill'), (event) => fill(event, item), 'primary'))
    const steps = el('div', null, 'stepFill')
    if (item.login.username) steps.append(button(t('fillUsername'), event => fill(event,item,'username')))
    if (item.login.totp) steps.append(button(t('fillCode'), event => fill(event,item,'otp')))
    if (steps.childElementCount) box.append(steps)
  }
  let group
  function field(label, value, hidden = false, kind = 'note') {
    if (!value) return
    if (!group) {
      group = el('div', null, 'fields')
      box.append(group)
    }
    const block = el('div', null, 'field')
    const val = el('div', hidden ? '••••••••••••' : value, hidden ? 'masked' : '')
    const body = el('div', null, 'fieldbody')
    body.append(el('small', label), val)
    block.append(icon(kind), body)
    if (hidden) {
      let revealed = false
      const toggle = glyphButton('eye', t('show', { label }), () => {
        revealed = !revealed
        val.textContent = revealed ? value : '••••••••••••'
        val.classList.toggle('masked', !revealed)
        toggle.replaceChildren(icon(revealed ? 'hide' : 'eye'))
        toggle.title = t(revealed ? 'hide' : 'show', { label })
        toggle.setAttribute('aria-label', toggle.title)
      })
      block.append(toggle)
    }
    if (hidden && typeof value === 'string') {
      block.append(glyphButton('enlarge', t('largeType', { label }), () => {
        if (vault && current === item && !document.hidden) largeType(label, value)
      }))
    }
    block.append(
      glyphButton('copy', t('copy', { label }), async () => {
        await navigator.clipboard.writeText(value)
        say(t('copied'))
      }),
    )
    group.append(block)
  }
  field(t('username'), item.login?.username, false, 'person')
  field(t('password'), item.login?.password, true, 'key')
  if (item.login?.totp) {
    const result = el('span')
    const otp = el('div', null, 'bar')
    const read = async () => {
      const { code, expires } = await totp(item.login.totp)
      if (!otp.isConnected || current !== item) return
      const left = Math.ceil((expires - Date.now()) / 1000)
      result.textContent = t('code', { code, seconds: Math.max(0, left) })
      codeTimer = setTimeout(() => {
        if (left > 1) read().catch(() => {})
        else result.textContent = t('expired')
      }, 1000)
    }
    otp.append(
      button(t('viewOTP'), async () => {
        clearTimeout(codeTimer)
        await read()
      }),
      result,
      button(t('copyOTP'), async () => {
        const { code } = await totp(item.login.totp)
        if (otp.isConnected && current === item) {
          await navigator.clipboard.writeText(code)
          say(t('copiedOTP'))
        }
      }),
    )
    box.append(otp)
  }
  group = null
  for (const u of item.login?.uris || []) field(t('url'), u.uri, false, 'globe')
  group = null
  const tags = tagsFor(item)
  if (tags.length) {
    const chips = el('div', null, 'itemTags')
    for (const tag of tags) {
      if (/["\r\n]/.test(tag)) continue
      chips.append(button('#' + tag, () => {
        $('query').value = 'tag:"' + tag + '"'
        render()
      }))
    }
    box.append(chips)
  }
  field(t('notes'), item.notes, true)
  function relatedButton(target) {
    return button(t('relatedOpen', {name:target.name}), event => {
      if (event.isTrusted && current === item && items.includes(target)) show(target)
    }, 'relatedItem')
  }
  for (const f of item.fields || []) {
    const meta = structure(f)
    if (!meta) {
      field(f.name || t('custom'), f.value, true)
      continue
    }
    if (meta.kind === 'anchor') continue
    group = null
    if (meta.kind === 'section') {
      box.append(el('h3', meta.value, 'itemSection'))
      continue
    }
    const target = links.targets.get(meta.value)
    if (!target || target === item) {
      box.append(el('p', t('relatedMissing'), 'relatedMissing'))
      continue
    }
    box.append(relatedButton(target))
  }
  group = null
  const labels = {
    number: t('number'),
    brand: t('brand'),
    cardholderName: t('cardholder'),
    expMonth: t('month'),
    expYear: t('year'),
    code: t('securityCode'),
    firstName: t('first'),
    lastName: t('last'),
    phone: t('phone'),
    email: t('email'),
    address1: t('address'),
    privateKey: t('privateKey'),
    publicKey: t('publicKey'),
    keyFingerprint: t('fingerprint'),
    fingerprint: t('fingerprint'),
    title: t('title'),
    middleName: t('middleName'),
    address2: t('address2'),
    address3: t('address3'),
    city: t('city'),
    state: t('state'),
    postalCode: t('postalCode'),
    country: t('country'),
    company: t('company'),
    ssn: t('ssn'),
    username: t('username'),
    passportNumber: t('passport'),
    licenseNumber: t('license'),
  }
  personalActions(box,item,labels)
  for (const [k, value] of Object.entries(item.card || item.identity || item.sshKey || {}))
    field(Object.hasOwn(labels, k) ? labels[k] : k, value, true)
  for (const kind of ['http', 'due', 'expired', 'duplicate', 'predictable', 'pattern', 'historical']) {
    if (report[kind].has(item.id)) box.append(el('p', t(kind + 'Warning')))
  }
  const incoming = links.incoming.get(item)
  if (incoming?.size) {
    const section = el('details', null, 'backlinks')
    section.append(el('summary', t('incomingLinks', {count:incoming.size})))
    for (const source of incoming) section.append(relatedButton(source))
    box.append(section)
  }
  if (report.reused.has(item.id)) box.append(el('p', t('reuseWarning')))
  if (vault.offline) {
    if (!draftProblem && canDraft(item)) {
      const draft = draftSummary.find(row => row.id===item.id)
      if (!draft || draft.status==='ready') {
        const editDraft = button(t(draft ? 'draftContinue' : 'draftEdit'), async () => {
          const v = vault
          const changes = draft ? await v.drafts().inspect(item.id,draft.version) : {}
          if (v===vault && current===item && !$('editor').open) edit({...item,...changes},draft?.version)
        }, 'draftEdit')
        box.append(editDraft)
      }
    }
    return
  }
  extras.detail(item)
  const star = glyphButton('star', item.favorite ? t('unfavorite') : t('favorite'), async () => {
    const v = vault
    await v.save({ ...item, favorite: !item.favorite })
    if (v === vault) {
      await refresh()
      const updated = items.find((i) => i.id === item.id)
      if (updated && [...$('rows').children].some((r) => r.dataset.id === item.id)) show(updated)
    }
  })
  star.setAttribute('aria-pressed', String(!!item.favorite))
  if (item.favorite) star.firstChild.classList.add('gold')
  head.append(star)
  if (item.type >= 1 && item.type <= 5) {
    const editButton = button(t('edit'), () => edit(item), 'editBtn')
    editButton.prepend(icon('edit'))
    head.append(editButton)
  }
  const foot = el('div', null, 'meta')
  const date = new Date(item.revisionDate)
  if (!isNaN(date))
    foot.append(
      el(
        'small',
        t('updated', {
          date: date.toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' }),
        }),
      ),
    )
  const del = glyphButton('trash', t('remove'), () =>
    ask(t('deletePrompt'), t('trashWindow') + (incoming?.size ? ' ' + t('affectedLinks', {count:incoming.size}) : ''), async () => {
      const v = vault
      await v.shelve(item, 'trash')
      if (v === vault) await refresh()
    }),
  )
  del.classList.add('danger')
  foot.append(del)
  box.append(foot)
}
const itemKinds = ['', 'login', 'secureNote', 'card', 'identity', 'sshKey']
const extraKeys = {
  card: ['cardholderName', 'number', 'brand', 'expMonth', 'expYear', 'code'],
  identity: [
    'title',
    'firstName',
    'middleName',
    'lastName',
    'username',
    'email',
    'phone',
    'company',
    'address1',
    'address2',
    'address3',
    'city',
    'state',
    'postalCode',
    'country',
    'ssn',
    'passportNumber',
    'licenseNumber',
  ],
  sshKey: ['publicKey', 'privateKey', 'keyFingerprint'],
}
const captions = {
  cardholderName: 'cardholder',
  expMonth: 'month',
  expYear: 'year',
  code: 'securityCode',
  firstName: 'first',
  lastName: 'last',
  address1: 'address',
  passportNumber: 'passport',
  licenseNumber: 'license',
  keyFingerprint: 'fingerprint',
}
// Input controls strip line breaks. Never save a browser-normalized value
// over an imported credential just because another field was edited.
function populate(field, original, label, preserved) {
  const value = original ?? ''
  field.value = value
  field.readOnly = field.tagName === 'INPUT' && field.value !== value
  if (field.readOnly) {
    field.value = ''
    field.setAttribute('aria-describedby', 'editorPreserved')
    preserved.push(t(label))
  } else field.removeAttribute('aria-describedby')
}
function edited(field, original) {
  if (field.readOnly) return false
  const value = original ?? ''
  // Textareas display CRLF as LF. Retain the exact original if untouched.
  return field.value !== (field.tagName === 'TEXTAREA' ? String(value).replace(/\r\n?/g, '\n') : value)
}
function renderFields(preserved = []) {
  const kind = itemKinds[Number($('kind').value)]
  $('newTemplate').hidden = vault.offline || !!editing || !!templateId || kind !== 'secureNote'
  $('loginFields').hidden = $('loginFields').disabled = kind !== 'login'
  const root = $('extraFields')
  root.replaceChildren()
  for (const key of extraKeys[kind] || []) {
    const label = el('label', t(captions[key] || key))
    const field = el(['privateKey', 'publicKey'].includes(key) ? 'textarea' : 'input')
    field.dataset.property = key
    field.autocomplete = 'off'
    field.spellcheck = false
    if (['number', 'code', 'ssn', 'passportNumber'].includes(key)) field.type = 'password'
    populate(field, editing?.[kind]?.[key], captions[key] || key, preserved)
    label.append(field)
    root.append(label)
  }
}
$('kind').onchange = () => renderFields()
$('applyTemplate').onclick = () => {
  if (vault.offline || editing || templateId || $('kind').value !== '2' || $('edit').querySelector('.primary').disabled) return
  const existing = customEditor.read()
  if (!existing) return
  const id = $('templateKind').value
  const fields = [...existing, ...templateFields(id, locale)]
  if (fields.length > 512) return say(t('fieldError'))
  customEditor.clear()
  customEditor = fieldEditor($('customFields'), fields, items)
  templateId = id
  if (id === 'document') {
    $('documentAttachment').disabled = $('documentPicker').hidden = false
    $('documentAttachment').required = true
  }
  $('kind').disabled = true
  $('newTemplate').hidden = true
  $('customFields').open = true
  $('customFields').querySelector('[data-value]')?.focus()
}
$('documentAttachment').onchange = () => {
  const selected = $('documentAttachment').files[0]
  if (!selected) return
  if (selected.size>1024*1024) {
    $('documentAttachment').value = ''
    say(t('largeAttachment'))
    return
  }
  if (!$('name').value) $('name').value = Array.from(selected.name).slice(0,180).join('')
}
function edit(item, version) {
  $('edit').querySelector('.primary').disabled = false
  editingDraft = version
  $('draftHint').hidden = !vault.offline
  $('genKeep').parentElement.hidden = vault.offline
  $('genList').parentElement.hidden = vault.offline
  $('saveLabel').textContent = t(vault.offline ? 'draftSave' : 'save')
  editing = item
  templateId = null
  $('templateKind').replaceChildren(...listTemplates(locale).map(({ id, name }) => new Option(name, id)))
  clearCustomEditor()
  customEditor = fieldEditor($('customFields'), item?.fields, items, item?.id)
  $('kind').value = String(item?.type || 1)
  $('kind').disabled = !!item
  const preserved = []
  renderFields(preserved)
  populate($('name'), item?.name, 'name', preserved)
  sites = siteEditor(item?.login?.uris)
  const origin = extension && !item && currentSite(activeTab)
  if (origin) {
    $('useCurrentSite').textContent = t('useSite', {origin})
    $('useCurrentSite').hidden = false
  }
  populate($('user'), item?.login?.username, 'username', preserved)
  populate($('secret'), item?.login?.password, 'password', preserved)
  const keepPassword = $('secret').readOnly
  $('generator').hidden = $('gen').hidden = keepPassword
  $('keepLabel').hidden = keepPassword || !item?.login?.password
  for (const entry of item?.passwordHistory || []) {
    if (typeof entry?.password !== 'string' || !entry.password || /[\r\n]/.test(entry.password)) continue
    const date = new Date(entry.lastUsedDate)
    const row = el('div', null, 'historyRow')
    const stamp = entry.lastUsedDate && Number.isFinite(+date) ? date.toLocaleString(locale) : t('oldPassword')
    const secret = el('span', '••••••••')
    let visible = false
    const toggle = button(t('show', { label: t('oldPassword') }), () => {
      visible = !visible
      secret.textContent = visible ? entry.password : '••••••••'
      toggle.textContent = t(visible ? 'hide' : 'show', { label: t('oldPassword') })
    })
    const use = button(t('usePrevious'), () => {
      $('secret').value = entry.password
      $('secret').focus()
    })
    toggle.type = use.type = 'button'
    use.disabled = keepPassword
    row.append(el('small', stamp), secret, toggle, use)
    $('historyRows').append(row)
    $('history').hidden = false
  }
  populate($('otp'), item?.login?.totp, 'otp', preserved)
  if (preserved.length) {
    $('editorPreserved').textContent = t('editorPreserved', { fields: preserved.join(' · ') })
    $('editorPreserved').hidden = false
  }
  $('notes').value = item?.notes || ''
  $('editor').showModal()
}
$('useCurrentSite').onclick = guard(async (event) => {
  if (!event.isTrusted || !extension || editing || !$('editor').open || !currentSite(activeTab)) return
  const draft=sites, tab=activeTab
  const [live]=await extensionApi.tabs.query({active:true,currentWindow:true})
  if (draft!==sites || tab!==activeTab || !$('editor').open || editing || $('kind').value!=='1') return
  const origin=currentSite(live)
  if (!origin || live.id!==tab.id || live.url!==tab.url) return say(t('siteChanged'))
  if ($('uri').value || $('sites').querySelectorAll('input').length!==1) return say(t('siteAlreadyEntered'))
  $('uri').value=origin
  if (!$('name').value) $('name').value=new URL(origin).host.slice(0,180)
  $('useCurrentSite').hidden=true
  $('user').focus()
})
$('add').onclick = () => edit(null)
$('draftAdd').onclick = event => {
  if (event.isTrusted && vault?.canCreateOffline && !draftProblem) edit(null)
}
let generationView = 0
function resetGenerated() {
  generationView++
  $('genRows').replaceChildren()
  $('genStatus').textContent = ''
}
async function generatedAction(action, arg) {
  const active = vault, editor = customEditor, before = $('secret').value
  const view = ++generationView
  const valid = () => view === generationView && active && active === vault && editor === customEditor &&
    $('editor').open && !$('loginFields').disabled && !$('secret').readOnly
  if (!valid()) return
  $('genStatus').textContent = ''
  try {
    const result = await active.generated(action, arg)
    if (!valid()) return
    if (action === 'recover') {
      if ($('secret').value !== before) return
      $('secret').type = 'password'
      $('secret').value = result
      $('secret').focus()
      return
    }
    $('genRows').replaceChildren()
    if (!result?.length) {
      $('genStatus').textContent = t('genEmpty')
      return
    }
    for (const { id, at, mode } of result) {
      const row = el('div', null, 'historyRow')
      const kind = mode === 'pin' ? 'PIN' : t(mode === 'words' ? 'genWords' : 'password')
      const use = button(t('usePrevious'), () => generatedAction('recover', id))
      use.type = 'button'
      row.append(el('small', kind + ' · ' + new Date(at).toLocaleString(locale)), use)
      $('genRows').append(row)
    }
  } catch {
    if (!valid()) return
    $('genRows').replaceChildren()
    $('genStatus').textContent = t(action === 'add' ? 'genNotSaved' : 'genUnavailable')
  }
}
$('genList').onclick = guard(() => generatedAction('list'))
$('genClear').onclick = () => {
  const editor = customEditor
  ask(t('genClear'), t('genClearHint'), () => {
    if (editor === customEditor) return generatedAction('clear')
  })
}
$('genMode').onchange = updateGeneratorMode
function updateGeneratorMode() {
  const mode = $('genMode').value
  $('genLength').value = mode === 'password' ? '24' : '6'
  $('genSets').hidden = mode !== 'password'
  for (const [id, key] of [['genUnit', 'genLength'], ['genError', 'genError']]) {
    const label = mode === 'words' ? (id === 'genUnit' ? 'genCount' : 'genWordsError') : key
    $(id).dataset.i18n = label
    $(id).textContent = t(label)
  }
  $('genError').hidden = true
}
$('genSymbols').onchange = () => {
  $('genExtended').disabled = !$('genSymbols').checked
  if ($('genExtended').disabled) $('genExtended').checked = false
}
$('gen').onclick = guard(async () => {
  if ($('secret').readOnly) return
  const value = $('genLength').value
  const length = /^[1-9]\d{0,2}$/.test(value) ? Number(value) : 0
  const mode = $('genMode').value
  const options = mode !== 'password' ? { mode, length } : {
    mode, length, lower: $('genLower').checked, upper: $('genUpper').checked,
    digits: $('genDigits').checked, symbols: $('genSymbols').checked,
    extendedSymbols: $('genExtended').checked, avoidAmbiguous: $('genAvoid').checked,
  }
  try {
    const value = generatePassword(options)
    $('secret').type = 'password'
    $('secret').value = value
    if ($('genKeep').checked) await generatedAction('add', {mode, value})
    $('genError').hidden = true
  } catch {
    $('generator').open = true
    $('genError').hidden = false
  }
})
$('cancel').onclick = () => $('editor').close()
$('editor').onclose = () => {
  if ($('editor').open) return
  clearCustomEditor()
  $('secret').type = 'password'
  $('generator').open = false
  $('genSets').hidden = false
  $('genExtended').disabled = false
  $('genError').hidden = true
  $('extraFields').replaceChildren()
  $('edit').reset()
  updateGeneratorMode()
  editing = null
}
$('edit').onsubmit = async event => {
  event.preventDefault()
  const activeEditor = customEditor, activeSites = sites, currentVault = vault, version = editingDraft
  const valid = () => currentVault === vault && activeEditor === customEditor &&
    activeSites === sites && version === editingDraft && $('editor').open
  const submit = $('edit').querySelector('.primary')
  if (!currentVault || !activeEditor || !activeSites || !valid() || submit.disabled) return
  submit.disabled = true
  try {
    await saveEditor(currentVault, activeEditor, activeSites, version, valid)
  } catch (error) {
    if (currentVault === vault && (valid() || !$('editor').open)) say(errorText(error))
  } finally {
    if (activeEditor === customEditor) submit.disabled = false
  }
}
async function saveEditor(currentVault, activeEditor, activeSites, version, valid) {
  const type = editing?.type || Number($('kind').value)
  const folderId = $('folderFilter').value
  const item = structuredClone(editing || { type, folderId: folderId && folderId !== '-' ? folderId : null })
  const fields = activeEditor.read()
  if (!fields) return
  if (fields.length || item.fields) item.fields = fields
  if (edited($('name'), item.name)) item.name = $('name').value
  if (edited($('notes'), item.notes)) item.notes = $('notes').value || null
  let validateOtp
  if (type === 1) {
    item.login ??= {}
    if (edited($('user'), item.login.username)) item.login.username = $('user').value
    if (edited($('secret'), item.login.password))
      updateLoginPassword(item, $('secret').value, $('keepPrevious').checked)
    if (edited($('otp'), item.login.totp)) {
      item.login.totp = $('otp').value.trim() || null
      validateOtp = item.login.totp
    }
    try {
      const rules = activeSites.read()
      if (rules.length || item.login.uris) item.login.uris = rules
    } catch {
      say(t('siteInvalid'))
      return
    }
  } else if (type === 2) item.secureNote = { type: 0 }
  else {
    const kind = itemKinds[type]
    item[kind] ??= {}
    for (const field of $('extraFields').querySelectorAll('[data-property]'))
      if (edited(field, item[kind][field.dataset.property])) item[kind][field.dataset.property] = field.value || null
  }
  const file = templateId === 'document' ? $('documentAttachment').files[0] : null
  if (file && !fields.some(f=>f.value?.trim())) {
    const name = templateFields('document',locale)[0].name
    const existing = fields.find(f=>f.name===name && f.type===1)
    if (existing) existing.value = file.name
    else fields.push({name,type:1,value:file.name})
    item.fields = fields
  }
  if (templateId) {
    try { Object.assign(item, buildTemplate(templateId, item)) }
    catch { say(t('templateInvalid')); return }
  }
  // Collect every control before yielding. An editor opened after Escape
  // must not supply credentials, site rules or the version of another draft.
  if (validateOtp) await totp(validateOtp)
  if (!valid()) return
  if (currentVault.offline) {
    if (file) throw Error('不支持的条目')
    await currentVault.drafts().stage(item,version)
  } else if (file) {
    if (file.size>1024*1024) return say(t('largeAttachment'))
    try {
      const row=await currentVault.saveDocument(item,file)
      if (row.attachments?.length !== 1) throw Error()
      const actual=await currentVault.storage().download(row,row.attachments[0])
      try {
        const expected=new Uint8Array(await file.arrayBuffer())
        try {
          if (expected.length!==actual.length || !expected.every((byte,i)=>byte===actual[i])) throw Error()
        } finally { expected.fill(0) }
      } finally { actual.fill(0) }
    } catch {
      if (valid()) say(t('checkDocument'))
      return
    }
  } else await currentVault.save(item)
  if (!valid()) return
  $('editor').close()
  await refresh()
  if (currentVault===vault && currentVault.offline) say(t('draftSaved'))
}
$('import').onclick = () => {
  if (vault && !vault.offline) $('migration').showModal()
}
$('cancelImport').onclick = () => $('migration').close()
$('pickImport').onclick = () => $('file').click()
$('file').onchange = guard(async () => {
  const v = vault,
    file = $('file').files[0]
  $('file').value = ''
  if (!file || !v || v.offline) return
  if (file.size > maxImportBytes) throw Error(t('migrationSize'))
  const bytes = new Uint8Array(await file.arrayBuffer())
  let data
  try {
    if (v !== vault) return
    data = await readImport(bytes)
  } finally {
    bytes.fill(0)
  }
  if (v !== vault) return
  let plan = await compareDocuments(v, importPreview(data, items), items)
  if (v !== vault) return
  const labels = {
    invalid: t('invalid'),
    shared: t('shared'),
    deleted: t('deleted'),
    reprompt: t('reprompt'),
    attachment: t('attachment'),
    passkey: t('passkey'),
    folder: t('folder'),
    unknown: t('unknown'),
    fieldConflict: t('fieldConflict'),
  }
  const update = () => {
    $('prompt').textContent = t(plan.items.length === 1 ? 'importOne' : 'importTitle', {
      count: plan.items.length,
    })
    $('importReport').hidden = false
    $('importSource').textContent = plan.source
    $('importNew').textContent = plan.items.length
    $('importDuplicates').textContent = plan.duplicates
    $('importSkipped').textContent = plan.unsupported
    $('yes').hidden = !plan.items.length
    $('yes').textContent = t('migrationSubmit')
    if (!plan.items.length) $('prompt').textContent = t('migrationNone')
    const reasons = Object.entries(plan.reasons)
      .map(([key, n]) => (labels[key] || key) + ' ' + n)
      .join(locale === 'en' ? ', ' : '、')
    $('explain').textContent = [reasons, plan.attached ? t('migrationAttached',{count:plan.attached,bytes:plan.attachedBytes}) : '', plan.documents ? t('migrationDocs', { count:plan.documents, bytes:plan.documentBytes }) : '', plan.mappedFolders ? t('migrationMapped', {count: plan.mappedFolders}) : '', t('migrationLocal')].filter(Boolean).join(' · ')
  }
  if ($('migration').open) $('migration').close()
  ask('', '', async () => {
    try {
      const count = await migrate(v, plan)
      say(t(count === 1 ? 'importedOne' : 'imported', { count }))
    } finally {
      if (v === vault) await refresh()
    }
  })
  $('mapLabel').hidden = !plan.reasons.folder
  $('folders').onchange = () => {
    if (plan.documents !== undefined) return
    plan = importPreview(data, items, { folderMode: $('folders').checked ? 'field' : 'skip' })
    update()
  }
  update()
})
document.addEventListener('keydown', (e) => {
  if ($('vault').hidden || document.querySelector('dialog[open]')) return
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
    e.preventDefault()
    if (matchMedia('(max-width:680px)').matches) show(current, false)
    $('query').focus()
    $('query').select()
  }
  if (e.key === 'Escape') {
    if ($('tools').classList.contains('open')) menu(false)
    else lockTogether()
  }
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
  if (!e.isComposing && e.key === 'Enter' && e.target === $('query') && current) show(current)
})

async function renderSettings() {
  const v = vault,
    enabled = await v.hasOffline?.(account)
  if (v !== vault) return
  $('description').textContent = account + ' · ' + v.origin
  $('pinProfile').hidden = web || v.offline || !v.origin.startsWith('https://')
  const pinned = bookmarks().some(row => row.origin === v.origin && row.email === account)
  $('pinProfile').textContent = t(pinned ? 'unpinProfile' : 'pinProfile')
  $('cache').textContent = enabled ? t('clearCache') : t('enableCache')
  $('touch').hidden = !Vault.touchSupported?.() || v.offline || v.touchEnabled?.()
  $('export').hidden = (!web && !extension) || !!v.offline
  if (!$('preferences').open) $('preferences').showModal()
}
$('settings').onclick = guard(renderSettings)
$('guides').onclick = () => {
  if (!vault || !$('preferences').open) return
  const active=vault
  const root=$('guideRows')
  root.replaceChildren()
  for (const item of items) {
    const options=signInOptions(item)
    if (!options.length) continue
    const card=el('section',null,'historyRow')
    card.append(el('h3',item.name))
    for (const {service,kind,url} of options) {
      const row=el('div',null,'guideLine')
      const label=t(kind,{service})
      const copy=button(t('guideCopy'),async event=>{
        if (!event.isTrusted || vault!==active || !$('guideDialog').open || !card.isConnected) return
        await navigator.clipboard.writeText(url)
        if (vault===active && card.isConnected) say(t('copied'))
      })
      copy.setAttribute('aria-label',label+' · '+t('guideCopy'))
      row.append(el('span',label),copy)
      card.append(row)
    }
    card.append(button(t('guideView'),event=>{
      if (!event.isTrusted || active!==vault || !items.includes(item) || !card.isConnected) return
      $('guideDialog').close()
      filter='all'
      $('folderFilter').value=''
      $('query').value=''
      render()
      show(item)
    }))
    root.append(card)
  }
  if (!root.childElementCount) root.append(el('p',t('guideEmpty')))
  $('preferences').close()
  $('guideDialog').showModal()
}
$('guideClose').onclick = () => $('guideDialog').close()
$('guideDialog').onclose = () => { if (!$('guideDialog').open) $('guideRows').replaceChildren() }
for (const picker of document.querySelectorAll('[data-language]')) {
  picker.onchange = guard(async () => {
    setLocale(picker.value)
    renderProfiles()
    applyLanguage()
    extras.languageChanged?.()
    if ($('folderFilter').options.length) {
      $('folderFilter').options[0].text = t('anyFolder')
      $('folderFilter').options[1].text = t('noFolder')
    }
    renderMode()
    $('message').hidden = true
    if (!$('vault').hidden && vault) {
      const selected = $('detail').parentElement.classList.contains('selected')
      const previous = current
      renderStatus(vault)
      render()
      if (previous) show(previous, selected)
      await renderSettings()
    }
  })
}
$('dismiss').onclick = () => $('preferences').close()
$('touch').onclick = guard(async () => {
  const v = vault
  await v.enableTouch(account)
  if (v !== vault) return
  $('preferences').close()
  say(t('touchEnabled'))
})
$('cache').onclick = guard(async () => {
  const v = vault,
    wasOffline = v.offline
  const enabled = await v.hasOffline(account)
  if (v !== vault) return
  if (enabled) await v.disableOffline(account)
  else {
    if (web) {
      if (!navigator.serviceWorker) throw Error(t('offlineUnsupported'))
      const reg = await navigator.serviceWorker.register('/sw.js')
      const installing = reg.installing
      if (installing)
        await new Promise((resolve, reject) => {
          const changed = () => {
            if (['activated', 'installed'].includes(installing.state)) resolve()
            if (installing.state === 'redundant') reject(Error(t('cacheFailed')))
          }
          installing.addEventListener('statechange', changed)
          changed()
        })
      if (!reg.active && !reg.waiting) throw Error(t('notReady'))
    }
    if (v !== vault) return
    await v.enableOffline()
  }
  if (v !== vault) return
  $('preferences').close()
  if (wasOffline) lock()
  else await refresh()
  say(enabled ? t('cacheDeleted') : t('cacheSaved'))
})
let archiveGeneration=0, archiveMode
function clearBackupCheck() {
  $('checkResult').hidden=true
  $('checkResult').textContent=''
}
$('archiveFile').onchange = $('archivePass').oninput = clearBackupCheck
for (const mode of ['export', 'restore','checkBackup'])
  $(mode).onclick = () => {
    const checking=mode==='checkBackup', restoring=mode!=='export'
    if (checking ? vault : !vault || vault.offline) return
    archiveGeneration++
    archiveMode=mode
    $('preferences').close()
    $('archiveForm').reset()
    clearBackupCheck()
    $('checkHint').hidden=!checking
    $('archiveTitle').textContent = checking?t('checkBackup'):restoring ? t('restoreTitle') : t('export')
    $('archiveSubmit').textContent = checking?t('checkBackup'):restoring ? t('previewRestore') : t('download')
    $('selectBackup').hidden = !restoring
    $('verifyBackup').hidden = restoring
    $('archiveFile').required = restoring
    $('archiveAgain').required = !restoring
    $('archive').showModal()
  }
$('archiveCancel').onclick = () => $('archive').close()
$('archive').onclose = () => {
  if ($('archive').open) return
  archiveGeneration++
  $('archiveForm').reset()
  clearBackupCheck()
}
$('archiveForm').onsubmit = guard(async () => {
  const v = vault, generation=archiveGeneration,
    pass = $('archivePass').value
  if (archiveMode==='checkBackup') {
    if (v || !$('archive').open) return
    const file=$('archiveFile').files[0]
    clearBackupCheck()
    if (!file || !file.size || file.size>32*1024*1024) throw Error(t('chooseBackup'))
    $('archivePass').value=''
    const active=()=>generation===archiveGeneration && $('archive').open && !vault &&
      $('archiveFile').files[0]===file && !$('archivePass').value
    try {
      const summary=await verifyBackup(await file.text(),pass)
      if (!active()) return
      $('archiveForm').reset()
      $('checkResult').textContent=t('backupChecked',summary)
      $('checkResult').hidden=false
    } catch(error) {
      if (active()) throw error
    }
    return
  }
  if (!v || !['export','restore'].includes(archiveMode)) return
  if ($('selectBackup').hidden) {
    if (pass !== $('archiveAgain').value) throw Error(t('backupMismatch'))
    const data = await createBackup(await v.list(), pass, v)
    if (generation!==archiveGeneration || v !== vault || !$('archive').open) return
    const link = el('a')
    link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
    link.download = 'keytomo-' + new Date().toISOString().slice(0, 10) + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    $('archive').close()
    return
  }
  const file = $('archiveFile').files[0]
  if (!file || file.size > 32 * 1024 * 1024) throw Error(t('chooseBackup'))
  const plan = await previewBackup(await file.text(), pass, await v.list(), v)
  if (generation!==archiveGeneration || v !== vault || !$('archive').open) return
  $('archive').close()
  const summary = t('backupCreated', { time: plan.createdAt, total: plan.total })
  if (!plan.items.length) {
    $('no').hidden = true
    $('confirm').addEventListener('close', () => { $('no').hidden = false }, { once: true })
    ask(t('exists'), summary, () => {})
    return
  }
  ask(
    t(plan.items.length === 1 ? 'restoreOne' : 'restoreCount', { count: plan.items.length }),
    summary + ' ' + t('skipCount', { count: plan.duplicates }),
    async () => {
      try {
        const count = await restoreBackup(v, plan)
        if (v === vault) say(t(count === 1 ? 'restoredOne' : 'restored', { count }))
      } finally {
        if (v === vault) await refresh()
      }
    },
  )
})

function afterDeletion(v) {
  if (v !== vault) return
  if (!web && v.origin.startsWith('https://')) {
    try { rememberProfile(localStorage, v.origin, account, false) } catch {}
    renderProfiles()
  }
  if (saved('endpoint') === v.origin && saved('email') === account) {
    try {
      localStorage.removeItem('email')
      localStorage.removeItem('endpoint')
    } catch {}
  }
  lockTogether()
  $('email').value = ''
  if (!web) $('server').value = ''
  creating = web
  renderMode()
}
function recoveryPreview(v) {
  if (!v || v.offline || (!web && !extension) || !/^http:\/\/127\.0\.0\.1(?::[1-9]\d{0,4})?$/.test(v.origin))
    return false
  // Reject equivalent URL spellings (including numeric aliases) in the popup.
  const entered = $('server').value.trim()
  return entered === v.origin || entered === v.origin + '/'
}
const extras = setupExtras({ recoveryPreview, getVault: () => vault, getItems: () => items, refresh, lock: lockTogether, say, guard, ask, afterDeletion })
