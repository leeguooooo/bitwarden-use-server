import { shareAddress } from '../worker/share-mail.js'
import { language, translator } from '../cli/language.mjs'
import { dataDir, root } from '../cli/data-dir.mjs'
import { spawnSync } from 'node:child_process'
import { randomBytes, randomInt } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs, stripVTControlCharacters } from 'node:util'
import { createInterface } from 'node:readline/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import template from './cloud-config.json' with { type: 'json' }

const t = translator(language(process.env))
class DeployError extends Error {}
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
function save(file, value) {
  const tmp = file + '.' + randomBytes(8).toString('hex')
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  renameSync(tmp, file)
}
const accountPattern = /^[a-f0-9]{32}$/
const databasePattern = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
function wrangler(args, account) {
  const login = args[0] === 'login'
  const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', NO_COLOR: '1' }
  if (account) env.CLOUDFLARE_ACCOUNT_ID = account
  const result = spawnSync('wrangler', args, {
    cwd: root,
    encoding: 'utf8',
    env,
    stdio: login ? 'inherit' : ['inherit', 'pipe', 'pipe'],
  })
  if (result.error?.code === 'ENOENT') throw new DeployError(t('cfWrangler'))
  const stdout = stripVTControlCharacters(result.stdout || '')
  if (result.status !== 0) {
    if (args[0] === 'whoami' && /"loggedIn"\s*:\s*false/.test(stdout + (result.stderr || '')))
      return '{"loggedIn":false}'
    throw new DeployError(t('cfFailed', args[0]))
  }
  return stdout
}
async function choose(accounts) {
  if (!process.stdin.isTTY) throw new DeployError(t('cfMultiple'))
  accounts.forEach(({ name, id }, i) =>
    console.log(i + 1, stripVTControlCharacters(String(name)).replace(/[\p{Cc}\p{Cf}]/gu, ''), id),
  )
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return accounts[Number(await rl.question(t('cfSelect'))) - 1]?.id
  } finally {
    rl.close()
  }
}
// Existing deployments already serve protocol 1 during a rollout. Require
// this deployment's public marker on consecutive requests before reporting it.
export async function probe(origin, deployment, { request = fetch, wait = sleep, now = () => performance.now() } = {}) {
  if (!/^[a-f0-9]{32}$/.test(deployment)) throw new DeployError(t('cfProbe'))
  const started = now()
  const deadline = started + 120_000
  // A fresh workers.dev host previously accepted setup and login, then
  // intermittently returned 404. Space the two checks across a settling
  // interval, within the same overall deadline. Do not delay existing vaults.
  const freshCheckAt = new URL(origin).hostname.endsWith('.workers.dev') ? started + 60_000 : started
  const timeout = () => {
    const remaining = Math.ceil(deadline - now())
    if (remaining <= 0) throw new DeployError(t('cfProbe'))
    return AbortSignal.timeout(Math.min(5000, remaining))
  }
  let previous
  for (let attempt = 0; attempt < 32 && now() < deadline; attempt++) {
    let current
    try {
      const res = await request(origin + '/v1/info', {
        redirect: 'error', credentials: 'omit',
        cache: 'no-store',
        signal: timeout(),
      })
      const info = await res.json()
      if (res.ok && info.deployment === deployment && info.protocol === 1 &&
          typeof info.registration === 'boolean') {
        // An edge can already serve the new public marker while a protected
        // route still reaches a different instance. Do not send credentials
        // or retry writes to determine readiness.
        const route = previous === undefined ? '/api/sync' :
          '/v1/items/00000000-0000-4000-8000-000000000000/versions'
        const routes=[route]
        if (info.registration) routes.push('/v1/setup','/identity/connect/token')
        let ready=true
        for (const path of routes) {
          // GET must reach this deployment's anonymous denial. Never submit
          // credentials, consume a setup code, or retry a POST as a probe.
          const denied = await request(origin + path, {
            redirect: 'error', cache: 'no-store', credentials: 'omit',
            signal: timeout(),
          })
          // The compatibility endpoint maps a missing grant to OAuth 400.
          const token=path==='/identity/connect/token'
          const rejected=token ? denied.status===400 && (await denied.json())?.error==='invalid_grant'
            : denied.status===401
          if (!denied.bodyUsed) await denied.body?.cancel()
          if (!rejected || denied.headers.get('x-keytomo-deployment')!==deployment) {
            ready=false
            break
          }
        }
        if (ready) current = info.registration
      }
    } catch {}
    if (current !== undefined && current === previous && now() < deadline) return current
    previous = previous !== undefined && previous !== current ? undefined : current
    const pause = current === undefined ? Math.min(1000 * 2 ** attempt, 5000) :
      current ? Math.max(1000, Math.ceil(freshCheckAt - now())) : 1000
    if (attempt === 31 || now() + pause >= deadline) break
    await wait(pause)
  }
  throw new DeployError(t('cfProbe'))
}

