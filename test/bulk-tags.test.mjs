import assert from 'node:assert/strict'
import test from 'node:test'
import {tagTree, tagPlan, tagsFor, search} from '../ui/tools.js'

const field = value => ({name:'1Password Tag', type:0, value})
const hidden = {...field('Work/private'), type:1}
const linked = {...field('Work/internal'), linkedId:100}
const alpha = {id:'a', type:2, name:'Alpha', revisionDate:'r1',
  fields:[hidden,field('Work/Apps'),linked,field('work/Servers/東京'),field('Workout')]}
const beta = {id:'b',type:2,name:'Beta',revisionDate:'r2'}

test('tag paths count items once and never touch hidden, linked or similarly named fields', () => {
  assert.equal(tagTree([alpha]).find(x=>x.path==='Work').count,1)
  const [renamed] = tagPlan([alpha,beta],'rename','WORK','Team')
  assert.deepEqual(tagsFor(renamed), ['Team/Apps','Team/Servers/東京','Workout'])
  assert.equal(search([renamed],'tag:team').length,1)
  assert.equal(renamed.revisionDate, 'r1')
  const [removed] = tagPlan([renamed],'remove','team')
  assert.deepEqual(removed.fields,[hidden,linked,field('Workout')])
  assert.equal(alpha.fields[1].value,'Work/Apps')
  assert.equal(beta.fields,undefined)
})
test('bulk add deduplicates; invalid plans never lose fields or bypass revision checks', () => {
  const [added] = tagPlan([alpha,beta],'add','','work/apps')
  assert.equal(added.id,'b')
  assert.deepEqual(tagPlan([added],'add','','Work/Apps'),[])
  for (const path of ['', 'X//Y', 'X/ Y', 'foo"', 'a\nb', 'Work/Child'])
    assert.throws(()=>tagPlan([alpha],'rename','Work',path))
  assert.throws(()=>tagPlan([{...alpha,fields:[...alpha.fields,field('Other/Apps')]}],'rename','Work','Other'))
  assert.throws(()=>tagPlan([{...alpha,fields:Array(512).fill(hidden)}],'add','','new'))
  assert.throws(()=>tagPlan([{...alpha,revisionDate:null}],'remove','work'))
})
