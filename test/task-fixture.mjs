// Disposable owner and requester. Invitation credentials stay inside this fixture.
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {fixture} from './local.mjs'
import {Vault} from '../ui/client.js'
import {parseMemberLink,memberRead,memberResources,memberTasks,requestMemberTask} from '../ui/team-client.js'
import assert from 'node:assert/strict'

const {db,env,server}=fixture()
server.listen(0,'127.0.0.1')
await once(server,'listening')
const origin='http://127.0.0.1:'+server.address().port
const email='tasks@example.invalid',v=new Vault(origin,null)
let credentials,resource
try {
  for await (const line of createInterface({input:process.stdin,terminal:false})) {
    const message=JSON.parse(line)
    if (!credentials && message.action==='start') {
      await v.setup(email,message.master,env.SETUP)
      await v.unlock(email,message.master)
      const team=await v.team()
      const invite=await team.invite({label:'Synthetic requester'})
      credentials=parseMemberLink(new URL(invite.link).hash)
      resource=await team.put({vaultId:'dispatch',environment:'qa',
        fields:[['SELECTED_FIELD',message.value],['SECOND_FIELD',message.other]],memberIds:[]})
      await v.lock()
      console.log(JSON.stringify({origin,email,link:invite.link,member:invite.id,resource:resource.id}))
      continue
    }
    assert.ok(credentials)
    const list=await memberTasks(origin,credentials)
    const task=list.find(item=>item.id===message.id)
    assert.ok(task)
    assert.equal((await memberResources(origin,credentials)).length,0)
    await assert.rejects(memberRead(origin,credentials,resource))
    if (message.action==='request') {
      await requestMemberTask(origin,credentials,task)
      console.log('requested')
    } else if (message.action==='status') {
      console.log(task.state)
    } else throw Error()
  }
} finally {
  await v.lock()
  server.close()
  db.close()
}
