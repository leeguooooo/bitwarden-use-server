// Local recovery drill only. Keep the protocol separate from file/terminal I/O.
import {
  constants, closeSync, fchmodSync, fstatSync, fsyncSync, lstatSync, openSync,
  readSync, realpathSync, writeSync,
} from 'node:fs'
import { dirname, resolve } from 'node:path'
import { Vault } from '../ui/client.js'
import { login } from './account.mjs'
import { CliError } from './language.mjs'

const { O_RDONLY, O_CREAT, O_EXCL, O_NOFOLLOW, O_NONBLOCK, O_DIRECTORY, O_WRONLY } = constants
const limit = 4096
const unsafe = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
const validPath = path => typeof path === 'string' && !!path.trim() && !unsafe.test(path) &&
  !path.startsWith('-') && !path.startsWith('//') && !path.includes('://') && !path.endsWith('/')

export function recoveryArgs(args) {
  return Array.isArray(args) && (
    (args.length === 1 && ['status','alerts','revoke'].includes(args[0])) ||
    (args.length === 2 && ['enable','restore','check'].includes(args[0]) && validPath(args[1])) ||
    (args.length === 3 && args[0]==='restore' && validPath(args[1]) && args[2]==='--new-device')
  )
}

function check(condition) {
  if (!condition) throw Error()
}

// All parents must be owner-controlled or trusted system directories. A
// root-owned sticky temporary root is allowed above a private user directory.
function localFile(input) {
  check(validPath(input) && process.getuid && O_NOFOLLOW && O_DIRECTORY && O_NONBLOCK)
  const path = resolve(input)
  const parent = dirname(path)
  const canonical = realpathSync(parent)
  const macAlias = process.platform === 'darwin' && /^\/(tmp|var)(\/|$)/.test(parent) &&
    canonical === '/private' + parent
  check(canonical === parent || macAlias)
  for (let dir = canonical; ; dir = dirname(dir)) {
    const info = lstatSync(dir)
    check(info.isDirectory() && (info.uid === process.getuid() || info.uid === 0))
    const stickyRoot = dir !== canonical && info.uid === 0 && (info.mode & 0o1000)
    check(stickyRoot || !(info.mode & 0o022))
    if (dir === dirname(dir)) break
  }
  return macAlias ? '/private' + path : path
}

function privateFile(info, prior) {
  check(info.isFile() && info.uid === process.getuid() && info.nlink === 1 &&
    (info.mode & 0o7777) === 0o600 && info.size >= 1 && info.size <= limit)
  if (prior) check(prior.dev === info.dev && prior.ino === info.ino && prior.size === info.size &&
    prior.mtimeMs === info.mtimeMs && prior.ctimeMs === info.ctimeMs)
  return info
}

