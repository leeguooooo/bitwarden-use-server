import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {fixtureAccount} from './android/fixture-auth.mjs'

test('the mobile fixture requires a private, short-lived value bound to the exact disposable host',()=>{
  const now=Date.now()
  const pass=randomBytes(18).toString('hex'), host=randomBytes(8).toString('hex')
  const env={
    GITHUB_REPOSITORY:'leeguooooo/keytomo-server',GITHUB_REPOSITORY_OWNER:'leeguooooo',
    GITHUB_ACTOR:'leeguooooo',GITHUB_TRIGGERING_ACTOR:'leeguooooo',GITHUB_REF:'refs/heads/rewrite',
    GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_RUN_ATTEMPT:'1',GITHUB_ACTIONS:'true',
    RUNNER_ENVIRONMENT:'github-hosted',FIXTURE_URL:'https://bwu-'+host+'.leeguooooo.workers.dev',
  }
  assert.throws(()=>fixtureAccount(env,now))
  env.KEYTOMO_ANDROID_FIXTURE=[host,now+60000,pass].join(':')
  const account=fixtureAccount(env,now)
  assert.ok(account.pass===pass && account.server===env.FIXTURE_URL)
  assert.match(account.email,/^ci-[0-9a-f]{16}@example.org$/)
  assert.throws(()=>fixtureAccount(env,now+60000))
  assert.throws(()=>fixtureAccount(env,now-3600000))
  for(const patch of [
    {GITHUB_ACTOR:'other'},{GITHUB_TRIGGERING_ACTOR:'other'},{GITHUB_REPOSITORY:'other/keytomo-server'},
    {GITHUB_EVENT_NAME:'pull_request'},{GITHUB_REF:'refs/heads/other'},{GITHUB_RUN_ATTEMPT:'2'},
    {RUNNER_ENVIRONMENT:'self-hosted'},{FIXTURE_URL:env.FIXTURE_URL+'/path'},
    {FIXTURE_URL:'https://bwu-'+randomBytes(8).toString('hex')+'.leeguooooo.workers.dev'},
  ]) assert.throws(()=>fixtureAccount({...env,...patch},now),e=>e.message==='Fresh disposable fixture required')
})
