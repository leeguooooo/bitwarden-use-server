import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deploy, probe } from '../scripts/deploy.mjs'
const id = 'a'.repeat(32)
const uuid = '20000000-aaaa-bbbb-cccc-000000000001'
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bwu-deploy-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const calls = []
  const state = { accounts: [{ id }], loggedIn: true, dbs: [], registration: true }
  const options = {
    dir,
    check: async (_, marker) => {
      assert.equal(marker, state.deployment)
      return state.registration
    },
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
      assert.match(conf.vars.KEYTOMO_DEPLOY_ID, /^[a-f0-9]{32}$/)
      assert.notEqual(conf.vars.KEYTOMO_DEPLOY_ID, state.deployment)
      state.deployment = conf.vars.KEYTOMO_DEPLOY_ID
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
  await assert.rejects(deploy({ account: 'b'.repeat(32) }, options), /未授权|not authorized|未承認/)
  assert.equal(state.dbs.length, 0)
  state.badHost = true
  await assert.rejects(deploy({}, options), /workers.dev/)
  state.dbs[0].uuid = uuid.replace(/1$/, '2')
  await assert.rejects(deploy({}, options), /D1/)
  state.dbs = []
  await assert.rejects(deploy({}, options), /D1/)
  assert.equal(state.dbs.length, 0)
})

import { deployment, serverCommand } from '../cli/server.mjs'
test('upgrade pins the active Worker, account and database, and does not send secrets', async (t) => {
  const { options, calls, state } = fixture(t)
  state.registration = false
  const { origin } = await deploy({ account: id }, options)
  const base = options.dir
  const target = deployment(origin, base)
  assert.equal(target.database, uuid)
  assert.equal(deployment('https://another.example.org', base), undefined)
  const upgrade = { account: id, database: uuid, upgradeOrigin: origin }
  calls.length = 0
  await assert.rejects(
    deploy({ ...upgrade, upgradeOrigin: origin.replace('dev.workers', 'other.workers') }, options),
  )
  await assert.rejects(deploy({ ...upgrade, database: uuid.replace(/1$/, '2') }, options))
  assert.ok(calls.every((call) => call[0] === 'whoami'))
  const urls = []
  const request = async (url, init) => {
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'error')
    urls.push(url)
    if (url.endsWith('/sync'))
      return new Response(null, { status: 401, headers: { 'Cache-Control': 'no-store' } })
    return Response.json(
      url.endsWith('/info')
        ? { protocol: 1, registration: false }
        : { environment: { api: origin + '/api', identity: origin + '/identity' } },
      {headers:{'cache-control':'no-store'}},
    )
  }
  const deps = {
    base,
    lang: 'en',
    request,
    ask: async () => 'upgrade',
    print: () => {},
    deploy: async (args) => {
      assert.deepEqual(args, ['--account', id, '--upgrade-origin', origin, '--database', uuid])
      return deploy(upgrade, options)
    },
  }
  await assert.rejects(serverCommand('upgrade', origin, { ...deps, ask: async () => 'no' }), /Canceled/)
  assert.ok(!calls.some((a) => a[0] === 'deploy'))
  await serverCommand('upgrade', origin, deps)
  assert.equal(urls.length, 9)
  const cmd = calls.find((a) => a[0] === 'deploy')
  assert.ok(cmd.includes('--keep-vars') && !cmd.includes('--secrets-file'))
  assert.ok(!calls.some((a) => a[1] === 'create'))
  state.dbs = []
  await assert.rejects(deploy(upgrade, options), /D1/)
  assert.ok(!calls.some((a) => a[1] === 'create'))
})
test('doctor rejects incompatible services and unexpected public sync without printing response bodies', async () => {
  const result = []
  const opts = {
    lang: 'en',
    print: (msg) => result.push(msg),
    request: async (url) =>
      Response.json({
        protocol: 1,
        registration: false,
        environment: { api: 'https://example.org/api', identity: 'https://example.org/identity' },
        private: 'private-fixture',
      }),
  }
  await serverCommand('status', 'https://example.org', opts)
  assert.deepEqual(result, ['https://example.org · Initialized'])
  await assert.rejects(serverCommand('doctor', 'https://example.org', opts), /incompatible/)
  assert.equal(result.length, 1)
})

