import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runOnce, validRunArgs } from '../cli/agent.mjs'
import { translator } from '../cli/language.mjs'

const t = translator('en')
const posix = ['darwin', 'linux'].includes(process.platform)
function fixture(ctx, exe, argv) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'kt-test-')))
  ctx.after(() => rmSync(home, { recursive: true, force: true }))
  const id = randomUUID()
  const path = realpathSync(exe)
  const principal = { origin: 'https://example.org', email: 'test@example.org' }
  const rule = {
    ...principal,
    item: id,
    executable: path,
    argv,
    sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
  }
  const policy = join(home, 'agents.json')
  const save = () => writeFileSync(policy, JSON.stringify([rule]), { mode: 0o600 })
  save()
  const args = [id, '--', path, ...argv]
  const login = { id, name: 'Synthetic label', type: 1, login: { password: 'synthetic-only-123456' } }
  const run = (ask) => runOnce(home, principal, args, [login], ask, t)
  return { run, login, save, rule, policy, principal, args }
}

test('agent requires UUID, separator, absolute helper, unambiguous arguments', () => {
  const id = randomUUID()
  assert.equal(validRunArgs([id, '--', '/bin/cat']), true)
  for (const args of [
    [id, '--', 'cat'],
    ['title', '--', '/bin/cat'],
    [id, '/bin/cat'],
    [id, '--', '/bin/cat', '\nfoo'],
    [id, '--', '/bin/cat', '\u202ebar'],
  ]) {
    assert.equal(validRunArgs(args), false)
  }
})

test(
  'a single approved run sends password to helper stdin, with no literal in prompt',
  { skip: !posix },
  async (ctx) => {
    const { run, login, rule } = fixture(ctx, '/usr/bin/grep', ['-q', '^synthetic-only-[0-9]*$'])
    let prompts = 0
    await run(async (label) => {
      prompts++
      assert.ok(!label.includes(login.login.password))
      assert.ok(!label.includes(login.name))
      const details = JSON.parse(label.split('\n')[1])
      assert.equal(details.item, login.id)
      assert.equal(details.executable, rule.executable)
      assert.deepEqual(details.argv, rule.argv)
      assert.equal(details.destination, 'stdin (UTF-8)')
      return label.match(/enter ([\da-f]{8})/)[1]
    })
    await assert.rejects(
      run(async () => {
        prompts++
        return 'yes'
      }),
      /Canceled/,
    )
    assert.equal(prompts, 2)
  },
)

test(
  'invalid policy, permission, changed args and foreign origin fail closed',
  { skip: !posix },
  async (ctx) => {
    const { run, rule, args, save, policy, principal } = fixture(ctx, '/bin/cat', [])
    let prompts = 0
    const ask = async () => {
      prompts++
      return 'forbidden'
    }
    args.push('changed')
    await assert.rejects(run(ask), /not authorized/)
    args.pop()
    chmodSync(policy, 0o644)
    await assert.rejects(run(ask), /not authorized/)
    chmodSync(policy, 0o600)
    principal.origin = 'https://other.example.org'
    await assert.rejects(run(ask), /not authorized/)
    principal.origin = rule.origin
    rule.sha256 = '0'.repeat(64)
    save()
    await assert.rejects(run(ask), /not authorized/)
    assert.equal(prompts, 0)
  },
)

test(
  'policy must remain valid across approval, scripts and shell helpers are rejected',
  { skip: !posix },
  async (ctx) => {
    const { run, rule, save } = fixture(ctx, '/bin/cat', [])
    await assert.rejects(
      run(async (label) => {
        rule.sha256 = '0'.repeat(64)
        save()
        return label.match(/enter ([\da-f]{8})/)[1]
      }),
      /not authorized/,
    )
    await assert.rejects(
      fixture(ctx, '/bin/sh', []).run(async () => ''),
      /not authorized/,
    )
  },
)

test('helper failures return only a generic status', { skip: !posix }, async (ctx) => {
  const { run } = fixture(ctx, '/usr/bin/grep', ['-q', '^never-match$'])
  await assert.rejects(
    run(async (label) => label.match(/enter ([\da-f]{8})/)[1]),
    (e) => e.message === t('agentFailed'),
  )
})

test('local helper declines shared records before approval and rechecks permissions after approval',
  { skip: !posix }, async ctx=>{
    const {run,login}=fixture(ctx,'/usr/bin/grep',['-q','^synthetic-only-'])
    login.collectionIds=['shared']
    let prompts=0
    await assert.rejects(run(async()=>{prompts++;return ''}))
    assert.equal(prompts,0)
    login.collectionIds=[]
    await assert.rejects(run(async label=>{
      prompts++
      login.viewPassword=false
      return label.match(/enter ([\da-f]{8})/)[1]
    }))
    assert.equal(prompts,1)
  })
