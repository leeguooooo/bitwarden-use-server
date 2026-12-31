import test from 'node:test'
import assert from 'node:assert/strict'
import {personalFields} from '../ui/sites.js'
import {preparePersonalFill} from '../ui/extension.js'

function setup() {
  const item={id:'card',type:3,card:{number:'synthetic-number',code:'synthetic-csc',brand:'test-brand'}}
  const tab={id:8,url:'https://shop.test:444/pay'}
  const active={...tab}
  const state={selected:true,documentId:'doc1',scope:':billing'}
  const calls=[]
  const api={tabs:{query:async()=>[active]},scripting:{executeScript:async req=>{
    calls.push(req)
    return [{frameId:0,documentId:state.documentId,result:req.args[4]?req.args[3]+state.scope:true}]
  }}}
  return {item,tab,active,state,calls,prepare:(key='number')=>preparePersonalFill(api,tab,item,key,()=>state.selected)}
}
test('selected field only, exact site and document, one permitted delivery',async()=>{
  const {prepare,calls,tab}=setup()
  const permission=await prepare()
  assert.equal(permission.origin,'https://shop.test:444')
  assert.equal(permission.scope,'billing')
  assert.deepEqual(calls[0].args,[tab.url,'','','field:cc-number',true])
  assert.deepEqual(calls[0].target,{tabId:8,frameIds:[0]})
  const result=await Promise.allSettled([permission.confirm(),permission.confirm()])
  assert.equal(result.filter(r=>r.status==='fulfilled').length,1)
  assert.deepEqual(calls[1].target,{tabId:8,documentIds:['doc1']})
  assert.equal(calls[1].world,'ISOLATED')
  assert.deepEqual(calls[1].args,[tab.url,'','synthetic-number','field:cc-number:billing',false])
  assert.equal(calls.length,2)
})
test('unsupported and restricted fields never reach the page',async()=>{
  const identity={type:4,identity:{phone:'synthetic',address1:'sample',passportNumber:'excluded',
    ssn:'excluded',email:'invalid\ntext',username:'excluded',licenseNumber:'excluded'}}
  assert.deepEqual(personalFields(identity).map(x=>x.token),['address-line1','tel'])
  for(const patch of [{reprompt:1},{viewPassword:false},{organizationId:'team'},{collectionIds:['team']},{viewPassword:0},{deletedDate:'past'}])
    assert.deepEqual(personalFields({...identity,...patch}),[])
  for(const key of ['brand','constructor','__proto__','ssn']) {
    const f=setup()
    await assert.rejects(f.prepare(key))
    assert.equal(f.calls.length,0)
  }
})
test('changing selection, permissions, page, document support or value prevents delivery',async()=>{
  for(const change of [f=>f.active.id++, f=>f.active.url+='#changed', f=>f.active.pendingUrl='https://other.test',
    f=>f.tab.url='http://shop.test', f=>f.item.card.number='changed', f=>f.state.selected=false, f=>f.item.reprompt=1]) {
    const f=setup(),permit=await f.prepare()
    change(f)
    await assert.rejects(permit.confirm())
    assert.equal(f.calls.length,1)
  }
  for(const state of [{documentId:''},{scope:':untrusted'}]) {
    const f=setup()
    Object.assign(f.state,state)
    await assert.rejects(f.prepare())
    assert.equal(f.calls.length,1)
  }
})
test('dropdown permissions preserve purpose, disclose no probe values and bind the final mode',async()=>{
  const f=setup()
  f.item.card.expMonth='03'
  f.state.scope=':shipping:select'
  await assert.rejects(f.prepare('number'))
  const month=await f.prepare('expMonth')
  assert.equal(month.scope,'shipping')
  assert.equal(month.dropdown,true)
  assert.deepEqual(f.calls.at(-1).args,[f.tab.url,'','','field:cc-exp-month',true])
  await month.confirm()
  assert.deepEqual(f.calls.at(-1).args,[f.tab.url,'','03','field:cc-exp-month:shipping:select',false])
  await assert.rejects(month.confirm())
  f.state.scope=':country-select'
  await assert.rejects(f.prepare('expMonth'))
  f.state.scope=':select'
  assert.equal((await f.prepare('expMonth')).scope,'')
})