test('deployment readiness requires consecutive matching responses from the current rollout', async () => {
  const origin = 'https://bwu-fixture.example.org'
  const marker = '1'.repeat(32)
  const current = { protocol: 1, registration: false, deployment: marker }
  const previous = { ...current, deployment: '2'.repeat(32) }
  const series = [previous, current, previous, current, null, current,
    { ...current, registration: true }, current, current]
  const wait = async () => {}
  const request = async (url, opts) => {
    if (url !== origin + '/v1/info') {
      assert.ok(['/api/sync','/versions','/v1/setup','/identity/connect/token'].some(path=>url.endsWith(path)))
      assert.equal(opts.credentials, 'omit')
      if (url.endsWith('/token')) return Response.json({error:'invalid_grant'},{status:400,headers:{'x-keytomo-deployment':marker}})
      return new Response(null,{status:401,headers:{'x-keytomo-deployment':marker}})
    }
    assert.equal(opts.redirect, 'error')
    assert.equal(opts.cache, 'no-store')
    const data = series.shift()
    return data ? Response.json(data) : Response.json(current, { status: 503 })
  }
  assert.equal(await probe(origin, marker, { request, wait }), false)
  assert.equal(series.length, 0)
  for (const data of [previous, { protocol: 1, registration: true }, { ...current, protocol: 2 }])
    await assert.rejects(probe(origin, marker, { request: async () => Response.json(data), wait }))
})

test('custom domain upgrades keep the pinned Worker and probe both hostnames', async t => {
  const { options, calls, state } = fixture(t)
  state.registration = false
  const first = await deploy({}, options)
  const path = join(options.dir, '.local/cloud', id, 'state.json')
  const record = JSON.parse(readFileSync(path))
  const alias = 'https://vault.example.org'
  const save = value => writeFileSync(path, JSON.stringify({ ...record, publicOrigin: value }))
  save(alias)
  assert.equal(deployment(alias, options.dir).origin, first.origin)
  assert.equal(deployment(alias + '.invalid', options.dir), undefined)
  const checked = []
  const check = async url => { checked.push(url); return false }
  await deploy({account:id, database:uuid, upgradeOrigin:first.origin}, {...options,check})
  assert.deepEqual(checked,[first.origin,alias])
  const config = JSON.parse(readFileSync(join(options.dir,'.local/cloud',id,'wrangler.json')))
  assert.deepEqual(config.routes,[{pattern:'vault.example.org',custom_domain:true}])
  const count = calls.filter(x=>x[0]==='deploy').length
  for(const bad of ['http://vault.example.org',alias+'/path',alias+'@example.org','https://x.workers.dev','https://*.example.org']){
    save(bad)
    await assert.rejects(deploy({},options))
  }
  assert.equal(calls.filter(x=>x[0]==='deploy').length,count)
})

test('rollout never accepts an old, unavailable or unprotected route alongside a matching info page', async () => {
  const origin='https://vault.example.org'
  const deployment='a'.repeat(32)
  const info=()=>Response.json({deployment,protocol:1,registration:true})
  for (const [status,marker] of [[401,'b'.repeat(32)], [404,deployment],[200,deployment],[503,deployment]]) {
    const request = async (url, options) => {
      assert.equal(options.method,undefined)
      if (url.endsWith('/v1/info')) return info()
      assert.equal(options.credentials,'omit')
      assert.equal(options.headers,undefined)
      return new Response(null,{status,headers:{'x-keytomo-deployment':marker}})
    }
    await assert.rejects(probe(origin,deployment,{request,wait:async()=>{}}))
  }
  const seen=[]
  const request=async url=>{
    if (url.endsWith('/v1/info')) return info()
    seen.push(url)
    if (url.endsWith('/token')) return Response.json({error:'invalid_grant'},{status:400,headers:{'x-keytomo-deployment':deployment}})
    return new Response(null,{status:seen.length===2?404:401,headers:{'x-keytomo-deployment':deployment}})
  }
  assert.equal(await probe(origin,deployment,{request,wait:async()=>{}}),true)
  assert.deepEqual(seen.map(url=>url.split('/').at(-1)),['sync','setup','sync','setup','token','versions','setup','token'])
})

test('the installed Worker serves the same marker on anonymous denials and its setup page',async t=>{
  const {fixture:local}=await import('./local.mjs')
  const {env,db,server}=local()
  const marker='a'.repeat(32)
  env.KEYTOMO_DEPLOY_ID=marker
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>{server.close();db.close()})
  const origin='http://127.0.0.1:'+server.address().port
  assert.equal(await probe(origin,marker,{wait:async()=>{}}),true)
  assert.equal(db.prepare('select count(*) n from owner').get().n,0)
})

