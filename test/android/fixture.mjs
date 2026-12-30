// Disposable CI-only vault. Finish setup before the TLS endpoint becomes reachable.
// No external account, production configuration, or reusable data.
import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { fixture } from '../local.mjs'
import { Vault } from '../../ui/client.js'
import { validBinding } from '../../src-tauri/android-provider/policy.js'
const binding = 'keytomo-app://org.example.keytomotest/sha256/' + process.argv[2]
if (!validBinding(binding) || process.env.GITHUB_ACTIONS !== 'true' ||
    process.env.RUNNER_ENVIRONMENT !== 'github-hosted') throw Error('Requires disposable GitHub runner')
const {server,env}=fixture()
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const origin='http://127.0.0.1:'+server.address().port
const vault=new Vault(origin)
const email='demo@example.org',pass=randomBytes(20).toString('hex')
await vault.setup(email,pass,env.SETUP)
await vault.unlock(email,pass)
for(const valid of [true,false]){
  const uri=valid?binding:binding.slice(0,-64)+'0'.repeat(64)
  await vault.save({name:valid?'Test account':'Wrong certificate',type:1,login:{
    username:valid?'fixture':'decoy',password:valid?'sample-only-764':'wrong',uris:[{uri,match:1}]}})
}
await vault.lock()
const listener=server.listeners('request')[0]
server.removeListener('request',listener)
const allowed=new Set(['POST /identity/connect/token','GET /v1/items','POST /v1/logout','OPTIONS /v1/items','OPTIONS /v1/logout','OPTIONS /identity/connect/token'])
let remaining=24
server.on('request',(req,res)=>{
  const path=req.method+' '+req.url
  if(!allowed.has(path)||--remaining<0||Number(req.headers['content-length'])>8192){
    res.writeHead(404);res.end();return
  }
  res.on('finish',()=>console.log(path,res.statusCode))
  listener(req,res).catch(()=>res.destroy())
})
writeFileSync('fixture.json',JSON.stringify({origin,email,pass}),{flag:'wx',mode:0o600})
setTimeout(()=>process.exit(0),180000).unref()
