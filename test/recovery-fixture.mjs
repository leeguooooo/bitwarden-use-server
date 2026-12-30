// In-memory fixture for the recovery PTY test. The parent controls the
// synthetic authenticator clock over private pipes. No request logs or files.
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { localInbox } from '../scripts/recovery-inbox.mjs'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { totp } from '../ui/totp.js'

const {server,db,env}=fixture()
env.KEYTOMO_RECOVERY_PREVIEW='1'
server.listen(0,'127.0.0.1')
await once(server,'listening')
const origin='http://127.0.0.1:'+server.address().port
const owner=new Vault(origin,null)
const email='drill@example.invalid'
const secret=crypto.randomUUID()
let clock=Date.now(), seed, last
Date.now=()=>clock
const next=async()=>{
  let code
  do {
    clock+=30000
    code=(await totp(seed.uri)).code
  } while (code===last)
  last=code
  return code
}
try {
  for await (const line of createInterface({input:process.stdin,terminal:false})) {
    const {action,value}=JSON.parse(line)
    if (action==='start' && !seed) {
      await owner.setup(email,value,env.SETUP)
      await owner.unlock(email,value)
      if (process.env.KEYTOMO_RECOVERY_INBOX) {
        env.RECOVERY_ALERTS_OWNER_ID=db.prepare('SELECT id FROM owner').get().id
        env.RECOVERY_ALERTS=localInbox(process.env.KEYTOMO_RECOVERY_INBOX,env.RECOVERY_ALERTS_OWNER_ID)
      }
      await owner.save({type:1,name:'Fixture',login:{username:'example',password:secret}})
      seed=await owner.beginTotp()
      await owner.enableTotp(value,seed,await next())
      console.log(JSON.stringify({origin,email}))
    } else if (action==='code' && seed) {
      console.log(await next())
    } else if (action==='verify' && seed) {
      await owner.unlock(email,value,await next())
      const rows=await owner.list()
      if (rows.length!==1 || rows[0].login.password!==secret || !(await owner.security()).twoFactorEnabled)
        throw Error()
      console.log('ok')
    } else throw Error()
  }
} finally {
  await owner.lock()
  server.close()
  db.close()
}
