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

export function setupExtras({ getVault, refresh, lock, say, guard, ask, afterDeletion }) {
  const $ = (id) => document.getElementById(id)
  const panel = element('dialog', null, { id: 'vaultTools' })
  document.body.append(panel)
  let generation = 0
  function clear() {
    generation++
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
      try {
        await fn()
      } finally {
        delete form.dataset.busy
      }
    })
  }
  async function sessions() {
    const { main, v, live } = view(labels.sessions)
    main.append(element('p', labels.sessionNote))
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
  async function security() {
    const { main, v, live } = view(labels.account)
    const status = await v.security()
    if (!live()) return
    main.append(
      element(
        'p',
        [
          text('在线会话', 'Sessions', 'セッション') + ' ' + status.sessions,
          status.twoFactorEnabled
            ? text('剩余恢复码', 'Remaining recovery codes', '残りの復旧コード') +
              ' ' +
              status.recoveryCodesRemaining
            : text('尚未开启两步验证', 'Two-step login is off', '二段階認証は無効です'),
        ].join(' · '),
      ),
    )
    for (const mode of [status.twoFactorEnabled ? 'disable' : 'enable', 'change', 'revoke']) {
      main.append(button(labels[mode], () => securityAction(mode, status)))
    }
    main.append(button(labels.sessions, sessions))
    main.append(button(labels.erase, () => eraseAccount(status), 'danger'))
  }
  function eraseAccount(status) {
    const { main, v, live } = view(labels.erase)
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
  async function versions(item) {
    const { main, v, live } = view(labels.versions)
    const state = await v.versions(item)
    if (!live()) return
    const notice = text(
      '仅在开启后记录字段修改，最多保存 50 个旧版本，可能含密码和验证码密钥。附件、文件夹和版本列表不在版本快照内。常规备份不含版本列表。',
      'Record field edits from now on. Up to 50 old versions may include passwords and verification secrets. Files and folders stay separate. Regular backups exclude this version list.',
      '有効化後の変更を最大 50 件保存します。パスワードや認証用シークレットを含みます。添付、フォルダーと履歴一覧は対象外です。通常のバックアップに履歴一覧は含まれません。')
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
  const actions = element('div')
  function translate() {
    labels = translations()
    actions.replaceChildren(button(labels.account, security), button(labels.folders, manage),
      button(labels.archive, () => shelf('archive')), button(labels.trash, () => shelf('trash')))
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
    languageChanged: translate,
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
