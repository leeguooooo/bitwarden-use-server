import test from 'node:test'
import assert from 'node:assert/strict'
import {linkArgs, linkCommand} from '../cli/links.mjs'
import {translator, CliError} from '../cli/language.mjs'
import {structuredField} from '../ui/fields.js'

function records(t) {
  const a = crypto.randomUUID(), b = crypto.randomUUID(), anchor = crypto.randomUUID()
  const original = {name:'Private',type:1,value:'synthetic-hidden'}
  const items = [{id:a,revisionDate:'a',name:'Source',fields:[original]},
    {id:b,revisionDate:'b',name:'Target',fields:[structuredField('anchor',anchor)]}]
  const logs = [], writes = []
  for (const method of ['log','error']) t.mock.method(console,method,(...args)=>logs.push(args.join(' ')))
  const v = {list:async()=>structuredClone(items), save:async item=>{writes.push(item);items[0]=item}}
  const run=(action,id=a,target=b,ask=async()=>action)=>
    linkCommand(action==='list'?[action,id]:[action,id,target],v,
      {t:translator('en'),ask,safe:String})
  return {a,b,anchor,items,writes,run,logs,original}
}

test('CLI relationships resolve backup aliases but write only to current IDs',async t=>{
  const {a,b,anchor,items,writes,run,logs,original} = records(t)
  assert.equal(linkArgs(['add',a,a]),false)
  assert.equal(linkArgs(['list',a,'--reveal']),false)
  await assert.rejects(run('add',a,anchor),CliError)
  await assert.rejects(run('add',a,b,async()=>''),CliError)
  assert.equal(writes.length,0)
  await run('add')
  assert.deepEqual(writes[0].fields,[original,structuredField('related',anchor)])
  await assert.rejects(run('add'),CliError)
  await run('list',b)
  await run('list',a)
  assert.ok(logs.includes('<- '+a+' Source') && logs.includes('-> '+b+' Target'))
  assert.ok(!logs.join('').includes('synthetic-hidden') && !logs.join('').includes(anchor))
  await run('remove')
  assert.deepEqual(items[0].fields,[original])
  assert.equal(items.length,2)
  assert.equal(writes.length,2)
})
test('CLI refuses stale target, missing link, ambiguous aliases and reprompt records', async t=>{
  const {a,b,anchor,items,writes,run} = records(t)
  await assert.rejects(run('remove'),CliError)
  await assert.rejects(run('add',a,b,async()=>{items[1].revisionDate='new';return 'add'}),CliError)
  items.push({...items[1],id:crypto.randomUUID()})
  await assert.rejects(run('add'),CliError)
  items.pop()
  items[0].reprompt=1
  await assert.rejects(run('add'),CliError)
  assert.equal(writes.length,0)
})
