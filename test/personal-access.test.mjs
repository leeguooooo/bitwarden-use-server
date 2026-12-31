import test from 'node:test'
import assert from 'node:assert/strict'
import {canDraft} from '../ui/drafts.js'
import {createBackup} from '../ui/backup.js'
import {matches} from '../ui/tools.js'
import {personalFields} from '../ui/sites.js'
import {candidates} from '../src-tauri/android-provider/policy.js'
import {signInOptions} from '../ui/review.js'
import {itemLinks} from '../ui/fields.js'
import {fillLogin} from '../ui/extension.js'

const url='https://github.com/login'
const binding='keytomo-app://org.example.synthetic/sha256/'+'ab'.repeat(32)
const login={type:1,id:crypto.randomUUID(),login:{username:'demo',password:'example',uris:[{uri:url},{uri:binding}]}}
const denied=[
  {reprompt:1},{reprompt:'0'},{reprompt:false},{viewPassword:false},{viewPassword:0},
  {viewPassword:null},{viewPassword:'true'},{deletedDate:''},{deletedDate:'2026-01-01'},
  {organizationId:'shared'},{organizationId:''},{organizationUseTotp:true},
  {collectionIds:['group']},{collectionIds:'group'},{collectionIds:{}},
]
test('personal fill, sign-in guides and linked-item selection agree on sensitive record eligibility',()=>{
  for(const flags of [{},{reprompt:0,viewPassword:true,organizationId:null,collectionIds:[],organizationUseTotp:false},...denied]){
    const item={...login,...flags}
    const ok=!denied.includes(flags)
    assert.equal(canDraft({...item,key:"wrapped",revisionDate:"rev"}),ok)
    assert.equal(matches(item,url),ok)
    assert.equal(candidates([item],binding).length,Number(ok))
    assert.equal(Boolean(signInOptions(item).length),ok)
    assert.equal(Boolean(itemLinks([item]).get(item.id)),ok)
    assert.equal(personalFields({type:3,card:{number:'test'},...flags}).length,Number(ok))
    assert.equal(personalFields({type:4,identity:{city:'example'},...flags}).length,Number(ok))
  }
})
test('permission changes between probe and fill stop every disclosure',async()=>{
  for(const patch of denied){
    const item=structuredClone(login)
    const tab={id:2,url}
    const calls=[]
    const api={tabs:{query:async()=>[tab]},scripting:{executeScript:async req=>{
      calls.push(req.args)
      Object.assign(item,patch)
      return [{frameId:0,documentId:'page',result:'login'}]
    }}}
    await assert.rejects(fillLogin(api,tab,item,()=>true))
    assert.deepEqual(calls,[[url,'','','login',true]])
  }
})

test('protected metadata cannot be stripped by exporting a personal backup',async()=>{
  for (const flags of denied) {
    await assert.rejects(createBackup([{type:1,name:'Example',login:login.login,...flags}],crypto.randomUUID()))
  }
})
