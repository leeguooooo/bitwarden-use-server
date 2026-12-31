import { createBackup, previewBackup, restoreBackup, verifyBackup } from './backup.js'
import { t, errorText } from './i18n.js'

// Every operation belongs to one dialog opening and one set of inputs.
export function setupBackupDialog({ $, getVault, say, ask, el, refresh }) {
  let archiveGeneration=0, archiveMode, backupCheckTimer
  function clearBackupCheck() {
    $('checkResult').hidden=true
    $('checkResult').textContent=''
  }
  function invalidateArchive() {
    archiveGeneration++
    clearTimeout(backupCheckTimer)
    clearBackupCheck()
    $('archiveSubmit').disabled=false
  }
  // The system file chooser may temporarily hide the WebView. Keep its
  // dialog alive, but discard any password, status or pending verification.
  function concealBackupCheck() {
    if (!$('archive').open || archiveMode!=='checkBackup') return
    $('archivePass').value=''
    invalidateArchive()
  }
  function changeArchiveInput() {
    invalidateArchive()
    if (archiveMode==='checkBackup' && $('archivePass').value)
      backupCheckTimer=setTimeout(concealBackupCheck,120000)
  }
  $('archiveFile').onchange = $('archivePass').oninput = $('archiveAgain').oninput = changeArchiveInput
  for (const mode of ['export', 'restore','checkBackup'])
    $(mode).onclick = () => {
      const checking=mode==='checkBackup', restoring=mode!=='export', v=getVault()
      if (checking ? v : !v || v.offline) return
      invalidateArchive()
      archiveMode=mode
      $('preferences').close()
      $('archiveForm').reset()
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
    invalidateArchive()
    $('archiveForm').reset()
  }
  $('archiveForm').onsubmit = async event => {
    event.preventDefault()
    if (!$('archive').open || $('archiveSubmit').disabled) return
    const v=getVault(), generation=++archiveGeneration
    const active=()=>generation===archiveGeneration && v===getVault() && $('archive').open
    $('archiveSubmit').disabled=true
    clearTimeout(backupCheckTimer)
    try { await submitArchive(v,active) }
    catch (error) { if (active()) say(errorText(error)) }
    finally { if (active()) $('archiveSubmit').disabled=false }
  }
  async function submitArchive(v,active) {
    const pass=$('archivePass').value
    if (archiveMode==='checkBackup') {
      if (v || !$('archive').open) return
      const file=$('archiveFile').files[0]
      clearBackupCheck()
      $('archivePass').value=''
      if (!file || !file.size || file.size>32*1024*1024) throw Error(t('chooseBackup'))
      const text=await file.text()
      if (!active()) return
      const summary=await verifyBackup(text,pass)
      if (!active()) return
      $('archiveForm').reset()
      $('checkResult').textContent=t('backupChecked',summary)
      $('checkResult').hidden=false
      backupCheckTimer=setTimeout(concealBackupCheck,120000)
      return
    }
    if (!v || !['export','restore'].includes(archiveMode)) return
    if ($('selectBackup').hidden) {
      if (pass !== $('archiveAgain').value) throw Error(t('backupMismatch'))
      const records=await v.list()
      if (!active()) return
      const data = await createBackup(records, pass, v)
      if (!active()) return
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
    const text=await file.text()
    if (!active()) return
    const records=await v.list()
    if (!active()) return
    const plan = await previewBackup(text, pass, records, v)
    if (!active()) return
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
          if (v!==getVault()) return
          const count = await restoreBackup(v, plan)
          if (v === getVault()) say(t(count === 1 ? 'restoredOne' : 'restored', { count }))
        } finally {
          if (v === getVault()) await refresh()
        }
      },
    )
  }
  return { invalidateArchive, concealBackupCheck }
}
