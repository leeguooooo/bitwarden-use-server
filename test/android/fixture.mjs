// Only use the temporary empty test instance created for this specific CI run.
// The synthetic account is deliberately disposable, never use a real profile.
import {fixtureAccount} from './fixture-auth.mjs'
import {Vault} from '../../ui/client.js'
import {validBinding} from '../../src-tauri/android-provider/policy.js'
const binding='keytomo-app://org.example.keytomotest/sha256/'+process.argv[2]
if (!validBinding(binding)) throw Error('Invalid test app')
const {email,pass,server:FIXTURE_URL}=fixtureAccount(process.env)
delete process.env.KEYTOMO_ANDROID_FIXTURE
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
  console.log('Disposable instance prepared and verified')
}finally{await v.lock()}
