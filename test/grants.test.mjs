import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { grantMessage, grantsCommand, ask, exits } from '../cli/grants.mjs'
import { totp } from '../ui/totp.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const item = '11111111-2222-4333-8444-555555555555', other = '99999999-2222-4333-8444-555555555555'
const site = 'https://login.example.org'
const id = () => crypto.randomUUID()

test('command lines become exact messages', () => {
  assert.deepEqual(grantMessage('accounts', ['--site', site + '/', '--json']), { v: 1, op: 'accounts', site })
  assert.deepEqual(grantMessage('grant', ['request', '--site', site, '--item', item, '--days', '7']), { v: 1, op: 'request', site, item, days: 7 })
  assert.deepEqual(grantMessage('grant', ['request', '--once', '--site', site, '--item', item]), { v: 1, op: 'request', site, item, once: true })
  for (const args of [['request', '--site', site], ['request', '--site', 'http://login.example.org', '--item', item],
    ['request', '--site', site + '/path', '--item', item], ['request', '--site', site, '--item', 'GitHub'], ['revoke'], ['revoke', 'x'],
    ['approve', id()], ['fill'], ['list', 'extra'], ['log', '--after', '-1'], ['list', '--site', site]])
    assert.equal(grantMessage('grant', args), null, args.join(' '))
  assert.equal(grantMessage('grant', ['status']), null)
})

test('other systems say so and never pretend to work', async () => {
  const out = []
  const run = args => grantsCommand(args[0], args.slice(1), { platform: 'linux', print: s => out.push(JSON.parse(s)), warn: () => {} })
  assert.equal(await run(['status', '--json']), 0)
  assert.equal(out[0].reason, 'grants_unsupported')
  assert.equal(await run(['grant', 'list', '--json']), exits.unsupported)
  assert.equal(out[1].code, 'unsupported')
})

const mac = process.platform === 'darwin' && spawnSync('xcrun', ['--find', 'swiftc']).status === 0

