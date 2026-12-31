// Per-run synthetic credentials, scoped to the exact disposable hostname.
// A public workflow ID, branch or commit is never sufficient to sign in.
export function fixtureAccount(env,now=Date.now()) {
  const origin=env.FIXTURE_URL
  const match=typeof env.KEYTOMO_ANDROID_FIXTURE==='string' &&
    /^([a-f0-9]{16}):([0-9]{13}):([a-f0-9]{36})$/.exec(env.KEYTOMO_ANDROID_FIXTURE)
  if (!match || env.GITHUB_ACTIONS!=='true' || env.RUNNER_ENVIRONMENT!=='github-hosted' ||
      env.GITHUB_REPOSITORY!=='leeguooooo/keytomo-server' || env.GITHUB_REPOSITORY_OWNER!==env.GITHUB_REPOSITORY.split('/')[0] || env.GITHUB_REF!=='refs/heads/rewrite' ||
      env.GITHUB_EVENT_NAME!=='workflow_dispatch' || env.GITHUB_ACTOR!==env.GITHUB_REPOSITORY_OWNER ||
      env.GITHUB_TRIGGERING_ACTOR!==env.GITHUB_REPOSITORY_OWNER || env.GITHUB_RUN_ATTEMPT!=='1' ||
      origin!=='https://bwu-'+match[1]+'.leeguooooo.workers.dev' ||
      !Number.isSafeInteger(now) || Number(match[2])<=now || Number(match[2])-now>3600000)
    throw Error('Fresh disposable fixture required')
  return {email:'ci-'+match[1]+'@example.org',pass:match[3],server:origin}
}
