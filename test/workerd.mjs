// Production bindings with disposable Wrangler local storage. No Cloudflare account.
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { execFileSync, spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { Vault } from '../ui/client.js'
import config from '../scripts/cloud-config.json' with { type: 'json' }
const wrangler = process.env.WRANGLER_BIN || 'wrangler'
const root = resolve('.local/cloud')
mkdirSync(root, { recursive: true })
const dir = mkdtempSync(join(root, 'test-'))
const setup = crypto.randomUUID() + crypto.randomUUID()
const file = join(dir, 'wrangler.json')
const args = ['--config', file, '--local', '--persist-to', join(dir, 'data')]
const env = { HOME: dir, PATH: process.env.PATH, WRANGLER_SEND_METRICS: 'false', CI: '1' }
const listen = createServer()
await new Promise((r) => listen.listen(0, '127.0.0.1', r))
const port = listen.address().port
await new Promise((r) => listen.close(r))
const host = 'http://127.0.0.1:' + port
let proc
try {
  writeFileSync(
    file,
    JSON.stringify({
      ...config,
      name: 'keytomo-local',
      d1_databases: [{ binding: 'DB', database_id: crypto.randomUUID(), database_name: 'test-db' }],
      ratelimits: [{ name: 'AUTH_LIMIT', namespace_id: '4201', simple: { limit: 15, period: 60 } }],
    }),
  )
  writeFileSync(
    join(dir, '.dev.vars'),
    'SETUP=' + setup + '\nPEPPER=' + crypto.randomUUID() + crypto.randomUUID() + '\n',
    { mode: 0o600 },
  )
  execFileSync(wrangler, ['d1', 'execute', 'DB', ...args, '--yes', '--file', resolve('worker/schema.sql')], {
    env,
    stdio: 'inherit',
  })
  proc = spawn(
    wrangler,
    [
      'dev',
      ...args,
      '--ip',
      '127.0.0.1',
      '--port',
      String(port),
      '--inspector-port',
      '0',
      '--show-interactive-dev-session=false',
    ],
    { env, stdio: 'inherit', detached: true },
  )
  for (let i = 0; i < 60 && proc.exitCode == null; i++) {
    try {
      if ((await fetch(host + '/v1/info')).ok) break
    } catch {}
    await delay(500)
  }
  const v = new Vault(host)
  assert.equal((await v.request('/v1/info')).registration, true)
  assert.match(await (await fetch(host)).text(), /KeyTomo/)
  const pass = crypto.randomUUID(),
    email = 'test@example.org'
  await v.setup(email, pass, setup)
  await v.unlock(email, pass)
  await v.save({ type: 1, name: 'Workerd', login: { username: 'sample', password: 'synthetic' } })
  const [item] = await v.list()
  assert.equal(item.login.password, 'synthetic')
  await v.remove(item)
  assert.equal((await v.list()).length, 0)
  await v.lock()
  console.log('Wrangler local Worker + D1 + static assets CRUD OK')
} finally {
  if (proc?.pid && proc.exitCode == null) {
    process.kill(-proc.pid, 'SIGTERM')
    await new Promise((r) => proc.once('exit', r))
  }
  rmSync(dir, { recursive: true, force: true })
}