test('the agent keeps its rules', { skip: !mac && 'needs macOS with Swift' }, async t => {
  // Socket paths are short on macOS, so not under the long default folder.
  const home = mkdtempSync('/tmp/ktg-')
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const program = join(home, 'agent')
  execFileSync('xcrun', ['swiftc', '-swift-version', '5', '-D', 'TESTING', 'macos/agent/Core.swift', 'macos/agent/main.swift', '-o', program], { cwd: root })
  let child, output = ''
  const start = async () => {
    child = spawn(program, { env: { HOME: home, CFFIXED_USER_HOME: home } })
    output = ''
    await new Promise((ok, no) => {
      child.stdout.on('data', d => { output += d; if (output.includes('ready')) ok() })
      child.stderr.on('data', d => { output += d })
      child.on('exit', () => no(Error(output)))
    })
  }
  const stop = () => new Promise(ok => { child.removeAllListeners('exit'); child.on('exit', ok); child.kill() })
  t.after(stop)
  await start()
  const folder = join(home, 'Library/Application Support/KeyTomo')
  const to = name => (op, values = {}) => ask({ v: 1, op, ...values }, { path: join(folder, name) })
  const anyone = to('agent.sock'), app = to('app.sock'), browser = to('browser.sock')
  const code = wanted => e => (assert.equal(e.code, wanted, e.message), true)
  const secrets = { title: 'Example', username: 'tester@example.org', password: 'synthetic-pass-1', totp: 'JBSWY3DPEHPK3PXP' }
  const account = { item, title: 'Example', username: 'tester@example.org', sites: [site], totp: true, passkey: false }
  const issue = async (values = {}, extra = {}) => {
    const { requestId } = await anyone('request', { site, item, caller: 'session', ...values })
    return (await app('approve', { requestId, ...secrets, ...extra })).grant
  }
  const fill = async (values = {}, result = 'signed_in') => {
    const message = { requestId: id(), task: id(), site, frame: site, item, fields: ['username', 'password'], caller: 's', ...values }
    const got = await browser('fill', message)
    if (result && message.fields.includes('password')) await browser('outcome', { requestId: message.requestId, result })
    return got
  }

  assert.equal(statSync(folder).mode & 0o777, 0o700)
  assert.equal(statSync(join(folder, 'agent.sock')).mode & 0o777, 0o600)

  await t.test('nothing before a vault is connected', async () => {
    assert.equal((await anyone('status')).state, 'not_setup')
    await assert.rejects(anyone('request', { site, item }), code('not_setup'))
  })

  // The app's connection stays open; what it said goes when it closes.
  const { connect } = await import('node:net')
  const hold = connect(join(folder, 'app.sock'))
  await new Promise(ok => { hold.once('data', ok); hold.write(JSON.stringify({ v: 1, op: 'app_state', state: 'ready', accounts: [account] }) + '\n') })

  await t.test('only the signed app and browser get past their doors', async () => {
    for (const op of ['approve', 'pending', 'deny', 'app_state', 'fill', 'outcome']) await assert.rejects(anyone(op), code('caller_denied'))
    await assert.rejects(app('fill'), code('caller_denied'))
    await assert.rejects(browser('approve'), code('caller_denied'))
    await assert.rejects(anyone('export'), code('bad_request'))
  })

  await t.test('lists accounts by exact site, names masked', async () => {
    const found = await anyone('accounts', { site })
    assert.equal(found.scope, 'vault')
    assert.deepEqual(found.accounts, [{ item, title: 'Example', username: 't***r@example.org', totp: true, passkey: false, grant: 'none' }])
    assert.equal((await anyone('accounts', { site: 'https://example.org' })).accounts.length, 0)
  })

  let grant
  await t.test('a refusal by the owner gives nothing', async () => {
    writeFileSync(join(home, 'deny'), '')
    await assert.rejects(issue(), code('canceled'))
    rmSync(join(home, 'deny'))
    assert.equal((await anyone('list')).grants.length, 0)
    await assert.rejects(fill(), code('no_grant'))
  })

  await t.test('one confirmation, one item, one site', async () => {
    const { requestId } = await anyone('request', { site, item, days: 30 })
    assert.equal((await anyone('request', { site, item, days: 30 })).requestId, requestId)
    const waiting = anyone('wait', { requestId, timeout: 10 })
    grant = (await app('approve', { requestId, ...secrets })).grant
    assert.equal((await waiting).grant, grant)
    await assert.rejects(app('approve', { requestId, ...secrets }), code('canceled'))
    assert.match(output, /CONFIRM .*tester@example\.org.*https:\/\/login\.example\.org/)
    const got = await fill()
    assert.deepEqual(got.values, { username: 'tester@example.org', password: 'synthetic-pass-1' })
    await assert.rejects(fill({ item: other }), code('no_grant'))
    for (const wrong of ['https://login.example.org:8443', 'https://evil-login.example.org', 'https://example.org'])
      await assert.rejects(fill({ site: wrong, frame: wrong }), code('site_mismatch'))
    await assert.rejects(fill({ frame: 'https://ads.example.net' }), code('site_mismatch'))
    for (const wrong of ['http://login.example.org', site + '/', 'https://LOGIN.example.org', 'https://a@login.example.org', 'https://login.example.org.', site + ':443'])
      await assert.rejects(fill({ site: wrong }), code('bad_request'))
    await assert.rejects(fill({ fields: ['password', 'totp'] }), code('bad_request'))
    await assert.rejects(fill({ fields: ['notes'] }), code('bad_request'))
  })

  await t.test('codes only after the password, never the seed', async () => {
    const task = id()
    await assert.rejects(fill({ task, fields: ['totp'] }), code('bad_request'))
    const requestId = id()
    await fill({ task, requestId }, null)
    const got = await fill({ task, fields: ['totp'] })
    const wanted = [0, -30_000].map(async shift => (await totp(secrets.totp, Date.now() + shift)).code)
    assert.ok((await Promise.all(wanted)).includes(got.values.totp))
    assert.deepEqual(Object.keys(got.values).sort(), ['expiresAt', 'totp'])
    await fill({ task, fields: ['totp'] }); await fill({ task, fields: ['totp'] })
    await assert.rejects(fill({ task, fields: ['totp'] }), code('rate_limited'))
    await browser('outcome', { requestId, result: 'signed_in' })
  })

  await t.test('one sign-in per task and a daily limit', async () => {
    const task = id()
    await fill({ task })
    await assert.rejects(fill({ task }), code('rate_limited'))
    let n = 0
    try { for (;; n++) await fill() } catch (e) { assert.equal(e.code, 'rate_limited') }
    const row = (await anyone('list')).grants.find(g => g.id === grant)
    assert.equal(row.usedToday, 20)
    assert.ok(n < 20)
  })

  await t.test('a new confirmation replaces the old one', async () => {
    const next = await issue()
    const rows = (await anyone('list')).grants
    assert.equal(rows.find(g => g.id === grant).state, 'revoked')
    grant = next
    await fill()
  })

  await t.test('a rejected password stops further tries and is dropped', async () => {
    const requestId = id()
    await fill({ requestId }, null)
    assert.equal((await browser('outcome', { requestId, result: 'rejected' })).state, 'stale')
    await assert.rejects(fill(), code('stale'))
    assert.ok(!readFileSync(join(home, 'store.json'), 'utf8').includes('synthetic-pass-1'))
    grant = await issue()
  })

  await t.test('an unconfirmed sign-in stops the site, whatever the task', async () => {
    // A site of its own: the clock is moved forward here.
    const held = 'https://hold.example.org', on = { site: held, frame: held }
    const late = seconds => writeFileSync(join(home, 'shift'), String(seconds))
    const mine = await issue({ site: held })
    await fill(on, 'unknown')
    await assert.rejects(fill(on), code('rate_limited'))
    await fill()
    late(3700)
    await fill(on, null)
    late(7400)
    await fill(on, 'unknown')
    late(11100)
    await assert.rejects(fill(on), code('stale'))
    assert.equal((await anyone('list')).grants.find(g => g.id === mine).state, 'stale')
    late(11200)
    await issue({ site: held })
    await fill(on, 'unknown')
    late(11300)
    const last = await issue({ site: held })
    await fill(on)
    // The password was right and the site wants a text message each time:
    // held for the hour, but the permission does not wear out.
    for (const at of [15000, 18700, 22400, 26100]) {
      late(at)
      await fill(on, 'accepted')
      await assert.rejects(fill(on), code('rate_limited'))
    }
    await anyone('revoke', { grant: last })
    rmSync(join(home, 'shift'))
  })

  await t.test('a one-time grant is good for one sign-in and its code', async () => {
    grant = await issue({ once: true })
    assert.match(output, /CONFIRM .*(one time only|只限一次|一度だけ)/)
    const task = id(), requestId = id()
    await fill({ task, requestId }, null)
    assert.ok(!readFileSync(join(home, 'store.json'), 'utf8').includes('synthetic-pass-1'))
    assert.match((await fill({ task, fields: ['totp'] })).values.totp, /^\d{6}$/)
    await browser('outcome', { requestId, result: 'signed_in' })
    await assert.rejects(fill(), code('expired'))
    // Banks and vaults get nothing else, however the request is worded.
    for (const bank of ['https://www.paypal.com', 'https://vault.bitwarden.com', 'https://my.example.bank']) {
      await anyone('request', { site: bank, item, days: 90 })
      const asked = (await app('pending')).requests.find(r => r.site === bank)
      assert.equal(asked.once, true)
      await app('deny', { requestId: asked.requestId })
    }
    await anyone('request', { site: 'https://notpaypal.com', item })
    const plain = (await app('pending')).requests.find(r => r.site === 'https://notpaypal.com')
    assert.equal(plain.once, false)
    await app('deny', { requestId: plain.requestId })
    grant = await issue()
  })

  await t.test('survives a restart and a locked vault, but not revocation', async () => {
    hold.destroy()
    await stop(); await start()
    assert.equal((await anyone('status')).grants, 1)
    assert.equal((await anyone('accounts', { site })).scope, 'granted')
    await fill()
    assert.equal((await anyone('revoke', { grant })).state, 'revoked')
    await assert.rejects(fill(), code('revoked'))
    await stop(); await start()
    await assert.rejects(fill(), code('revoked'))
    assert.ok(!readFileSync(join(home, 'store.json'), 'utf8').includes('synthetic-pass-1'))
  })

  await t.test('ends on its date', async () => {
    await app('app_state', { state: 'locked' })
    grant = await issue({ days: 1 })
    await fill()
    writeFileSync(join(home, 'shift'), '90000')
    await assert.rejects(fill(), code('expired'))
    rmSync(join(home, 'shift'))
    for (const days of [0, 91]) await assert.rejects(anyone('request', { site, item, days }), code('bad_request'))
  })

  await t.test('the record holds no secret and shows tampering', async () => {
    const path = join(folder, 'grants.log')
    const text = readFileSync(path, 'utf8')
    for (const secret of ['synthetic-pass-1', secrets.totp, 'tester@example.org']) assert.ok(!text.includes(secret))
    const log = await anyone('log')
    assert.equal(log.intact, true)
    assert.ok(log.entries.some(e => e.event === 'refused' && e.code === 'site_mismatch'))
    assert.equal((await anyone('log', { after: log.entries.at(-1).seq })).entries.length, 0)
    await stop()
    writeFileSync(path, text.replace('site_mismatch', 'expired'))
    await start()
    assert.equal((await anyone('log')).intact, false)
  })

  await t.test('the command prints codes, never values', () => {
    const run = (...args) => spawnSync(process.execPath, [join(root, 'cli/bwu.mjs'), ...args], { env: { HOME: home, PATH: process.env.PATH }, encoding: 'utf8' })
    const status = run('status', '--json')
    assert.equal(status.status, 0, status.stderr)
    assert.equal(JSON.parse(status.stdout).v, 1)
    const list = run('grant', 'list', '--json')
    assert.equal(JSON.parse(list.stdout).grants.length > 0, true)
    assert.ok(!list.stdout.includes('synthetic-pass-1'))
    const bad = run('grant', 'revoke', id(), '--json')
    assert.equal(bad.status, exits.no_grant)
    assert.equal(JSON.parse(bad.stdout).code, 'no_grant')
    assert.equal(run('grant', 'fill', '--json').status, exits.bad_request)
  })
})
