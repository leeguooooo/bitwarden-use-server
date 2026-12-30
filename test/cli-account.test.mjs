import test from 'node:test'
import assert from 'node:assert/strict'
import { language, translator, describeError } from '../cli/language.mjs'
import { login, account } from '../cli/account.mjs'

const t = translator('en')
test('selects explicit language first and does not print unknown errors', () => {
  assert.equal(language({ KEYTOMO_LANG: 'zh-CN', LANG: 'ja_JP.UTF-8' }, 'en'), 'en')
  assert.equal(language({ LC_ALL: 'zh_TW.UTF-8', LANG: 'ja_JP.UTF-8' }), 'zh')
  assert.equal(language({ LANG: 'ja_JP.UTF-8' }), 'ja')
  assert.equal(language({ LANG: 'fr' }), 'en')
  assert.throws(() => language({}, 'fr'))
  assert.match(translator('ja')('master'), /マスターパスワード/)
  assert.match(translator('zh')('security', '已开启', 3, 6), /剩余恢复码 6/)
  assert.doesNotMatch(describeError(Error('test-private-value'), 'en'), /private/)
})

test('one hidden MFA prompt only on explicit challenge, never on a login failure', async () => {
  for (const input of ['012345', 'a'.repeat(32)]) {
    const calls = []
    const v = {
      async unlock(...args) {
        calls.push(args)
        if (calls.length === 1) throw Object.assign(Error(), { code: 'MFA_REQUIRED' })
      },
    }
    await login(
      v,
      'tester',
      'example',
      async (_, hidden) => {
        assert.equal(hidden, true)
        return input
      },
      t,
    )
    assert.deepEqual(calls, [
      ['tester', 'example'],
      ['tester', 'example', input],
    ])
  }
  let prompts = 0
  await assert.rejects(
    login(
      {
        unlock() {
          throw Error('stop')
        },
      },
      'tester',
      'test',
      () => prompts++,
      t,
    ),
    /stop/,
  )
  assert.equal(prompts, 0)
})
test('password change and revocation require confirmation plus fresh MFA when enabled', async () => {
  const calls = []
  const v = {
    security: async () => ({ twoFactorEnabled: true, sessions: 2, recoveryCodesRemaining: 7 }),
    changePassword: async (...args) => calls.push(['change', ...args]),
    revokeSessions: async (...args) => calls.push(['revoke', ...args]),
  }
  assert.match(await account('security', v, 'old', null, t), /Sessions: 2/)
  const next = 'synthetic next password'
  let answers = ['cancel']
  const ask = async (_, hidden) => {
    const answer = answers.shift()
    if (!['cancel', 'revoke', 'change'].includes(answer)) assert.equal(hidden, true)
    return answer
  }
  await assert.rejects(account('revoke-sessions', v, 'old', ask, t), /Canceled/)
  answers = [next, 'different']
  await assert.rejects(account('change-password', v, 'old', ask, t), /match/)
  answers = ['revoke', 'fail']
  await assert.rejects(account('revoke-sessions', v, 'old', ask, t), /Invalid/)
  assert.equal(calls.length, 0)
  answers = ['revoke', '012345', next, next, 'change', '123456']
  await account('revoke-sessions', v, 'old', ask, t)
  await account('change-password', v, 'old', ask, t)
  assert.deepEqual(calls, [
    ['revoke', 'old', '012345'],
    ['change', 'old', next, '123456'],
  ])
})

test('reset-access requires precise confirmation and a fresh code on MFA accounts',async()=>{
  const changes=[]
  const vault={
    security:async()=>({twoFactorEnabled:true,canResetAccess:true}),
    resetAccess:async (...args)=>changes.push(args),
  }
  const answers=['reset','RESET','a'.repeat(32),'RESET','012345']
  const ask=async()=>answers.shift()
  await assert.rejects(account('reset-access',vault,'synthetic',ask,t))
  await assert.rejects(account('reset-access',vault,'synthetic',ask,t))
  assert.equal(changes.length,0)
  await account('reset-access',vault,'synthetic',ask,t)
  assert.deepEqual(changes,[['synthetic','RESET','012345']])
})
