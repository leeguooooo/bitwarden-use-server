import { personalAccess } from './personal-access.js'
import {activityLabels,denialCount} from './activity.js'
import { structure } from './fields.js'
import { teamTitle, setupTeam } from './team-manager.js'
import { prepareShare, prepareMailShare, checkReceiver } from './share.js'
import { duplicateItem } from './backup.js'
import { locale, t } from './i18n.js'

// Only this module owns the dynamic dialogs. Never interpret vault values as HTML.
const text = (...variants) => variants[locale === 'ja' ? 2 : locale === 'en' ? 1 : 0]
function element(tag, value, attrs = {}) {
  const node = document.createElement(tag)
  if (value != null) node.textContent = value
  Object.assign(node, attrs)
  return node
}
const translations = () => ({
  share: text('创建分享链接','Create share link','共有リンクを作成'),
  shares: text('有效分享链接','Active share links','有効な共有リンク'),
  copyLink: text('复制链接','Copy link','リンクをコピー'),
  revokeShare: text('撤销链接','Revoke link','リンクを無効にする'),
  views: text('查看次数','Views','表示回数'),
  versions: text('条目版本', 'Item versions', '項目の履歴'),
  enableVersions: text('开启版本记录', 'Start version history', '履歴を有効化'),
  clearVersions: text('关闭并清除历史版本', 'Turn off and erase versions', '履歴を無効化して削除'),
  inspectVersion: text('查看更改', 'Review changes', '変更を確認'),
  restoreVersion: text('恢复此版本', 'Restore this version', 'この版を復元'),
  archive: text('归档', 'Archive', 'アーカイブ'),
  trash: text('回收站', 'Trash', 'ゴミ箱'),
  archiveInfo: text('归档后不再参与填充或常规备份。', 'Archived items are excluded from autofill and regular backups.', 'アーカイブは自動入力と通常のバックアップの対象外です。'),
  trashInfo: text('30 天内可恢复。回收站不包含在常规备份中。', 'Restore within 30 days. Trash is excluded from regular backups.', '30 日以内に復元できます。通常のバックアップには含まれません。'),
  moveArchive: text('移到归档', 'Move to archive', 'アーカイブへ移動'),
  emptyShelf: text('暂无条目', 'No items here', '項目はありません'),
  stored: text('归档日期', 'Archived', '保存日'),
  expires: text('到期日期', 'Expires', '期限'),
  restoreItem: text('恢复条目', 'Restore item', '項目を復元'),
  purge: text('永久删除条目', 'Delete permanently', '項目を完全に削除'),
  sessions: text('管理登录会话', 'Manage sessions', 'ログインセッション管理'),
  currentSession: text('当前登录', 'This session', '現在のセッション'),
  signOut: text('撤销此次登录', 'Revoke session', 'このログインを取り消す'),
  sessionNote: text('每条记录代表一次登录。撤销后无法继续同步，已保存的离线副本仍可使用。',
    'Each row is one login. Revoking it stops sync. Saved offline copies remain available.',
    '各行は1回のログインです。取り消すと同期が停止します。保存済みのオフラインコピーは残ります。'),
  account: text('账户安全', 'Account security', 'アカウントの安全性'),
  folders: text('管理文件夹', 'Manage folders', 'フォルダー管理'),
  storage: text('文件夹和附件', 'Folder and attachments', 'フォルダーと添付ファイル'),
  current: text('当前主密码', 'Current master password', '現在のマスターパスワード'),
  otp: text('验证器中的新验证码', 'Fresh authenticator code', '認証アプリの新しいコード'),
  close: text('关闭', 'Close', '閉じる'),
  enable: text('开启两步验证', 'Enable two-step login', '二段階認証を有効にする'),
  disable: text('关闭两步验证', 'Disable two-step login', '二段階認証を無効にする'),
  erase: text('删除账户', 'Delete account', 'アカウントを削除'),
  resetAccess: text('撤销全部链接和会话', 'Revoke all links and sessions', 'すべてのリンクとセッションを無効化'),
  revoke: text('退出所有设备', 'Sign out all devices', '全端末からログアウト'),
  change: text('修改主密码', 'Change master password', 'マスターパスワードを変更'),
  save: text('保存', 'Save', '保存'),
  remove: text('删除', 'Delete', '削除'),
  download: text('下载', 'Download', 'ダウンロード'),
  upload: text('上传附件', 'Upload attachment', 'ファイルを添付'),
  folder: text('文件夹', 'Folder', 'フォルダー'),
  folderName: text('文件夹名称', 'Folder name', 'フォルダー名'),
  create: text('新建文件夹', 'Create folder', 'フォルダーを作成'),
})
let labels = translations()

const recoveryKinds = new Map([
  ['enabled', 'recoveryEnabled'], ['replaced', 'recoveryReplaced'], ['revoked', 'recoveryRevoked'],
  ['authorized', 'recoveryAuthorized'], ['recovered', 'recoveryRecovered'], ['invalidated', 'recoveryInvalidated'],
])
const deliveries = new Map([
  ['unconfigured', 'recoveryUnconfigured'], ['pending', 'recoveryPending'],
  ['delivered', 'recoveryDelivered'], ['failed', 'recoveryFailed'],
])
// Never accept copy, markup, labels or URLs from the service. Unknown payloads
// are not equivalent to an empty activity history.
function recoveryRows(value) {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > 50) return null
  const ids = new Set(), rows = []
  for (const row of value) {
    if (!row || typeof row.id !== 'string' || !/^[0-9a-f]{32}$/.test(row.id) || ids.has(row.id) ||
        !Number.isSafeInteger(row.at) || row.at < 0 || row.at > 8640000000000000 ||
        !recoveryKinds.has(row.kind) || !deliveries.has(row.delivery)) return null
    ids.add(row.id)
    rows.push({ kind: recoveryKinds.get(row.kind), at: row.at, delivery: deliveries.get(row.delivery) })
  }
  return rows
}

