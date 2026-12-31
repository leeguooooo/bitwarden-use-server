// Only use the temporary empty test instance created for this specific CI run.
// The synthetic account is deliberately disposable, never use a real profile.
import {createHash} from 'node:crypto'
import {writeFileSync} from 'node:fs'
import {Vault} from '../../ui/client.js'
import {validBinding} from '../../src-tauri/android-provider/policy.js'
const binding='keytomo-app://org.example.keytomotest/sha256/'+process.argv[2]
const {GITHUB_ACTIONS,RUNNER_ENVIRONMENT,GITHUB_RUN_ID,GITHUB_SHA,FIXTURE_URL}=process.env
if(!validBinding(binding)||GITHUB_ACTIONS!=='true'||RUNNER_ENVIRONMENT!=='github-hosted'||
  !/^https:\/\/bwu-[0-9a-f]{16}\.leeguooooo\.workers\.dev$/.test(FIXTURE_URL)||
  !/^[0-9]+$/.test(GITHUB_RUN_ID)||!/^[0-9a-f]{40}$/.test(GITHUB_SHA))throw Error('Disposable fixture required')
const email='ci-'+GITHUB_RUN_ID+'@example.org'
const pass=createHash('sha256').update([FIXTURE_URL,GITHUB_SHA,GITHUB_RUN_ID].join(' ')).digest('hex').slice(0,36)
const v=new Vault(FIXTURE_URL)
try{
  await v.unlock(email,pass)
  if((await v.list()).length)throw Error('Expected a new empty fixture')
  for(const valid of [true,false]){
    const uri=valid?binding:binding.slice(0,-64)+'0'.repeat(64)
    await v.save({type:1,name:valid?'Test account':'Wrong certificate',login:{
      username:valid?'fixture':'decoy',password:valid?'sample-only-764':'wrong',totp:'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',uris:[{uri,match:1}]}})
  }
  if((await v.list()).length!==2)throw Error('Fixture not ready')
  writeFileSync('fixture.json',JSON.stringify({email,pass,server:FIXTURE_URL}),{flag:'wx',mode:0o600})
  console.log('Disposable instance prepared and verified')
}finally{await v.lock()}