test('new hostname can settle after a minute without repeating the deployment or weakening the checks',async()=>{
  const origin='https://lab.example.org', deployment='a'.repeat(32)
  let elapsed=0
  const seen=[]
  const wait=async ms=>{elapsed+=ms}
  const now=()=>elapsed
  const request=async(url,options)=>{
    assert.equal(options.method,undefined)
    assert.equal(options.redirect,'error')
    if(elapsed<65_000)return new Response(null,{status:404})
    if(url.endsWith('/v1/info'))return Response.json({protocol:1,deployment,registration:false})
    seen.push(url.split('/').at(-1))
    return new Response(null,{status:401,headers:{'x-keytomo-deployment':deployment}})
  }
  assert.equal(await probe(origin,deployment,{wait,now,request}),false)
  assert.deepEqual(seen,['sync','versions'])
  assert.ok(elapsed<120_000)
  elapsed=0
  const outage=async()=>{elapsed+=5000;throw new Error('offline')}
  await assert.rejects(probe(origin,deployment,{wait,now,request:outage}))
  assert.ok(elapsed<=120_000)
})

test('doctor separates legacy service checks from rollout consistency and rejects mixed or cacheable responses',async()=>{
  const origin='https://vault.example.test',mark='1'.repeat(32),other='2'.repeat(32)
  const paths=['/v1/info','/api/config','/api/sync']
  const command=async(markers,cacheIndex=-1,lang='en')=>{
    const lines=[],calls=[]
    const request=async(url,opts)=>{
      assert.equal(opts.credentials,'omit')
      assert.equal(opts.redirect,'error')
      assert.equal(opts.cache,'no-store')
      assert.equal(opts.headers,undefined)
      const i=calls.length
      assert.equal(url,origin+paths[i])
      calls.push(url)
      const headers={'cache-control':i===cacheIndex?'x-no-store, public':'private, No-Store'}
      if (markers[i]!==null) headers['x-keytomo-deployment']=markers[i]
      if (i===2) return new Response('sensitive fixture',{status:401,headers})
      return Response.json(i===0 ? {protocol:1,registration:false,deployment:mark} :
        {environment:{api:origin+'/api',identity:origin+'/identity'}},{headers})
    }
    try {
      await serverCommand('doctor',origin,{request,lang,print:line=>lines.push(line)})
      assert.equal(lines.length,2)
      assert.equal(calls.length,3)
      return lines[1]
    } catch(error) {
      assert.deepEqual(lines,[])
      assert.doesNotMatch(error.message,/sensitive fixture/)
      throw error
    }
  }
  for (const [lang,verified,legacy] of [['en',/matches across/,/did not provide/],['zh',/标识一致/,/无法核对/],['ja',/一致しました/,/確認できません/]]) {
    assert.match(await command([mark,mark,mark],-1,lang),verified)
    assert.match(await command([null,null,null],-1,lang),legacy)
  }
  for (let i=0;i<3;i++) {
    for(const bad of [other,null,'']) {
      const markers=[mark,mark,mark]
      markers[i]=bad
      await assert.rejects(command(markers),/Deployment IDs/)
    }
    await assert.rejects(command([mark,mark,mark],i),/no-store/)
  }
})

test('mail binding is opt-in, pinned across upgrades and removable without changing the database',async t=>{
  const {options,state}=fixture(t)
  const from='share@example.invalid'
  const path=join(options.dir,'.local','cloud',id,'wrangler.json')
  const config=()=>JSON.parse(readFileSync(path))
  const first=await deploy({},options)
  assert.equal(config().send_email,undefined)
  const upgrade={account:id,upgradeOrigin:first.origin,database:uuid}
  state.registration=false
  await assert.rejects(deploy({...upgrade,shareFrom:'not an address'},options))
  await assert.rejects(deploy({...upgrade,shareFrom:from,disableShareMail:true},options))
  await deploy({...upgrade,shareFrom:from},options)
  await deploy(upgrade,options)
  assert.deepEqual(config().send_email,[{name:'SHARE_MAIL'}])
  assert.equal(config().vars.SHARE_FROM,from)
  await deploy({...upgrade,disableShareMail:true},options)
  assert.equal(config().send_email,undefined)
  assert.equal(config().vars.SHARE_FROM,undefined)
  assert.equal(state.dbs.length,1)
})