function readPrivate(path, expected) {
  check(localFile(path) === path)
  const original = privateFile(lstatSync(path),expected)
  const fd = openSync(path,O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
  let bytes
  try {
    privateFile(fstatSync(fd),original)
    bytes = new Uint8Array(original.size)
    let offset = 0
    while (offset < bytes.length) {
      const n = readSync(fd,bytes,offset,bytes.length-offset)
      check(n > 0)
      offset += n
    }
    privateFile(fstatSync(fd),original)
    privateFile(lstatSync(path),original)
    return bytes
  } catch (e) {
    bytes?.fill(0)
    throw e
  } finally {
    closeSync(fd)
  }
}

function savePrivate(path, bytes) {
  check(localFile(path) === path)
  check(bytes instanceof Uint8Array && bytes.length >= 1 && bytes.length <= limit)
  const fd = openSync(path,O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_NONBLOCK,0o600)
  let saved
  try {
    fchmodSync(fd,0o600)
    let offset = 0
    while (offset < bytes.length) {
      const n = writeSync(fd,bytes,offset,bytes.length-offset)
      check(n > 0)
      offset += n
    }
    fsyncSync(fd)
    saved = privateFile(fstatSync(fd))
  } finally {
    closeSync(fd)
  }
  const directory = openSync(dirname(path),O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
  try { fsyncSync(directory) } finally { closeSync(directory) }
  const copy = readPrivate(path,saved)
  if (Buffer.compare(bytes,copy) !== 0) {
    copy.fill(0)
    throw Error()
  }
  return {copy,saved}
}

function checkedDestination(origin,email) {
  // Reject host aliases, alternative IP spellings, paths, ports outside the
  // URL range and any spelling the standard URL parser would canonicalize.
  check(typeof origin === 'string' && /^http:\/\/127\.0\.0\.1(?::[1-9]\d{0,4})?$/.test(origin) &&
    new URL(origin).origin === origin)
  check(typeof email === 'string' && email === email.trim().toLowerCase() && !unsafe.test(email) &&
    /^[^\s@]+@[^\s@]+$/.test(email))
  return {origin,email}
}

function configured(profile) {
  const bytes = readPrivate(localFile(profile))
  try {
    const { origin, email } = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
    return checkedDestination(origin,email)
  } finally {
    bytes.fill(0)
  }
}

const alertKinds = {
  enabled: 'alertEnabled', replaced: 'alertReplaced', revoked: 'alertRevoked',
  authorized: 'alertAuthorized', recovered: 'alertRecovered', invalidated: 'alertInvalidated',
}
const deliveries = {
  unconfigured: 'alertUnconfigured', pending: 'alertPending', delivered: 'alertDelivered', failed: 'alertFailed',
}

function formatAlerts(info, t) {
  check(info && typeof info === 'object' && !Array.isArray(info))
  if (info.recoveryMigrationRequired===true) return t('alertsMigration')
  const count=info.recoveryUndelivered ?? 0
  check(Number.isSafeInteger(count) && count>=0)
  if (!Object.hasOwn(info,'recoveryAlerts')) return t('alertsUnavailable')
  const alerts = info.recoveryAlerts
  check(Array.isArray(alerts) && alerts.length <= 50)
  if (!alerts.length) return t('alertsEmpty')
  // Validate the entire newest-first response before formatting anything.
  // IDs are solely for detecting duplicates and never leave this function.
  const seen = new Set()
  let previous = Infinity
  for (const row of alerts) {
    check(row && typeof row === 'object' && !Array.isArray(row) && Object.keys(row).length === 4 &&
      ['id','kind','at','delivery'].every(key => Object.hasOwn(row,key)))
    const { id, kind, at, delivery } = row
    check(typeof id === 'string' && /^[a-f0-9]{32}$/.test(id) && !seen.has(id))
    check(typeof kind === 'string' && Object.hasOwn(alertKinds,kind))
    check(typeof delivery === 'string' && Object.hasOwn(deliveries,delivery))
    check(Number.isSafeInteger(at) && at >= 0 && at <= 253402300799999 && at <= previous)
    previous = at
    seen.add(id)
  }
  const rows = alerts.map(({kind,at,delivery}) =>
    [new Date(at).toISOString(),t(alertKinds[kind]),t(deliveries[delivery])].join(' · '))
  return [t('alertsTitle'),...(count ? [t('alertsBacklog',count)] : []),...rows,t('alertsReceipt'),t('alertsReview')].join('\n')
}

export async function recoveryCommand(args, { profile, ask, t, protocol, createVault = origin => new Vault(origin,null) }) {
  class LocalError extends CliError {}
  const fail = key => { throw new LocalError(t(key)) }
  if (process.env.KEYTOMO_RECOVERY_PREVIEW !== '1' || process.env.NODE_USE_ENV_PROXY === '1' ||
      process.execArgv.includes('--use-env-proxy') || process.env.NODE_OPTIONS?.includes('--use-env-proxy'))
    fail('recoveryLocal')
  if (!recoveryArgs(args)) fail('invalid')
  const [command, file] = args
  let vault, material, readBack, newFile, currentCode, path, original
  let asked = false, fresh = false
  const prompt = key => ask(t(key),true)
  const confirm = async key => {
    if (await prompt(key) !== command.toUpperCase()) fail('cancel')
  }
  async function askFresh() {
    if (asked) fail('recoveryOTPError')
    asked = true
    const code = await prompt('recoveryOTP')
    if (typeof code !== 'string' || !/^\d{6}$/.test(code) || code === currentCode) fail('recoveryOTPError')
    // The user may spend a full TOTP period waiting for a new code. Never
    // authorize an activation backed by a file that disappeared in that gap.
    if (path) {
      check(original && localFile(file) === path)
      privateFile(lstatSync(path),original)
    }
    fresh = true
    return code
  }
  let errorKey = 'recoveryLocal'
  try {
    const freshDevice = args[2]==='--new-device'
    if (freshDevice) check(!lstatSync(profile,{throwIfNoEntry:false}))
    const {origin,email} = freshDevice
      ? checkedDestination(await prompt('recoveryOrigin'),(await prompt('recoveryEmail')).trim().toLowerCase())
      : configured(profile)
    if (file) {
      errorKey = 'recoveryFile'
      path = localFile(file)
      if (!freshDevice) check(path !== localFile(profile))
      if (command === 'enable') check(!lstatSync(path,{throwIfNoEntry:false}))
      else original = privateFile(lstatSync(path))
    }
    errorKey = 'recoveryFailed'
    const api = protocol ?? await import('./recovery-protocol.mjs')
    vault = createVault(origin)
    check(vault.origin === origin && !vault.offline)
    if (command === 'restore') {
      // Do not fetch an account or use file-provided routing before confirmation.
      if (!freshDevice && (await prompt('recoveryOrigin') !== origin ||
          (await prompt('recoveryEmail')).trim().toLowerCase() !== email)) fail('recoveryMismatch')
      const next = await prompt('newPassword')
      if (next.trim().length < 14) fail('invalidPassword')
      if (await prompt('confirmPassword') !== next) fail('mismatch')
      await confirm('recoveryRestore')
      errorKey = 'recoveryFile'
      material = readPrivate(path,original)
      errorKey = 'recoveryNotSubmitted'
      await api.restoreRecovery(vault,email,next,material,askFresh,()=>{
        errorKey = 'recoveryRestoreFailed'
      })
      check(fresh)
      return t('recoveryRestored')
    }

    const pass = await prompt('master')
    await login(vault,email,pass,async label => {
      currentCode = (await ask(label,true)).trim()
      return currentCode
    },t)
    if (command === 'alerts') {
      errorKey = 'alertsFailed'
      return formatAlerts(await vault.security(),t)
    }
    if (command === 'check') {
      errorKey = 'recoveryFile'
      material = readPrivate(path,original)
      errorKey = 'recoveryFailed'
      const matched = await api.checkRecovery(vault,email,material)
      check(typeof matched==='boolean')
      if (!matched) fail('recoveryInactive')
      return t('recoveryMatched')
    }
    if (command === 'status') {
      const status = await api.recoveryStatus(vault)
      check(typeof status.enabled === 'boolean' && typeof status.twoFactorEnabled === 'boolean')
      if (status.enabled && status.originMatches===false) return t('recoveryElsewhere')
      return t('recoveryStatus',t(status.enabled ? 'enabled' : 'disabled'),
        t(status.twoFactorEnabled ? 'enabled' : 'disabled'))
    }
    if (command === 'revoke') {
      await confirm('recoveryRevoke')
      await api.revokeRecovery(vault,email,pass,askFresh)
      check(fresh)
      return t('recoveryRevoked')
    }
    await confirm('recoveryEnable')
    const saveAndRead = bytes => {
      if (newFile) fail('recoveryPending')
      newFile = true
      const result = savePrivate(path,bytes)
      original = result.saved
      readBack = result.copy
      return readBack
    }
    await api.enrollRecovery(vault,email,pass,saveAndRead,askFresh)
    check(readBack && fresh)
    return t('recoveryEnabled')
  } catch (e) {
    if (newFile) fail('recoveryPending')
    if (e instanceof LocalError) throw e
    fail(errorKey)
  } finally {
    material?.fill(0)
    readBack?.fill(0)
    try { await vault?.lock() } catch { /* Never disclose a transport error. */ }
  }
}
