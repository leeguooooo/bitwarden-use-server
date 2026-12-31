import { personalAccess } from '../ui/personal-access.js'
// Trusted local helper bridge. A policy is necessary but never authorizes a run
// by itself. The only data sent to the helper is one password on standard input.
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { constants, createReadStream, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { CliError } from './language.mjs'

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const unsafe = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
const native = new Set(['7f454c46', 'cafebabe', 'cafebabf', 'cffaedfe', 'cefaedfe', 'feedfacf', 'feedface'])
const interpreter =
  /^(?:sh|bash|zsh|csh|tcsh|ksh|dash|fish|env|osascript|node|ruby|python|perl|php|lua|deno|bun|busybox|xargs|sudo|doas)(?:[0-9.-].*)?$/i

export function validRunArgs(args) {
  const [id, separator, path] = args
  return (
    uuid.test(id) &&
    separator === '--' &&
    !!path &&
    isAbsolute(path) &&
    args.every((s) => !unsafe.test(s) && s.length <= 2048) &&
    args.length <= 35
  )
}

// Require actual canonical paths and an owner-controlled chain of directories.
// A system directory is also acceptable; shared writable locations are not.
export function checkLocation(path, privateFile) {
  if (realpathSync(path) !== path) throw Error()
  const uid = process.getuid()
  for (let name = path; ; name = dirname(name)) {
    const st = lstatSync(name)
    const systemTemp = name !== path && st.uid === 0 && st.mode & 0o1000
    if ((st.uid !== uid && st.uid !== 0) || (st.mode & 0o022 && !systemTemp)) throw Error()
    if (name === path) {
      if (!st.isFile()) throw Error()
      if (privateFile) {
        if (st.uid !== uid || st.mode & 0o077 || st.size > 65536) throw Error()
      } else if (!(st.mode & 0o111) || st.mode & 0o6000) throw Error()
    } else if (!st.isDirectory()) throw Error()
    if (name === dirname(name)) break
  }
}

export async function helperDigest(executable) {
  if (interpreter.test(basename(executable))) throw Error()
  checkLocation(executable, false)
  const hash = createHash('sha256')
  let header = false
  for await (const chunk of createReadStream(executable, {
    flags: constants.O_RDONLY | constants.O_NOFOLLOW,
  })) {
    if (!header && !native.has(chunk.subarray(0, 4).toString('hex'))) throw Error()
    header = true
    hash.update(chunk)
  }
  if (!header) throw Error()
  return hash.digest('hex')
}
export async function verifyHelper(executable,expected) {
  if (await helperDigest(executable)!==expected) throw Error()
}

async function authorize(home, principal, args, t) {
  try {
    if (!['linux', 'darwin'].includes(process.platform) || !validRunArgs(args)) throw Error()
    const [item, , executable, ...argv] = args
    if (interpreter.test(basename(executable))) throw Error()
    const policy = join(home, 'agents.json')
    checkLocation(policy, true)
    const rules = JSON.parse(readFileSync(policy, 'utf8'))
    if (!Array.isArray(rules)) throw Error()
    const matches = rules.filter(
      (r) =>
        r.origin === principal.origin &&
        r.email === principal.email &&
        r.item === item &&
        r.executable === executable &&
        JSON.stringify(r.argv) === JSON.stringify(argv),
    )
    if (matches.length !== 1 || !/^[a-f0-9]{64}$/.test(matches[0].sha256)) throw Error()
    await verifyHelper(executable,matches[0].sha256)
    return matches[0].sha256
  } catch {
    throw new CliError(t('agentDenied'))
  }
}

export async function deliver(path, args, secret, t) {
  const data = Buffer.from(secret, 'utf8')
  try {
    // Do not forward inherited shell state, loader settings or output streams.
    const child = spawn(path, args, {
      cwd: '/',
      env: { LANG: 'C', PATH: '/usr/bin:/bin' },
      shell: false,
      detached: true,
      stdio: ['pipe', 'ignore', 'ignore'],
      timeout: 30000,
      killSignal: 'SIGKILL',
    })
    await waitForDelivery(child,data)
  } catch (error) {
    throw Object.assign(new CliError(t('agentFailed')), {uncertain: error?.uncertain===true,notStarted:error?.spawned!==true})
  } finally {
    data.fill(0)
  }
}

// A closed pipe does not establish the outcome of a launched program.
// Do not acknowledge an operation until the direct child has closed.
export function waitForDelivery(child,data) {
  return new Promise((resolve,reject)=>{
    let sent=false, broken=false, spawned=false
    child.once('spawn',()=>{spawned=true})
    const interrupt=()=>{
      if (broken) return
      broken=true
      if (child.pid && child.exitCode==null && child.signalCode==null) {
        try { child.kill('SIGKILL') } catch { /* still wait for close */ }
      }
    }
    child.on('error',interrupt)
    child.stdin.on('error',interrupt)
    child.once('close',(status,signal)=>{
      if (status===0 && sent && !broken && !signal) return resolve()
      const uncertain=spawned && (broken || !sent || !!signal || status==null)
      reject(Object.assign(Error('Helper closed'),{uncertain,spawned}))
    })
    try {
      child.stdin.end(data,error=>{
        if (error) interrupt()
        else sent=true
      })
    } catch { interrupt() }
  })
}

export async function runOnce(home, principal, args, items, ask, t) {
  const [id, , path, ...argv] = args
  const digest = await authorize(home, principal, args, t)
  const found = items.filter((item) => item.id === id)
  if (
    found.length !== 1 ||
    found[0].type !== 1 ||
    !personalAccess(found[0])
  )
    throw new CliError(t('id'))
  const value = found[0].login?.password
  if (typeof value !== 'string' || !value) throw new CliError(t('noPass'))
  // Do not echo arbitrary vault fields, even names, in the approval prompt.
  const info = JSON.stringify({
    item: id,
    executable: path,
    argv,
    sha256: digest,
    destination: 'stdin (UTF-8)',
  })
  if (info.includes(value)) throw new CliError(t('agentDenied'))
  const nonce = randomBytes(4).toString('hex')
  const until = Date.now() + 60000
  const answer = await ask(t('agentConfirm', info, nonce))
  if (answer !== nonce || Date.now() >= until) throw new CliError(t('cancel'))
  if ((await authorize(home, principal, args, t)) !== digest) throw new CliError(t('agentDenied'))
  if (!personalAccess(found[0]) || found[0].id!==id || found[0].type!==1 || found[0].login?.password!==value)
    throw new CliError(t('agentDenied'))
  await deliver(path, argv, value, t)
}