export function setupExtras({ getVault, refresh, lock, say, guard, ask, afterDeletion, recoveryPreview }) {
  const $ = (id) => document.getElementById(id)
  const panel = element('dialog', null, { id: 'vaultTools' })
  document.body.append(panel)
  let generation = 0
  function detachFeedback() {
    // say() moves the shared live region into the foreground dialog. Preserve
    // it across dynamic panel replacements so errors cannot interrupt lock.
    const output = panel.querySelector('#message')
    if (output) {
      output.hidden = true
      output.textContent = ''
      document.body.append(output)
    }
  }
  function clear() {
    generation++
    detachFeedback()
    panel.close()
    panel.replaceChildren()
  }
  panel.addEventListener('close', () => {
    if (!panel.open) clear()
  })
  function button(label, action, cls = '') {
    const b = element('button', label, { type: 'button', className: cls })
    b.onclick = guard(action)
    return b
  }
  function view(title) {
    const v = getVault()
    if (!v || v.offline) throw Error('请先在线登录')
    const stamp = ++generation
    const live = () => panel.open && v === getVault() && generation === stamp
    $('preferences').close()
    const main = element('div', null, { className: 'toolBody' })
    const header = element('div', null, { className: 'bar' })
    header.append(element('h2', title), button(labels.close, clear))
    detachFeedback()
    panel.replaceChildren(header, main)
    if (!panel.open) panel.showModal()
    return { main, v, live }
  }
  function field(form, label, type = 'password', extra = {}) {
    const input = element('input', null, { type, required: true, autocomplete: 'off', ...extra })
    const wrapper = element('label', label)
    wrapper.append(input)
    form.append(wrapper)
    return input
  }
  function submit(form, label, fn) {
    const b = element('button', label, { type: 'submit', className: 'primary' })
    form.append(b)
    form.onsubmit = guard(async () => {
      if (form.dataset.busy) return
      form.dataset.busy = '1'
      form.inert = true
      try {
        await fn()
      } finally {
        form.inert = false
        delete form.dataset.busy
      }
    })
  }
  async function unsuccessful() {
    const copy=activityLabels(locale)
    const {main,v,live}=view(copy.denials)
    main.append(element('p',copy.denialNote),button(labels.sessions,sessions))
    let rows
    try { rows=(await v.loginDenials()).data }
    catch {
      if (live()) main.append(element('p',copy.failed,{role:'alert'}))
      return
    }
    if (!live()) return
    if (!rows.length) return main.append(element('p',copy.denialsEmpty))
    if (rows.some(row=>row.secondFactor)) main.append(element('p',copy.factorWarning,{role:'alert'}))
    const list=element('div',null,{id:'denialRows'})
    let index=0
    const older=button(copy.more,append)
    function append() {
      if (!live()) return
      for(const row of rows.slice(index,index+25)) {
        const card=element('div',null,{className:'shelfRow'})
        const range=new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short'})
        card.append(element('strong',range.formatRange(new Date(row.at),new Date(row.at+900000))))
        if (row.credentials) card.append(element('small',copy.passwordDenied+' · '+denialCount(row.credentials)))
        if (row.secondFactor) card.append(element('small',copy.factorDenied+' · '+denialCount(row.secondFactor)))
        list.append(card)
      }
      index+=25
      older.hidden=index>=rows.length
    }
    main.append(list,older)
    append()
  }
  async function activity() {
    const copy=activityLabels(locale)
    const {main,v,live}=view(copy.title)
    const range=element('select',null,{id:'activityRange'})
    for (const key of ['all','day','week']) range.append(new Option(copy[key],key))
    const label=element('label',copy.range)
    label.append(range)
    const notice=element('p',copy.note)
    const results=element('div',null,{id:'activityRows'})
    const gap=element('p',copy.gap,{hidden:true})
    const older=button(copy.more,()=>draw(false))
    older.hidden=true
    main.append(notice,button(labels.sessions,sessions),button(copy.denials,unsuccessful),label,gap,results,older)
    let history,visible=0
    function draw(reset=true) {
      if (!live() || !history) return
      const days=range.value==='day'?1:range.value==='week'?7:0
      const start=days ? Date.now()-days*86400000 : 0
      const rows=history.data.filter(row=>row.at>=start)
      if (reset) visible=0
      const end=Math.min(visible+25,rows.length)
      results.replaceChildren()
      if (!rows.length) results.append(element('p',copy.none))
      for (const row of rows.slice(0,end)) {
        const card=element('div',null,{className:'shelfRow'})
        card.append(element('strong',copy[row.kind]),
          element('small',new Date(row.at).toLocaleString(locale)))
        if (row.sessionId) card.append(element('small',
          (row.current?labels.currentSession+' · ':'')+'#'+row.sessionId.slice(0,12)))
        results.append(card)
      }
      older.hidden=end>=rows.length
      visible=end
    }
    range.disabled=true
    try { history=await v.sessionEvents() }
    catch {
      if (live()) results.append(element('p',copy.failed,{role:'alert'}))
      return
    }
    if (!live()) return
    range.disabled=false
    gap.hidden=!history.gap
    range.onchange=()=>draw()
    draw()
  }
  async function sessions() {
    const { main, v, live } = view(labels.sessions)
    main.append(element('p', labels.sessionNote),button(activityLabels(locale).title,activity))
    const rows = await v.sessions()
    if (!live()) return
    for (const row of rows) {
      const card = element('div', null, { className: 'shelfRow' })
      const title = row.current ? labels.currentSession : '#' + row.id.slice(0, 12)
      card.append(element('strong', title))
      const showDate = (caption, iso) => {
        if (iso) card.append(element('small', caption + ' · ' + new Date(iso).toLocaleString(locale)))
      }
      showDate(text('登录时间', 'Signed in', 'ログイン日時'), row.signedInAt)
      showDate(text('上次刷新', 'Last refreshed', '最終更新'), row.refreshedAt)
      showDate(text('可续期至', 'Renewable until', '更新期限'), row.refreshExpiresAt)
      if (!row.current) card.append(button(labels.signOut, () => {
        if (!live()) return
        clear()
        ask(labels.signOut, title + ' · ' + labels.sessionNote, async () => {
          if (v !== getVault()) return
          await v.revokeSession(row.id)
          if (v === getVault()) await sessions()
        })
      }))
      main.append(card)
    }
  }
  let alertRead = 0, alerts, migrationRequired = false, backlog = 0
  const renderedAlerts = new WeakMap()
  function showRecovery() {
    const latest = alerts?.[0]
    const message = migrationRequired ? t('recoveryMigration') : latest ? t('recoveryLatest', {
      event: t(latest.kind), time: new Date(latest.at).toLocaleString(locale),
    }) : alerts === null ? t('recoveryUnavailable') : ''
    if ($('recoveryLatest').textContent !== message) $('recoveryLatest').textContent = message
    $('recoveryNotice').hidden = !message
    const box = panel.querySelector('#recoveryEvents')
    if (!box) return
    const signature = JSON.stringify([locale, migrationRequired, backlog, alerts === undefined ? false : alerts])
    if (renderedAlerts.get(box) === signature) return
    renderedAlerts.set(box, signature)
    box.hidden = !migrationRequired && alerts === undefined
    box.replaceChildren()
    if (box.hidden) return
    box.append(element('h3',t('recoveryEvents'),{id:'recoveryHeading'}))
    if (migrationRequired) return box.append(element('p',t('recoveryMigration')))
    if (alerts === null) return box.append(element('p',t('recoveryUnavailable')))
    if (!alerts.length) return box.append(element('p',t('recoveryNoEvents')))
    box.append(element('p',t('recoveryCheck')),element('p',t('recoveryDeliveryNote')))
    if (backlog) box.append(element('p',t('recoveryBacklog',{count:backlog})))
    const list = element('ol',null,{tabIndex:0})
    list.setAttribute('aria-labelledby','recoveryHeading')
    for (const event of alerts) {
      const row = element('li'), date = new Date(event.at)
      row.append(element('strong',t(event.kind)),
        element('time',date.toLocaleString(locale),{dateTime:date.toISOString()}),
        element('small',t(event.delivery),{className:event.delivery === 'recoveryFailed' ? 'deliveryFailed' : ''}))
      list.append(row)
    }
    box.append(list)
  }
  function clearRecovery() {
    alertRead++
    alerts = undefined
    backlog = 0
    migrationRequired = false
    showRecovery()
  }
  function acceptRecovery(v, read, status) {
    if (read !== alertRead || getVault() !== v || !recoveryPreview(v)) return
    migrationRequired = status?.recoveryMigrationRequired === true
    const count = status?.recoveryUndelivered
    backlog = Number.isSafeInteger(count) && count>0 ? count : 0
    alerts = recoveryRows(status?.recoveryAlerts)
    showRecovery()
  }
  async function checkRecovery(v) {
    if (getVault() !== v || !recoveryPreview(v) || navigator.onLine === false) return
    const read = ++alertRead
    try {
      acceptRecovery(v, read, await v.security())
    } catch {
      // Optional on the drill server. A failed background read cannot prevent unlock.
      if (alerts !== undefined) acceptRecovery(v, read, {recoveryAlerts:null})
    }
  }
  $('recoveryReview').onclick = guard(() => {
    if (recoveryPreview(getVault())) return security()
  })
  async function security() {
    const { main, v, live } = view(labels.account)
    const read = ++alertRead
    const status = await v.security()
    if (!live()) return
    const count = n => Number.isSafeInteger(n) && n >= 0 ? n : '—'
    if (recoveryPreview(v)) {
      main.append(element('section',null,{id:'recoveryEvents',hidden:true}))
      if (read === alertRead) acceptRecovery(v, read, status)
      else showRecovery()
    }
    main.append(
      element(
        'p',
        [
          text('在线会话', 'Sessions', 'セッション') + ' ' + count(status.sessions),
          status.twoFactorEnabled
            ? text('剩余恢复码', 'Remaining recovery codes', '残りの復旧コード') +
              ' ' +
              count(status.recoveryCodesRemaining)
            : text('尚未开启两步验证', 'Two-step login is off', '二段階認証は無効です'),
        ].join(' · '),
      ),
    )
    for (const mode of [status.twoFactorEnabled ? 'disable' : 'enable', 'change', 'revoke']) {
      main.append(button(labels[mode], () => securityAction(mode, status)))
    }
    const copy=activityLabels(locale)
    const reviewDenials=button(copy.denials,unsuccessful)
    main.append(button(labels.sessions, sessions), button(copy.title,activity),reviewDenials)
    if (status.canResetAccess)
      main.append(button(labels.resetAccess, () => securityAction('resetAccess', status), 'danger'))
    main.append(button(labels.erase, () => eraseAccount(status), 'danger'))
    // Keep the session controls usable even if an older server lacks history.
    // Append the notice after the actions to avoid moving a focused button.
    const notice=element('p',null,{id:'factorNotice',role:'status',hidden:true})
    main.append(notice)
    Promise.resolve().then(()=>v.loginDenials()).then(({currentBucket,data})=>{
      if (!live()) return
      const recent=data.find(row=>row.secondFactor && row.at>=currentBucket-95*900000)
      if (!recent) return
      const interval=new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short'})
      notice.textContent=copy.factorWarning+' '+interval.formatRange(new Date(recent.at),new Date(recent.at+900000))+
        ' · '+denialCount(recent.secondFactor)
      notice.hidden=false
      reviewDenials.setAttribute('aria-label',copy.denials)
      reviewDenials.setAttribute('aria-describedby',notice.id)
      reviewDenials.classList.add('reviewDenials')
    }).catch(()=>{
      if (!live()) return
      notice.textContent=copy.failed
      notice.hidden=false
    })
  }
  function eraseAccount(status) {
    const { main, v, live } = view(labels.erase)
    main.append(element('p',t('draftResetNotice')))
    if (status.canDeleteAccount !== true) {
      main.append(element('p', text('此服务器不支持删除账户，请先更新服务端。',
        'Update this server to enable account deletion.',
        'アカウントを削除するにはサーバーを更新してください。')))
      return
    }
    const form = element('form')
    main.append(element('strong', $('description').textContent), element('p', text(
      '这会永久删除本服务上的账户、条目、文件夹和附件，并退出所有设备。请先备份。其他设备的离线副本、独立备份、本机通行密钥及云服务历史备份不会自动删除。',
      'Permanently delete this account, items, folders and attachments on this server and sign out all devices. Back up first. Offline copies on other devices, separate backups, device passkeys and hosting snapshots remain.',
      'このサーバーのアカウント、項目、フォルダー、添付ファイルを完全に削除し、全端末からログアウトします。事前にバックアップしてください。別端末のオフラインコピー、独立したバックアップ、端末のパスキー、クラウドの履歴は残ります。',
    )), form)
    const password = field(form, labels.current)
    const otp = status.twoFactorEnabled ? field(form, labels.otp, 'password', {
      inputMode: 'numeric', pattern: '[0-9]{6}',
    }) : null
    const confirmation = field(form, text('输入 DELETE 确认永久删除', 'Type DELETE to confirm permanent deletion',
      '完全に削除するには DELETE と入力'), 'text', { pattern: 'DELETE', spellcheck: false, autocapitalize: 'off' })
    submit(form, text('永久删除', 'Delete permanently', '完全に削除'), async () => {
      if (!live() || confirmation.value !== 'DELETE') return
      try {
        const result = await v.deleteAccount(password.value, confirmation.value, otp?.value || '')
        if (!result?.deleted) throw Error()
        if (v !== getVault()) return
        clear()
        afterDeletion(v)
        say(result.clearOfflineManually
          ? text('账户已删除，请手动清除本机离线副本。','Account deleted. Clear this device’s offline copy manually.','削除しました。この端末のオフラインコピーは手動で消去してください。')
          : text('账户已删除。', 'Account deleted.', 'アカウントを削除しました。'))
      } finally {
        form.reset()
      }
    })
    form.querySelector('button').classList.add('danger')
  }
  async function securityAction(mode, status) {
    const { main, v, live } = view(labels[mode])
    const form = element('form')
    let enrollment, next, repeat, challenge
    if (mode === 'enable') {
      enrollment = await v.beginTotp()
      if (!live()) return
      main.append(
        element(
          'p',
          text(
            '把下方密钥手动添加到验证器。请离线保存一次性恢复码。',
            'Add this key to your authenticator. Save the single-use recovery codes offline.',
            'このキーを認証アプリに追加し、使い捨ての復旧コードをオフラインで保管してください。',
          ),
        ),
        element('code', enrollment.secret),
        element('pre', enrollment.recoveryCodes.join('\n')),
      )
      field(
        form,
        text('已单独保存恢复码', 'I saved the recovery codes separately', '復旧コードを別に保存しました'),
        'checkbox',
      )
    }
    main.append(
      element(
        'p',
        text(
          '确认后所有设备都会退出，请重新登录。',
          'This signs out all devices. Sign in again afterwards.',
          '実行後はすべての端末で再ログインが必要です。',
        ),
      ),
      form,
    )
    const current = field(form, labels.current)
    let confirmation
    if (mode === 'resetAccess') {
      main.prepend(element('p',t('draftResetNotice')))
      main.prepend(element('p', text(
        '所有成员和访客链接、临时分享、附件下载票据将永久失效。团队变量和个人条目保留。恢复访问需要重新邀请。其他设备上的离线副本和已复制的值仍可使用。',
        'All member and guest links, temporary shares and attachment tickets will stop working permanently. Items and variables stay intact. Invite members again to restore access. Other offline copies and copied values remain usable.',
        '全員のリンク、共有リンクと添付のダウンロード権を無効にします。項目と変数は保持され、再招待が必要です。別端末のオフラインコピーと取得済みの値は残ります。'
      )))
      confirmation = field(form, text('输入 RESET 确认','Type RESET to confirm','RESET と入力して確認'),
        'text', {pattern:'RESET',spellcheck:false})
    }
    if (mode === 'change') {
      next = field(
        form,
        text(
          '新主密码，至少 14 个字符',
          'New master password, 14+ characters',
          '新しいマスターパスワード、14文字以上',
        ),
        'password',
        { minLength: 14 },
      )
      repeat = field(form, text('确认新主密码', 'Repeat new password', '新しいパスワードを確認'))
    }
    if (status.twoFactorEnabled || enrollment) {
      const optional = mode === 'disable'
      if (optional)
        form.append(
          element(
            'p',
            text(
              '刚使用恢复码登录时可留空。',
              'Leave blank only after a fresh recovery-code login.',
              '復旧コードでログインした直後のみ空欄にできます。',
            ),
          ),
        )
      challenge = field(form, labels.otp, 'password', {
        required: !optional,
        inputMode: 'numeric',
        pattern: '[0-9]{6}',
      })
    }
    submit(form, labels[mode], async () => {
      if (!live()) return
      if (next && next.value !== repeat.value) {
        say(text('两次密码不一致', 'Passwords do not match', 'パスワードが一致しません'))
        return
      }
      const pass = current.value,
        code = challenge?.value.trim() || ''
      try {
        let result
        if (mode === 'enable') await v.enableTotp(pass, enrollment, code)
        else if (mode === 'disable') await v.disableTotp(pass, code)
        else if (mode === 'change') result = await v.changePassword(pass, next.value, code)
        else if (mode === 'resetAccess') result = await v.resetAccess(pass, confirmation.value, code)
        else await v.revokeSessions(pass, code)
        if (v === getVault()) {
          clear()
          lock()
          if (result?.clearOfflineManually)
            say(
              text(
                '请手动清除旧离线快照',
                'Manually clear the old offline snapshot',
                '古いオフラインデータを手動で削除してください',
              ),
            )
          else
            say(
              text(
                '已退出，请重新登录。验证码请等下一轮。',
                'Signed out. Use a fresh code to sign in again.',
                'ログアウトしました。新しいコードでログインしてください。',
              ),
            )
        }
      } finally {
        form.reset()
      }
    })
  }
  async function manage() {
    const { main, v, live } = view(labels.folders)
    const storage = v.storage()
    const folders = await storage.folders()
    if (!live()) return
    for (const folder of [...folders, null]) {
      const form = element('form')
      const input = field(form, labels.folderName, 'text', { value: folder?.name || '', maxLength: 160 })
      submit(form, folder ? labels.save : labels.create, async () => {
        if (!live() || !input.value.trim()) return
        if (folder) await storage.renameFolder(folder, input.value.trim())
        else await storage.createFolder(input.value.trim())
        if (live()) await manage()
      })
      if (folder)
        form.append(
          button(labels.remove, () => {
            clear()
            ask(
              labels.remove + ' · ' + folder.name,
              text('条目将移到未分类。', 'Items will be unfiled.', '項目は未分類になります。'),
              async () => {
                await storage.removeFolder(folder)
                if (v === getVault()) await refresh()
              },
            )
          }),
        )
      main.append(form)
    }
  }
  async function shares() {
    const { main, v, live } = view(labels.shares)
    const { data } = await v.request('/v1/shares')
    if (!live()) return
    if (!data.length) main.append(element('p', labels.emptyShelf))
    for (const share of data) {
      if (!/^[a-f0-9]{64}$/.test(share.id)) continue
      const tag = '#' + share.id.slice(0,12)+(share.emailBound===true ? ' · '+text('需要验证邮箱','Email verification required','メール確認が必要') : share.recipientBound===true
        ? ' · '+text('指定浏览器','Selected browser','指定ブラウザー') : '')
      const card = element('div',null,{ className:'shelfRow' })
      card.append(element('strong',tag), element('small',new Date(share.createdAt).toLocaleString(locale)),
        element('small',labels.expires+' · '+new Date(share.expiresAt).toLocaleString(locale)),
        element('small',labels.views+' · '+share.remainingViews+'/'+share.maxViews),
        button(labels.revokeShare, () => {
          if (!live()) return
          clear()
          ask(labels.revokeShare, tag, async () => {
            if (getVault() !== v) return
            await v.request('/v1/shares/'+share.id,'DELETE')
            if (getVault() === v) await shares()
          })
        }))
      main.append(card)
    }
  }
  function createShare(item) {
    if (!personalAccess(item)) return say(t('personalOnly'))
    const { main, v, live } = view(labels.share)
    const form = element('form')
    const choices = []
    function offer(label,value) {
      if (typeof value !== 'string' || !value) return
      const wrapper = element('label',null,{className:'shareChoice'})
      const box = element('input',null,{type:'checkbox'})
      wrapper.append(box,element('span',label))
      form.append(wrapper)
      choices.push({box,label,value})
    }
    const message=element('p')
    main.append(element('strong',item.name),message)
    const audience=select(text('谁可以领取','Who can open this link','受け取り方法'),[
      ['any',text('持有链接的人','Anyone with the link','リンクを知る人')],
      ['browser',text('指定浏览器','Selected browser','指定ブラウザー')],
    ])
    audience.id='shareAudience'
    const mailLabel=text('指定邮箱','Email verification','メール確認')
    const mailOption=new Option(mailLabel,'email')
    mailOption.disabled=true
    audience.add(mailOption)
    const mail=element('label',text('收件人邮箱','Recipient email','受取人のメールアドレス'),{hidden:true})
    const addressInput=element('input',null,{id:'shareEmail',type:'email',maxLength:254,autocomplete:'off',
      spellcheck:false,dir:'ltr',disabled:true})
    mail.append(addressInput)
    form.append(mail)
    v.request('/v1/share-options').then(options=>{
      if (live() && options?.email===true) mailOption.disabled=false
    }).catch(()=>{ /* No implicit downgrade when the server cannot send codes. */ })
    const setup=element('section',null,{id:'recipientSetup',hidden:true})
    const address=v.origin+'/share'
    const code=element('textarea',null,{id:'recipientCode',rows:3,maxLength:1100,
      autocomplete:'off',spellcheck:false,dir:'ltr'})
    const label=element('label',text('公开接收码','Public receiving code','公開受取コード'))
    label.append(code)
    const fingerprint=element('code',null,{id:'recipientFingerprint',dir:'ltr'})
    const verified=element('input',null,{type:'checkbox',id:'recipientConfirmed'})
    const confirm=element('label',null,{className:'shareChoice'})
    confirm.append(verified,element('span',text('我已通过另一条可信渠道与对方核对指纹',
      'I verified this fingerprint through another trusted channel','別の信頼できる手段で指紋を照合しました')))
    const prompt=element('p',text('请对方用自己的常用浏览器打开以下地址，获取接收码并发给你。',
      'Ask the recipient to open this address in their own browser and send you the receiving code.',
      '相手に次のアドレスを普段のブラウザーで開いてもらい、受取コードを送ってもらってください。'))
    setup.append(prompt,element('small',address,{dir:'ltr'}),button(text('复制接收页地址','Copy setup address','受取ページをコピー'),async()=>{
      if (!live()) return
      await navigator.clipboard.writeText(address)
      if (live()) say(t('copied'))
    }),label,fingerprint,confirm)
    form.append(setup)
    let approvedCode='', revision=0
    const clearReceiver=()=>{
      revision++
      approvedCode=''
      verified.checked=false
      verified.disabled=true
      fingerprint.textContent=''
    }
    audience.onchange=()=>{
      clearReceiver()
      code.value=''
      mail.hidden=audience.value!=='email'
      addressInput.disabled=mail.hidden
      addressInput.required=!mail.hidden
      addressInput.value=''
      setup.hidden=audience.value!=='browser'
      if (!mail.hidden) {
        message.textContent=text('请核对邮箱。收件人申请时，服务器和邮件服务会处理该地址并发送验证码。请用其他渠道传递链接。撤销不能收回已读取的内容。',
          'Check the address. When a code is requested, the server and mail provider process this email. Send the link separately. Revocation cannot recall copies.',
          '宛先を確認してください。コード申請時にサーバーとメール配信事業者がアドレスを処理します。リンクは別の経路で送ってください。取得済みのコピーは回収できません。')
        return
      }
      message.textContent=setup.hidden ? text(
        '完整链接包含解密密钥，转发后其他人也能领取。修改原条目不会更新分享，撤销无法收回副本。',
        'The link contains the decryption key. Anyone with it can read the copy. Edits do not update it and revocation cannot recall copies.',
        'リンクには復号鍵が含まれ、転送先でも読めます。元の編集は反映されず、取得済みのコピーは回収できません。')
        : text('仅持有指定密钥的浏览器可领取。不验证姓名或邮箱。修改原条目不影响副本，撤销不能收回已读取的内容。',
          'Requires the chosen browser key. This does not verify a name or email. Edits and revocation cannot recall copies.',
          '指定のブラウザー鍵が必要です。氏名やメールの確認は行いません。編集や取り消しで取得済みのコピーは回収できません。')
    }
    audience.onchange()
    code.oninput=async()=>{
      clearReceiver()
      const view=revision, input=code.value.trim()
      if (!input) return
      try {
        const checked=await checkReceiver(v.origin,input)
        if (!live() || view!==revision || setup.hidden || input!==code.value.trim()) return
        approvedCode=input
        fingerprint.textContent=checked.fingerprint
        verified.disabled=false
      } catch {
        if (live() && view===revision) fingerprint.textContent=text('请使用本站的完整接收码',
          'Use a complete code from this server.','このサーバーの完全な受取コードを入力してください。')
      }
    }
    offer(t('name'),item.name)
    offer(t('username'),item.login?.username)
    offer(t('password'),item.login?.password)
    for (const [i,rule] of (item.login?.uris || []).entries()) offer(t('url')+' '+(i+1),rule.uri)
    offer(t('notes'),item.notes)
    for (const [i,field] of (item.fields || []).entries())
      if (!structure(field) && [0,1,2].includes(field.type)) offer((field.name || t('custom'))+' · '+(i+1),field.value)
    function select(label,values) {
      const wrapper=element('label',label)
      const picker=element('select')
      for (const [id,name] of values) picker.add(new Option(name,String(id)))
      wrapper.append(picker)
      form.append(wrapper)
      return picker
    }
    const expiry=select(labels.expires,[[900,text('15 分钟','15 minutes','15 分')],[3600,text('1 小时','1 hour','1 時間')],
      [86400,text('1 天','1 day','1 日')],[604800,text('7 天','7 days','7 日')]])
    const views=select(labels.views,[[1,'1'],[3,'3'],[5,'5'],[10,'10']])
    main.append(form)
    submit(form, labels.share, async () => {
      if (!live() || !personalAccess(item)) return
      const selected = choices.filter(x=>x.box.checked).map(x=>[x.label,x.value])
      if (!selected.length) return say(text('请勾选要分享的内容','Select at least one field','共有する項目を選択してください'))
      const maxViews = Number(views.value), ttlSeconds = Number(expiry.value)
      const bound=audience.value==='browser'
      const byMail=audience.value==='email'
      if (byMail && (mailOption.disabled || addressInput.disabled || !addressInput.value || !addressInput.validity.valid))
        return say(text('请核对收件人邮箱','Check the recipient email.','宛先を確認してください。'))
      if (!['any','browser','email'].includes(audience.value) ||
          (bound && (!approvedCode || !verified.checked || verified.disabled || approvedCode!==code.value.trim())))
        return say(text('请先核对接收码指纹','Verify the receiving code fingerprint first.','受取コードの指紋を確認してください。'))
      const view=revision
      const share=byMail ? await prepareMailShare(v.origin,selected,addressInput.value) :
        await prepareShare(v.origin,selected,bound?approvedCode:null)
      if (!live() || view!==revision || !personalAccess(item)) return
      let link,record
      try {
        record=await v.request('/v1/shares','POST',{...share.body,maxViews,ttlSeconds})
        if (!live() || view!==revision) return
        link=v.origin+'/share'+await share.fragment(record)
      } catch (error) {
        if (!live()) return
        if (byMail && [400,404,405,422,503].includes(error?.httpStatus))
          return say(text('请核对邮箱格式及服务端邮件配置。未改发普通链接。',
            'Check the address and server mail settings. No public link was requested.',
            'メールアドレスとサーバー設定を確認してください。通常リンクには切り替えていません。'))
        if (bound && [400,404,405].includes(error?.httpStatus)) {
          return say(text('服务端拒绝了指定浏览器分享，请核对版本。未改为普通链接。',
            'The server rejected browser-bound sharing. Check its version. No public link was requested.',
            'サーバーがブラウザー指定共有を拒否しました。バージョンを確認してください。通常リンクには切り替えていません。'))
        }
        if (error?.httpStatus && error.httpStatus<500) throw error
        main.replaceChildren(element('p',text('未能确认创建结果，请先检查有效分享，再决定是否重试。',
          'Creation could not be confirmed. Check active shares before retrying.',
          '作成結果を確認できません。再試行する前に有効な共有を確認してください。')),button(labels.shares,shares))
        return
      }
      if (!live() || view!==revision) return
      const output=element('input',null,{readOnly:true,value:link,autocomplete:'off',spellcheck:false})
      output.setAttribute('aria-label',labels.share)
      main.replaceChildren(element('strong','#'+record.id.slice(0,12)+(byMail?' · '+mailLabel:bound
        ? ' · '+text('指定浏览器','Selected browser','指定ブラウザー') : '')),element('p',text(
        '关闭后无法再次查看链接。可在管理中撤销。','The link is shown only once. Revoke it from Settings.',
        'この画面を閉じるとリンクを再表示できません。設定から取り消せます。')),
        output,button(labels.copyLink,async () => {
          if (!live()) return
          await navigator.clipboard.writeText(link)
          if (live()) say(t('copied'))
        }))
    })
  }
  async function versions(item) {
    const { main, v, live } = view(labels.versions)
    const state = await v.versions(item)
    if (!live()) return
    const notice = text(
      '仅在开启后记录字段修改，最多保存 50 个旧版本，可能含密码和验证码密钥。可选择恢复原文件夹位置。附件保持现状。常规备份不含版本列表。',
      'Record field edits from now on. Up to 50 old versions may include passwords and verification secrets. You can restore the original folder location. Attachments stay unchanged. Regular backups exclude this version list.',
      '有効化後の変更を最大 50 件保存します。パスワードや認証用シークレットを含みます。元のフォルダーに戻せます。添付は変わりません。通常のバックアップに履歴一覧は含まれません。')
    main.append(element('p', item.name), element('p', notice))
    const action = state.enabled ? labels.clearVersions : labels.enableVersions
    main.append(button(action, () => {
      if (!live()) return
      clear()
      ask(action, state.enabled ? text('所有已存版本会永久清除。', 'All saved versions will be erased permanently.', '保存した履歴は完全に削除されます。') : notice, async () => {
        if (v !== getVault()) return
        await v.versionTracking(item, !state.enabled)
        if (v === getVault()) await refresh()
      })
    }, state.enabled ? 'danger' : ''))
    if (state.enabled && !state.data.length) main.append(element('p', labels.emptyShelf))
    for (const version of state.data) {
      const row = element('div', null, { className: 'shelfRow' })
      const date = new Date(version.savedAt).toLocaleString(locale)
      row.append(element('strong', date), button(labels.inspectVersion, async () => {
        const old = await v.readVersion(item, version.id)
        if (!live()) return
        const { main: preview, live: valid } = view(labels.inspectVersion)
        preview.append(element('strong', old.name), element('p', date))
        const properties = [
          ['name', item.name, old.name], ['notes', item.notes, old.notes], ['password', item.login?.password, old.login?.password],
          ['username', item.login?.username, old.login?.username], ['url', item.login?.uris, old.login?.uris],
          ['custom', item.fields, old.fields], ['passwordHistory', item.passwordHistory, old.passwordHistory],
          ['otp',item.login?.totp,old.login?.totp], ['card',item.card,old.card],
          ['identity',item.identity,old.identity], ['sshKey',item.sshKey,old.sshKey], ['favorites',item.favorite,old.favorite],
        ]
        const changes = properties.filter(([,now,then]) => JSON.stringify(now ?? null) !== JSON.stringify(then ?? null))
        preview.append(element('p', text('有变化的字段', 'Changed fields', '変更した項目') + ' · ' + (changes.map(([k]) => t(k)).join(' / ') || '—')))
        if (old.folderId !== (item.folderId ?? null)) {
          const unfiled = text('未分类', 'Unfiled', '未分類')
          const folder = old.folderId === null ? {name: unfiled} :
            (await v.storage().folders().catch(() => [])).find(row => row.id === old.folderId)
          if (!valid()) return
          if (!folder) preview.append(element('p',text(
            '无法确认原文件夹，只能恢复内容。', 'Original folder unavailable. You can restore fields only.',
            '元のフォルダーを確認できません。内容のみ復元できます。')))
          else {
            const destination = old.folderId === null ? unfiled : '「' + folder.name + '」 · ' + folder.id
            const move = text('恢复内容和原位置','Restore fields and original location','内容と元の場所を復元')
            const detail = text('替换当前内容，保留现有附件。恢复到 ', 'Replace current fields and keep attachments. Restore to ',
              '現在の内容を置き換え、添付は保持します。復元先 ') + destination
            preview.append(element('p',text('原位置','Original location','元の場所') + ' · ' + destination), button(move, () => {
              if (!valid()) return
              clear()
              ask(move, detail, async () => {
                if (getVault() !== v) return
                await v.restoreVersion(item, version.id, old.folderId)
                if (getVault() === v) await refresh()
              })
            }))
          }
        }
        preview.append(button(labels.restoreVersion, () => {
          if (!valid()) return
          clear()
          ask(labels.restoreVersion, text(
            '替换当前内容，保留现有文件夹和附件。不会修改网站上的密码。',
            'Replace the current fields and keep the present folder and attachments. Website passwords will not change.',
            '内容を復元し、現在のフォルダーと添付を保持します。サイトのパスワードは変わりません。'
          ), async () => {
            if (getVault() !== v) return
            await v.restoreVersion(item, version.id)
            if (getVault() === v) await refresh()
          })
        }), button(labels.versions, () => versions(item)))
      }))
      main.append(row)
    }
  }
  async function files(item) {
    const { main, v, live } = view(labels.storage)
    const storage = v.storage()
    const folders = await storage.folders()
    if (!live()) return
    const folderField = element('label', labels.folder)
    const picker = element('select')
    picker.append(new Option(text('未分类', 'Unfiled', '未分類'), ''))
    for (const folder of folders) picker.append(new Option(folder.name, folder.id))
    picker.value = item.folderId || ''
    folderField.append(picker)
    async function commit(job) {
      if (!live()) return
      await job()
      if (!live()) return
      clear()
      await refresh()
    }
    main.append(
      element('p', item.name),
      folderField,
      button(labels.save, () => commit(() => v.save({ ...item, folderId: picker.value || null }))),
      button(labels.folders, manage),
    )
    for (const attachment of item.attachments || []) {
      main.append(
        element('p', attachment.fileName),
        button(labels.download, async () => {
          const bytes = await storage.download(item, attachment)
          if (!live()) return
          const a = element('a', null, {
            download: attachment.fileName.replace(/[\\/\x00-\x1f]/g, '_'),
            href: URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' })),
          })
          a.click()
          setTimeout(() => URL.revokeObjectURL(a.href), 30000)
        }),
        button(labels.remove, () => {
          clear()
          ask(labels.remove, attachment.fileName, async () => {
            await storage.removeAttachment(item, attachment)
            if (v === getVault()) await refresh()
          })
        }),
      )
    }
    const form = element('form')
    const input = field(form, labels.upload + ' · 1 MiB', 'file')
    submit(form, labels.upload, () => commit(() => storage.upload(item, input.files[0])))
    main.append(form)
    if (personalAccess(item) && (item.type === 1 || item.type === 2)) main.append(button(labels.share, () => createShare(item)))
    main.append(button(labels.versions, () => versions(item)))
    const duplicate = text('创建副本', 'Duplicate item', '項目を複製')
    main.append(button(duplicate, () => {
      if (!live()) return
      clear()
      ask(duplicate, text(
        '将在原文件夹复制全部字段、密码历史、验证码密钥和附件。两个条目会生成相同的验证码。',
        'Copy fields, password history, verification secrets and attachments into the same folder. Both entries generate the same codes.',
        '同じフォルダーに項目、パスワード履歴、認証用シークレットと添付ファイルを複製します。認証コードは同じです。'
      ), async () => {
        if (v !== getVault()) return
        const suffix = text('副本', 'copy', 'コピー')
        await duplicateItem(v, item, item.name + ' (' + suffix + ')')
        if (v === getVault()) await refresh()
      })
    }))
    main.append(button(labels.moveArchive, () => {
      if (!live()) return
      clear()
      ask(labels.moveArchive, labels.archiveInfo, async () => {
        if (v !== getVault()) return
        await v.shelve(item, 'archive')
        if (v === getVault()) await refresh()
      })
    }))
  }
  async function shelf(bucket) {
    const { main, v, live } = view(labels[bucket])
    main.append(element('p', bucket === 'trash' ? labels.trashInfo : labels.archiveInfo))
    const records = await v.shelf(bucket)
    if (!live()) return
    if (!records.length) main.append(element('p', labels.emptyShelf))
    for (const record of records) {
      const row = element('div', null, { className: 'shelfRow' })
      const date = new Date(record.expiresAt || record.storedAt).toLocaleDateString(locale)
      row.append(element('strong', record.name),
        element('small', (record.expiresAt ? labels.expires : labels.stored) + ' · ' + date))
      const change = (purge) => {
        if (!live()) return
        clear()
        ask(purge ? labels.purge : labels.restoreItem, record.name, async () => {
          if (v !== getVault()) return
          if (purge) await v.purgeShelved(record, bucket)
          else await v.restoreShelved(record, bucket)
          if (v !== getVault()) return
          await refresh()
        })
      }
      row.append(button(labels.restoreItem, () => change(false)), button(labels.purge, () => change(true), 'danger'))
      main.append(row)
    }
  }
  const team = setupTeam({element, view, button, field, submit, say, clear, ask, getVault})
  const actions = element('div')
  function translate() {
    labels = translations()
    actions.replaceChildren(button(labels.account, security), button(labels.folders, manage),
      button(labels.archive, () => shelf('archive')), button(labels.trash, () => shelf('trash')), button(labels.shares, shares), button(teamTitle(),team))
  }
  translate()

  $('description').after(actions)
  $('preferences').addEventListener('beforetoggle', () => {
    actions.hidden = !!getVault()?.offline
  })
  $('settings').addEventListener('click', () => {
    actions.hidden = !!getVault()?.offline
  })
  return {
    clear,
    checkRecovery,
    clearRecovery,
    languageChanged() {
      translate()
      showRecovery()
    },
    detail(item) {
      labels = translations()
      if (!getVault()?.offline)
        $('detail').append(
          button(
            labels.storage + (item.attachments?.length ? ' · ' + item.attachments.length : ''),
            () => files(item),
            'storageAction',
          ),
        )
    },
  }
}
