#!/usr/bin/env node
import { personalAccess } from '../ui/personal-access.js'
import {activityOptions,activityCommand} from './activity.mjs'
import { generateCommand, generateHelp } from './generate.mjs'
import { taskCommand, validTaskArgs, validMemberTaskArgs, memberTaskCommand } from './tasks.mjs'
import { machineCommand, machineProfile, validMachineArgs } from './machines.mjs'
import { teamCommand, validTeamArgs, teamHelp } from './team.mjs'
import { linkArgs, linkCommand } from './links.mjs'
import { versionCommand, versionArgs } from './versions.mjs'
import { shelfCommand, validShelfArgs } from './shelf.mjs'
import { attachment, validAttachmentArgs, createDocument, validDocumentArgs } from './attachment.mjs'
import { serverCommand } from './server.mjs'
import { referenceCommand, validReferenceArgs } from './reference.mjs'
import { grantsCommand } from './grants.mjs'
import { runOnce, validRunArgs } from './agent.mjs'
import { recoveryCommand } from './recovery.mjs'
import { login, account } from './account.mjs'
import { language, translator, CliError, describeError } from './language.mjs'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readImport, importPreview, maxImportBytes } from '../ui/migration.js'
import { existsSync, openSync, closeSync, readSync, fstatSync, constants, readFileSync, mkdirSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { fork, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { totp } from '../ui/totp.js'
import { review, signInOptions } from '../ui/review.js'
import { createBackup, previewBackup, restoreBackup, verifyBackup } from '../ui/backup.js'
import { Vault, endpoint } from '../ui/client.js'
import { compareDocuments, password, search, migrate } from '../ui/tools.js'
const home = join(homedir(), '.bwu-next')
const profile = join(home, 'profile.json')
const argv = process.argv.slice(2)
const override = argv[0] === '--lang' ? argv.splice(0, 2)[1] ?? '' : undefined
let lang
try {
  lang = language(process.env, override)
} catch {
  console.error('Use --lang en, ja or zh-CN.')
  process.exit(2)
}
const t = translator(lang)
let [cmd = 'help', ...args] = argv
if (cmd === 'server' && ['backup', 'restore'].includes(args[0])) cmd = args.shift()
let rl,
  muted = true,
  vault
const safe = (text) =>
  String(text ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
async function ask(label, secret = false, signal) {
  if (signal?.aborted) throw new CliError(t('cancel'))
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw new CliError(t('tty'))
  if (!rl) {
    rl = createInterface({
      input: process.stdin,
      terminal: true,
      historySize: 0,
      output: new Writable({
        write(chunk, encoding, done) {
          if (!muted) process.stderr.write(chunk)
          done()
        },
      }),
    })
    rl.on('SIGINT', () => rl.close())
  }
  const abort = new AbortController()
  const stop = () => abort.abort()
  rl.once('close', stop)
  signal?.addEventListener('abort', stop, { once: true })
  muted = secret
  process.stderr.write(label + ' ')
  try {
    return await rl.question('', { signal: abort.signal })
  } catch (e) {
    if (abort.signal.aborted) throw new CliError(t('cancel'))
    throw e
  } finally {
    rl.off('close', stop)
    signal?.removeEventListener('abort', stop)
    muted = true
    if (secret) process.stderr.write('\n')
  }
}
function deploy(options = []) {
  rl?.close()
  rl = null
  return new Promise((resolve, reject) => {
    const child = fork(
      fileURLToPath(new URL('../scripts/deploy.mjs', import.meta.url)),
      ['--apply', ...options],
      {
        cwd: fileURLToPath(new URL('../', import.meta.url)),
        env: { ...process.env, KEYTOMO_LANG: lang },
      },
    )
    let result
    child.on('message', (data) => {
      if (data.origin) result = data
    })
    child.on('error', reject)
    child.on('exit', (code) =>
      code === 0 && result ? resolve(result) : reject(new CliError(t('deployFailed'))),
    )
  })
}
async function setup() {
  console.error(t('setup'))
  const mode = await ask(t('choose'))
  if (!['1', '2', '3'].includes(mode)) throw new CliError(t('cancel'))
  if (mode === '3') {
    const where = await ask(t('region'))
    const origin = where === 'us' ? null : where === 'eu' ? 'https://api.bitwarden.eu' : endpoint(where)
    const email = (await ask(t('email'))).trim()
    if (!email.includes('@')) throw new CliError(t('badEmail'))
    const name = 'bwu-' + crypto.randomUUID().slice(0, 12)
    for (const [k, v] of Object.entries({ email, base_url: origin })) {
      if (!v) continue
      const r = spawnSync('bitwarden-use', ['config', 'set', k, v], {
        stdio: 'inherit',
        env: { ...process.env, RBW_PROFILE: name },
      })
      if (r.status !== 0) throw new CliError(t('install'))
    }
    console.log(t('profile') + '\nexport RBW_PROFILE=' + name + '\nbwu login\nbwu sync')
    return
  }
  if (mode === '2' && (await ask(t('confirmDeploy'))) !== 'deploy') throw new CliError(t('cancel'))
  const deployed = mode === '2' ? await deploy() : null
  const origin = endpoint(deployed?.origin || (await ask(t('root'))))
  vault = new Vault(origin)
  const info = await vault.request('/v1/info')
  if (info.protocol !== 1) throw new CliError(t('incompatible'))
  const email = (await ask(t('email'))).trim().toLowerCase()
  const code = info.registration ? deployed?.setup || (await ask(t('setupCode'), true)) : null
  const pass = await ask(t('master'), true)
  if (info.registration) {
    if (pass !== (await ask(t('repeat'), true))) throw new CliError(t('mismatch'))
    await vault.setup(email, pass, code)
  }
  await login(vault, email, pass, ask, t)
  const count = (await vault.list()).length
  mkdirSync(home, { mode: 0o700, recursive: true })
  const temp = profile + '.' + crypto.randomUUID()
  writeFileSync(temp, JSON.stringify({ origin, email }), { mode: 0o600, flag: 'wx' })
  renameSync(temp, profile)
  console.log(t('connected', origin, count))
}
function help() {
  console.log(t('usage') + '  keytomo [--lang en|ja|zh-CN] <command>')
  console.log('  setup | login | unlock | sync | list | search <' + t('fragment') + '>')
  console.log('  get <' + t('lookup') + '> [--reveal] | code <' + t('lookup') + '> | review [--options]')
  console.log('  add [--folder ID] | remove <ID> | logout')
  console.log('  search  title:… user:… tag:… site:… file:… type:login is:favorite is:untagged has:file has:otp')
  console.log('          after:YYYY-MM-DD before:YYYY-MM-DD (UTC) -tag:… sort:recent|oldest|title')
  console.log('  archive list | archive move <ID> | archive restore <ID> | archive purge <ID>')
  console.log('  trash list | trash move <ID> | trash restore <ID> | trash purge <ID>')
  console.log(t('shelfHelp'))
  console.log(generateHelp(t))
  console.log('  status [--json] | accounts --site <https://…> [--json]')
  console.log('  grant request --site <https://…> --item <UUID> [--frame <https://…>] [--project NAME] [--reason TEXT] [--caller NAME]')
  console.log('  grant wait <REQUEST_ID> [--timeout 120] | grant list | grant revoke <ID> | grant log [--after N]')
  console.log('  grant devices | grant pair --device <UUID> --name NAME --key <BASE64> | grant unpair <UUID>')
  console.log('  grant answer <REQUEST_ID> --choice once|today|always|retry|deny --device <UUID> --signature <BASE64>')
  console.log('  sessions | revoke-session <ID>')
  console.log('  activity [--from YYYY-MM-DD] [--until YYYY-MM-DD] [--after N | --failures] [--json]')
  console.log('  links list <ID> | links add|remove <ID> <TARGET_ID>')
  console.log('  versions list|enable|disable <ID> | versions restore <ID> <VERSION_ID> [--with-folder]')
  console.log(teamHelp(lang))
  console.log('  task inbox | task request <TASK_ID>')
  console.log('  task list | task grant <RESOURCE_ID> <MEMBER_ID> <ACTION> <MINUTES>')
  console.log('  task bind <TASK_ID> -- <PROGRAM> [args...]')
  console.log('  task cancel <TASK_ID> | task approve <TASK_ID>')
  console.log(t('taskHelp'))
  console.log('  machine list | machine history <ID> | machine revoke <ID> | machine run <ID>')
  console.log('  machine issue <RESOURCE_ID> <MEMBER_ID> <ACTION> <MINUTES> <LIMIT> -- <PROGRAM> [args...]')
  console.log('  machine rotate <ID> <MINUTES> <LIMIT> -- <PROGRAM> [args...]')
  console.log(t('machineHelp'))
  console.log('  team-preview  ' + t('teamPreview'))
  console.log('  document add <'+t('file')+'> [--folder ID]')
  console.log('  verify-backup <'+t('file')+'>')
  console.log('  import <JSON|CSV|1PUX> [--map-folders] [--preview] | backup <' + t('file') + '> | restore <' + t('file') + '>')
  console.log('  read kt://<UUID>/{username|password|notes|field/<NAME>} [--reveal]')
  console.log('  inject <' + t('file') + '> [--reveal]')
  console.log(t('referenceHelp'))
  console.log('  run <UUID> -- <' + t('agentPath') + '> [args...]')
  console.log('  attachment list <ID> | attachment upload <ID> <' + t('file') + '>')
  console.log('  attachment download <ID> <FILE_ID> <' + t('file') + '> | attachment remove <ID> <FILE_ID>')
  console.log(t('folder') + '  folder list | folder create')
  console.log(t('account') + '  security | change-password | revoke-sessions | reset-access')
  console.log(
    '  server status | server doctor | server upgrade | server backup <JSON> | server restore <JSON>',
  )
  if (process.env.KEYTOMO_RECOVERY_PREVIEW === '1') {
    console.log('  recovery status | recovery alerts | recovery enable <FILE> | recovery check <FILE> | recovery revoke | recovery restore <FILE> [--new-device]')
    console.log(t('recoveryLocal'))
  }
  console.log(t('notice'))
}

function readExport(path) {
  let fd, bytes
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
    const stat = fstatSync(fd)
    if (!stat.isFile() || !stat.size) throw Error()
    if (stat.size > maxImportBytes) throw new CliError(t('migrationSize'))
    bytes = new Uint8Array(stat.size + 1)
    let offset = 0
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset)
      if (!count) break
      offset += count
    }
    if (offset !== stat.size) throw Error()
    return bytes.subarray(0, offset)
  } catch (e) {
    bytes?.fill(0)
    throw e instanceof CliError ? e : new CliError(t('input'))
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

async function main() {
  if (['help', '--help', '-h'].includes(cmd)) return help()
  if (['status', 'accounts', 'grant'].includes(cmd)) {
    process.exitCode = await grantsCommand(cmd, args, { lang, safe, configured: existsSync(profile) })
    return
  }
  if (cmd === 'verify-backup') {
    if (args.length!==1 || !args[0] || args[0].startsWith('-')) throw new CliError(t('invalid'))
    const data=readExport(args[0])
    try {
      const pass=await ask(t('backupPassword'),true)
      const summary=await verifyBackup(new TextDecoder('utf-8',{fatal:true}).decode(data),pass)
      console.log(t('backupCreated',summary.createdAt))
      console.log(t('backupChecked',summary.total,summary.attachments,summary.bytes))
    } finally { data.fill(0) }
    return
  }
  if (cmd === 'recovery') return console.log(await recoveryCommand(args, { profile, ask, t }))
  if (cmd === 'task' && validMemberTaskArgs(args)) return memberTaskCommand(args,{ask,t})
  if (cmd === 'generate') return console.log(generateCommand(args, t))
  const noArgs = [
    'setup',
    'logout',
    'login',
    'unlock',
    'sync',
    'security',
    'change-password',
    'revoke-sessions',
    'reset-access',
    'review',
    'team-preview',
    'sessions',
  ]
  const ok =
    (cmd === 'activity' && !!activityOptions(args)) ||
    (cmd === 'revoke-session' && args.length === 1 && /^[a-f0-9]{32}$/.test(args[0])) ||
    (cmd === 'server' && args.length === 1 && ['status', 'doctor', 'upgrade'].includes(args[0])) ||
    (noArgs.includes(cmd) && args.length === 0) ||
    (cmd === 'review' && args.length===1 && args[0]==='--options') ||
    (cmd === 'team' && validTeamArgs(args)) ||
    (cmd === 'task' && validTaskArgs(args)) ||
    (cmd === 'machine' && validMachineArgs(args)) ||
    (cmd === 'links' && linkArgs(args)) ||
    (cmd === 'versions' && versionArgs(args)) ||
    validShelfArgs(cmd, args) ||
    (cmd === 'attachment' && validAttachmentArgs(args)) ||
    (cmd === 'document' && validDocumentArgs(args)) ||
    validReferenceArgs(cmd, args) ||
    (cmd === 'run' && validRunArgs(args)) ||
    ['list', 'ls', 'search'].includes(cmd) ||
    (cmd === 'folder' && args.length === 1 && ['list', 'create'].includes(args[0])) ||
    (cmd === 'add' && (args.length === 0 || (args.length === 2 && args[0] === '--folder' && args[1]))) ||
    (cmd === 'import' && args[0] && !args[0].startsWith('--') &&
      args.slice(1).every(flag => ['--map-folders', '--preview'].includes(flag)) &&
      new Set(args).size === args.length) ||
    (['code', 'get', 'backup', 'restore', 'remove'].includes(cmd) &&
      args[0] &&
      (args.length === 1 ||
        (args.length === 2 &&
          cmd === 'get' && args[1] === '--reveal')))
  if (!ok) throw new CliError(t('invalid'))
  if (cmd === 'setup') return setup()
  if (cmd === 'logout') {
    unlinkSync(profile)
    return
  }
  let config
  if (cmd === 'machine') {
    config = machineProfile(home,t)
    if (args[0] === 'run') return machineCommand(args,null,{home,principal:config,t,lang})
  } else {
    try {
      config = JSON.parse(readFileSync(profile, 'utf8'))
    } catch {
      throw new CliError(t('setupFirst'))
    }
  }
  if (cmd === 'server') return serverCommand(args[0], config.origin, { lang, ask, deploy })
  vault = new Vault(config.origin)
  if (cmd === 'activity') console.error(vault.origin)
  else if (cmd !== 'machine') console.error(safe(config.email) + ' · ' + vault.origin)
  let pass = await ask(t('master'), true)
  await login(vault, config.email, pass, ask, t)
  if (['security', 'change-password', 'revoke-sessions', 'reset-access'].includes(cmd)) {
    console.log(await account(cmd, vault, pass, ask, t))
    return
  }
  pass = null
  if (cmd === 'document') {
    const {id,attachmentId}=await createDocument(args,vault,{ask,t,lang})
    console.log(id,attachmentId)
    return
  }
  if (cmd === 'read' || cmd === 'inject') return referenceCommand(cmd, args, vault, { ask, t })
  if (cmd === 'machine') return machineCommand(args,vault,{home,principal:config,ask,t,lang})
  if (cmd === 'task') return taskCommand(args, vault, {
    home, principal:{origin:vault.origin,email:config.email}, ask, t, lang,
  })
  if (cmd === 'team') return teamCommand(args, vault, { ask, lang })
  if (cmd === 'links') return linkCommand(args,vault,{ask,safe,t})
  if (cmd === 'versions') return versionCommand(args, vault, { ask, safe, t })
  if (cmd === 'archive' || cmd === 'trash') return shelfCommand(cmd, args, vault, { ask, safe, t })
  if (cmd === 'activity') return activityCommand(vault,args,{lang,t})
  if (cmd === 'sessions' || cmd === 'revoke-session') {
    const rows = await vault.sessions()
    if (cmd === 'sessions') {
      for (const row of rows) console.log(row.id, safe(row.signedInAt || '-'),
        safe(row.refreshedAt || '-'), safe(row.refreshExpiresAt || '-'), row.current ? t('thisSession') : '')
      return
    }
    const target = rows.find(row => !row.current && row.id === args[0])
    if (!target) throw new CliError(t('invalid'))
    console.error(target.id)
    if (await ask(t('revokeOne')) !== 'revoke') throw new CliError(t('cancel'))
    await vault.revokeSession(target.id)
    console.log(t('revokedOne'))
    return
  }
  if (cmd === 'team-preview') {
    const result = await vault.request('/v1/team/preview')
    if (result?.preview !== true || result.synthetic !== true) throw new CliError(t('invalid'))
    console.error(t('teamPreview'))
    console.log(JSON.stringify(result, null, 2))
    return
  }
  if (cmd === 'folder') {
    const store = vault.storage()
    if (args[0] === 'list') {
      for (const folder of await store.folders()) console.log(safe(folder.id), safe(folder.name))
    } else {
      const name = (await ask(t('folderName'))).trim()
      if (!name) throw new CliError(t('invalid'))
      console.log(safe((await store.createFolder(name)).id))
    }
    return
  }
  const items = await vault.list()
  if (cmd === 'attachment') return attachment(args, items, vault.storage(), { ask, safe, t })
  if (cmd === 'run') {
    // End the live vault session before showing the per-use approval.
    await vault.lock()
    await runOnce(home, config, args, items, ask, t)
    console.log(t('agentDone'))
    return
  }
  if (['login', 'unlock', 'sync'].includes(cmd)) {
    console.log(t('synced', items.length))
    return
  }
  if (['search', 'list', 'ls'].includes(cmd)) {
    for (const i of search(items, args.join(' ')))
      console.log(safe(i.id), safe(i.name), safe(i.login?.username))
    return
  }
  if (cmd === 'review' && args[0]==='--options') {
    console.log(t('guideHint'))
    let count=0
    for (const item of items) for (const option of signInOptions(item)) {
      console.log(safe(item.id),safe(item.name),t(option.kind,option.service),option.url)
      count++
    }
    if (!count) console.log(t('guideEmpty'))
    return
  }
  if (cmd === 'review') {
    const report = review(items)
    for (const i of items) {
      const warnings = [
        report.reused.has(i.id) ? t('reused') : '',
        report.short.has(i.id) ? t('short') : '',
        ...['http', 'due', 'expired', 'duplicate', 'predictable', 'pattern', 'historical'].filter(k => report[k].has(i.id)).map(k => t(k + 'Warning')),
      ].filter(Boolean)
      if (warnings.length) console.log(safe(i.id), safe(i.name), warnings.join(' · '))
    }
    console.log(t('report', report.reused.size, report.short.size))
    if (report.alerts.size) console.log(t('alertSummary', report.alerts.size))
    return
  }
  if (cmd === 'get' || cmd === 'code') {
    const found = items.filter((i) => i.id === args[0] || i.name === args[0])
    if (found.length !== 1) throw new CliError(t('ambiguous'))
    if (!personalAccess(found[0])) throw new CliError(t('id'))
    if (cmd === 'code') {
      console.log((await totp(found[0].login?.totp)).code)
      return
    }
    const value = found[0].login?.password
    if (!value) throw new CliError(t('noPass'))
    if (args[1] !== '--reveal') console.log('[redacted]')
    else if (process.stdout.isTTY && safe(value) !== value)
      console.log(
        JSON.stringify(value).replace(
          /[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,
          (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
        ),
      )
    else console.log(value)
    return
  }
  if (cmd === 'add') {
    const folderId = args[1] || null
    if (folderId && !(await vault.storage().folders()).some((f) => f.id === folderId))
      throw new CliError(t('missingFolder'))
    const name = await ask(t('name')),
      uri = await ask(t('url')),
      username = await ask(t('username'))
    const value = (await ask(t('password'), true)) || password()
    const item = await vault.save({
      type: 1,
      folderId,
      name,
      login: { username, password: value, uris: uri ? [{ uri, match: 1 }] : [] },
    })
    console.log(safe(item.id))
  }
  if (cmd === 'backup') {
    const secret = await ask(t('backup'), true)
    if (secret !== (await ask(t('repeatBackup'), true))) throw new CliError(t('mismatchBackup'))
    const payload = await createBackup(items, secret, vault)
    writeFileSync(args[0], payload, { mode: 0o600, flag: 'wx' })
    console.log(t('backedUp', items.length))
    return
  }
  if (cmd === 'restore') {
    const data = readFileSync(args[0], 'utf8')
    const plan = await previewBackup(data, await ask(t('backupPassword'), true), items, vault)
    console.log(t('backupCreated', plan.createdAt))
    console.log(t('previewRestore', plan.total, plan.duplicates, plan.items.length))
    if (plan.items.length && (await ask(t('restore'))) === 'restore')
      console.log(t('restored', await restoreBackup(vault, plan)))
    return
  }
  if (cmd === 'import') {
    const bytes = readExport(args[0])
    let data
    try {
      data = await readImport(bytes)
    } finally {
      bytes.fill(0)
    }
    const plan = await compareDocuments(vault, importPreview(data, items, { folderMode: args.includes('--map-folders') ? 'field' : 'skip' }), items)
    console.log(plan.source)
    if (plan.attached) console.log(t('migrationAttached',plan.attached,plan.attachedBytes))
    if (plan.documents) console.log(t('migrationDocs', plan.documents, plan.documentBytes))
    console.log(t('previewImport', plan.items.length, plan.duplicates, plan.unsupported))
    for (const [reason, count] of Object.entries(plan.reasons)) console.log(t('skip_' + reason), count)
    if (plan.mappedFolders) console.log(t('mappedFolders', plan.mappedFolders))
    if (!args.includes('--preview') && plan.items.length && (await ask(t('import'))) === 'import')
      console.log(t('imported', await migrate(vault, plan)))
  }
  if (cmd === 'remove') {
    const item = items.find((i) => i.id === args[0])
    if (!item) throw new CliError(t('id'))
    if ((await ask(t('remove', safe(item.name)))) === 'delete') await vault.remove(item)
  }
}
try {
  await main()
} catch (e) {
  console.error(safe(describeError(e, lang)))
  process.exitCode = 1
} finally {
  rl?.close()
  await vault?.lock()
}
