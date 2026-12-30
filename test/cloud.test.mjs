import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deploy } from '../scripts/deploy.mjs'
const id = 'a'.repeat(32)
const uuid = '20000000-aaaa-bbbb-cccc-000000000001'
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bwu-deploy-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const calls = []
  const state = { accounts: [{ id }], loggedIn: true, dbs: [], registration: true }
  const options = {
    dir,
    check: async () => state.registration,
    run(args, account) {
      calls.push(args)
      if (args[0] === 'whoami') return JSON.stringify({ loggedIn: state.loggedIn, accounts: state.accounts })
      if (args[0] === 'login') {
        state.loggedIn = true
        return ''
      }
      assert.equal(account, id)
      if (args[0] === 'd1') {
        if (args[1] === 'list') return JSON.stringify(state.dbs)
        if (args[1] === 'create') {
          state.dbs.push({ name: args[2], uuid })
          if (state.interrupt) throw Error('connection reset')
          return ''
        }
        assert.equal(args[1], 'execute')
        assert.ok(args.includes('--remote'))
        return ''
      }
      assert.equal(args[0], 'deploy')
      const conf = JSON.parse(readFileSync(args[args.indexOf('--config') + 1]))
      assert.equal(conf.d1_databases[0].database_id, uuid)
      assert.equal(conf.ratelimits[0].name, 'AUTH_LIMIT')
      assert.equal(conf.account_id, id)
      return '  https://' + conf.name + '.dev.workers.dev' + (state.badHost ? '.example.org' : '') + '\n'
    },
  }
  return { calls, state, options }
}
test('OAuth device login, multiple accounts, idempotent deploy and scoped secrets', async (t) => {
  const { calls, state, options } = fixture(t)
  state.loggedIn = false
  state.accounts.push({ id: 'b'.repeat(32) })
  options.select = async (accounts) => accounts[0].id
  const first = await deploy({ device: true }, options)
  assert.deepEqual(calls[1], ['login', '--device'])
  assert.equal(first.setup.length, 64)
  assert.equal(statSync(first.secretFile).mode & 0o777, 0o600)
  assert.ok(!JSON.stringify(calls).includes(first.setup))
  const second = await deploy({}, options)
  assert.deepEqual(second, first)
  state.registration = false
  assert.equal((await deploy({}, options)).setup, null)
  assert.equal(calls.filter((args) => args[1] === 'create').length, 1)
})
test('interrupted D1 creation resumes, missing secret never rotates', async (t) => {
  const { state, options } = fixture(t)
  state.interrupt = true
  await assert.rejects(deploy({}, options), /connection reset/)
  const result = await deploy({}, options)
  assert.equal(state.dbs.length, 1)
  unlinkSync(result.secretFile)
  await assert.rejects(deploy({}, options), /PEPPER/)
})
test('reject wrong account, swapped or missing D1, lookalike deployment URL', async (t) => {
  const { state, options } = fixture(t)
  await assert.rejects(deploy({ account: 'b'.repeat(32) }, options), /未授权/)
  assert.equal(state.dbs.length, 0)
  state.badHost = true
  await assert.rejects(deploy({}, options), /workers.dev/)
  state.dbs[0].uuid = uuid.replace(/1$/, '2')
  await assert.rejects(deploy({}, options), /D1 实例/)
  state.dbs = []
  await assert.rejects(deploy({}, options), /D1 实例/)
  assert.equal(state.dbs.length, 0)
})