test('failed mail deployment or probe preserves the previously verified configuration',async t=>{
  const {options,state}=fixture(t)
  const first=await deploy({},options)
  const path=join(options.dir,'.local','cloud',id)
  const local=()=>JSON.parse(readFileSync(join(path,'state.json')))
  const config=()=>JSON.parse(readFileSync(join(path,'wrangler.json')))
  const upgrade={account:id,upgradeOrigin:first.origin,database:uuid}
  state.registration=false
  const shareFrom='share@example.invalid'
  const fail={...options,check:async()=>{throw Error('probe failure')}}
  await assert.rejects(deploy({...upgrade,shareFrom},fail),/probe failure/)
  assert.equal(local().shareFrom,undefined)
  assert.equal(local().mailChangePending,config().vars.KEYTOMO_DEPLOY_ID)
  await deploy(upgrade,options)
  assert.equal(local().mailChangePending,undefined)
  assert.equal(config().send_email,undefined)
  await deploy({...upgrade,shareFrom},options)
  await assert.rejects(deploy({...upgrade,disableShareMail:true},fail),/probe failure/)
  assert.equal(local().shareFrom,shareFrom)
  await deploy(upgrade,options)
  assert.equal(config().vars.SHARE_FROM,shareFrom)
})

test('first installation waits for both setup and identity routing without posting any data',async()=>{
  const origin='https://new.example.invalid', marker='a'.repeat(32)
  for (const lagging of ['/v1/setup','/identity/connect/token']) {
    const requests=[]
    let failed=false
    const request=async(url,options)=>{
      const path=new URL(url).pathname
      requests.push({path,options})
      if (path==='/v1/info') return Response.json({protocol:1,deployment:marker,registration:true})
      const late=path===lagging && !failed
      if (late) failed=true
      if (!late && path.endsWith('/token'))
        return Response.json({error:'invalid_grant'},{status:400,headers:{'x-keytomo-deployment':marker}})
      return new Response(null,{status:late?404:401,headers:{'x-keytomo-deployment':marker}})
    }
    assert.equal(await probe(origin,marker,{request,wait:async()=>{}}),true)
    assert.equal(requests.filter(r=>r.path===lagging).length,3)
    for (const {options} of requests) {
      assert.equal(options.method??'GET','GET')
      assert.equal(options.body,undefined)
      assert.equal(options.headers,undefined)
      assert.equal(options.credentials,'omit')
      assert.equal(options.redirect,'error')
    }
  }
})

test('a generic error or stale deployment on the token path cannot confirm first setup',async()=>{
  const origin='https://new.example.invalid', deployment='a'.repeat(32)
  for(const [status,error,marker] of [[400,'unavailable',deployment],[400,'invalid_grant','b'.repeat(32)],[401,'invalid_grant',deployment],[200,'invalid_grant',deployment]]){
    const request=async url=>{
      if (url.endsWith('/v1/info')) return Response.json({protocol:1,deployment,registration:true})
      if (url.endsWith('/token')) return Response.json({error},{status,headers:{'x-keytomo-deployment':marker}})
      return new Response(null,{status:401,headers:{'x-keytomo-deployment':deployment}})
    }
    await assert.rejects(probe(origin,deployment,{request,wait:async()=>{}}))
  }
})

test('new workers.dev vault checks again after propagation, retries only reads, and keeps upgrade latency short',async()=>{
  const origin='https://bwu-0011223344556677.example.workers.dev', marker='c'.repeat(32)
  for (const fresh of [true,false]){
    let elapsed=0, failOnce=fresh
    const tokenChecks=[], infoChecks=[]
    const request=async(url,opts)=>{
      assert.equal(opts.method??'GET','GET')
      if(url.endsWith('/info')){
        infoChecks.push(elapsed)
        return Response.json({protocol:1,registration:fresh,deployment:marker})
      }
      const headers={'x-keytomo-deployment':marker}
      if (url.endsWith('/token')) {
        tokenChecks.push(elapsed)
        if (elapsed>=60000 && failOnce) {
          failOnce=false
          return new Response(null,{status:404})
        }
        return Response.json({error:'invalid_grant'},{status:400,headers})
      }
      return new Response(null,{status:401,headers})
    }
    const result=await probe(origin,marker,{request,wait:async ms=>{elapsed+=ms},now:()=>elapsed})
    assert.equal(result,fresh)
    assert.ok(elapsed<120000)
    if (fresh){
      assert.deepEqual(tokenChecks,[0,60000,62000,63000])
      assert.deepEqual(infoChecks,tokenChecks)
    } else {
      assert.deepEqual(tokenChecks,[])
      assert.deepEqual(infoChecks,[0,1000])
    }
  }
})