export async function deploy(
  { account, device = false, upgradeOrigin, database, shareFrom, disableShareMail=false },
  { run = wrangler, dir = root, base = dir === root ? dataDir() : dir, select = choose, check = probe } = {},
) {
  if (account && !accountPattern.test(account)) throw new DeployError(t('cfInvalid'))
  const upgrading = upgradeOrigin !== undefined || database !== undefined
  if (
    upgrading &&
    (!account ||
      !databasePattern.test(database) ||
      !/^https:\/\/bwu-[a-f0-9]{16}\.[a-z0-9-]+\.workers\.dev$/.test(upgradeOrigin))
  )
    throw new DeployError(t('cfTarget'))
  const who = () => JSON.parse(run(['whoami', '--json']))
  let me = who()
  if (!me.loggedIn) {
    console.log(t('cfLogin'))
    run(['login', ...(device ? ['--device'] : [])])
    me = who()
  }
  if (!me.loggedIn || !me.accounts?.length) throw new DeployError(t('cfNoAccount'))
  account ||= me.accounts.length === 1 ? me.accounts[0].id : await select(me.accounts)
  if (!accountPattern.test(account) || !me.accounts.some((a) => a.id === account))
    throw new DeployError(t('cfDenied'))
  const folder = join(base, '.local', 'cloud', account)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const stateFile = join(folder, 'state.json'),
    secretFile = join(folder, 'secrets.json'),
    config = join(folder, 'wrangler.json')
  if (upgrading && !existsSync(stateFile)) throw new DeployError(t('cfNotFound'))
  if (!existsSync(stateFile)) {
    if (existsSync(secretFile) || existsSync(config)) throw new DeployError(t('cfRestore'))
    writeFileSync(
      stateFile,
      JSON.stringify({
        account,
        name: 'bwu-' + randomBytes(8).toString('hex'),
        namespace: String(randomInt(100000, 2147483647)),
      }),
      { mode: 0o600, flag: 'wx' },
    )
  }
  const state = read(stateFile)
  if (state.account !== account || !/^bwu-[a-f0-9]{16}$/.test(state.name) || !/^\d+$/.test(state.namespace))
    throw new DeployError(t('cfBadState'))
  if (
    upgrading &&
    (state.database !== database ||
      state.name !== new URL(upgradeOrigin).hostname.split('.')[0] ||
      (state.origin && state.origin !== upgradeOrigin))
  )
    throw new DeployError(t('cfMismatch'))
  // Only an existing, explicitly configured installation may have a custom domain.
  if (shareFrom!==undefined && disableShareMail) throw new DeployError(t('cfInvalid'))
  const candidateFrom=disableShareMail?undefined:shareFrom??state.shareFrom
  if (candidateFrom!==undefined && !shareAddress(candidateFrom))
    throw new DeployError(t('cfInvalid'))
  const alias = state.publicOrigin
  if (alias !== undefined && (!state.database || !state.origin ||
      typeof alias !== 'string' || alias.length > 261 || alias.endsWith('.workers.dev') ||
      !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(alias)))
    throw new DeployError(t('cfBadState'))
  if (!existsSync(secretFile)) {
    if (state.database || existsSync(config)) throw new DeployError(t('cfMissingKey'))
    writeFileSync(
      secretFile,
      JSON.stringify({ PEPPER: randomBytes(32).toString('hex'), SETUP: randomBytes(32).toString('hex') }),
      { mode: 0o600, flag: 'wx' },
    )
  }
  const secrets = read(secretFile)
  if (![secrets.PEPPER, secrets.SETUP].every((x) => /^[a-f0-9]{64}$/.test(x)))
    throw new DeployError(t('cfBadKey'))
  const cf = (...args) => run(args, account)
  const name = state.name + '-db'
  const find = () => JSON.parse(cf('d1', 'list', '--json')).find((d) => d.name === name)
  let db = find()
  if (!db && !state.database && !upgrading) {
    cf('d1', 'create', name, '--no-update-config')
    db = find()
  }
  if (!databasePattern.test(db?.uuid) || (state.database && state.database !== db.uuid))
    throw new DeployError(t('cfDB'))
  state.database = db.uuid
  save(stateFile, state)
  const deployment = randomBytes(16).toString('hex')
  save(config, {
    ...template,
    // The program can be in a versioned folder, so these are written anew on every deployment.
    main: join(dir, 'worker/index.js'),
    assets: { ...template.assets, directory: join(dir, 'ui') },
    ...(alias ? { routes: [{ pattern: new URL(alias).hostname, custom_domain: true }] } : {}),
    ...(candidateFrom ? {send_email:[{name:'SHARE_MAIL'}]}:{}),
    vars: { ...template.vars, KEYTOMO_DEPLOY_ID: deployment,
      ...(candidateFrom?{SHARE_FROM:candidateFrom}:{}) },
    name: state.name,
    account_id: account,
    d1_databases: [{ binding: 'DB', database_name: name, database_id: db.uuid }],
    ratelimits: [{ name: 'AUTH_LIMIT', namespace_id: state.namespace, simple: { limit: 15, period: 60 } }],
  })
  cf('d1', 'execute', 'DB', '--config', config, '--remote', '--yes', '--file', join(dir, 'worker/schema.sql'))
  if (candidateFrom!==state.shareFrom || state.mailChangePending) {
    state.mailChangePending=deployment
    save(stateFile,state)
  }
  const out = cf(
    'deploy',
    '--config',
    config,
    ...(upgrading ? ['--keep-vars'] : ['--secrets-file', secretFile]),
  )
  const origin = out.match(
    new RegExp('https://' + state.name + '[.][a-z0-9-]+[.]workers[.]dev(?=/|\\s|$)'),
  )?.[0]
  if (!origin) throw new DeployError(t('cfDomain'))
  if ((upgradeOrigin && origin !== upgradeOrigin) || (state.origin && state.origin !== origin))
    throw new DeployError(t('cfHost'))
  const setup = (await check(origin, deployment)) ? secrets.SETUP : null
  if (alias && (await check(alias, deployment)) !== Boolean(setup)) throw new DeployError(t('cfHost'))
  if (upgrading && setup) throw new DeployError(t('cfNotReady'))
  // Keep the last confirmed setting if publication or probing fails.
  // The next ordinary upgrade uses it, never the unconfirmed candidate.
  if (candidateFrom) state.shareFrom=candidateFrom
  else delete state.shareFrom
  delete state.mailChangePending
  state.origin = origin
  save(stateFile, state)
  return { origin, setup, secretFile }
}

async function main() {
  const { values } = parseArgs({
    options: {
      apply: { type: 'boolean' },
      plan: { type: 'boolean' },
      device: { type: 'boolean' },
      account: { type: 'string' },
      'upgrade-origin': { type: 'string' },
      database: { type: 'string' },
      'share-from': {type:'string'},
      'disable-share-mail': {type:'boolean'},
    },
  })
  if (!values.apply || values.plan) {
    console.log(t('cfPlan') + '\nnpm run deploy -- --apply [--device] [--account ID]')
    return
  }
  const { origin, setup, secretFile } = await deploy({ ...values, upgradeOrigin: values['upgrade-origin'],
    shareFrom:values['share-from'],disableShareMail:values['disable-share-mail'] })
  console.log(t('cfReady'), origin)
  if (process.send) process.send({ origin, setup })
  else if (setup) console.log(t('cfSetup'), secretFile, '\n' + origin + '/#setup')
}
if (import.meta.main)
  main().catch((e) => {
    console.error(e instanceof DeployError ? e.message : t('cfError'))
    process.exitCode = 1
  })
