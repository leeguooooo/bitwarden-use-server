// Only the in-memory loopback fixture and a fresh synthetic browser profile.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN })
const { server, env, db } = fixture()
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const remote = new Vault(origin)
const email = 'editor@example.invalid', pass = crypto.randomUUID()
const legacy = {
  username: 'legacy\r\naccount',
  password: crypto.randomUUID() + '\n' + crypto.randomUUID(),
  totp: 'GEZDGNBVGY3TQOJQ\nGEZDGNBVGY3TQOJQ',
}
const previous = crypto.randomUUID(), replacement = crypto.randomUUID()
const sampleHistory = password => [{ password, lastUsedDate: '2026-01-02T01:02:03Z' }]
const read = async name => (await remote.list()).find(row => row.name === name)
let stage = 'create samples'
try {
  await remote.setup(email, pass, env.SETUP)
  await remote.unlock(email, pass)
  await remote.save({ type: 1, name: 'Imported', login: legacy, notes: 'alpha\r\nbeta' })
  for (const name of ['First', 'Second'])
    await remote.save({
      type: 1, name, login: { username: name, password: crypto.randomUUID(),
        uris: [{ uri: 'https://' + name.toLowerCase() + '.example.invalid', match: 1 }] },
    })
  await remote.save({
    type: 1, name: 'Compare', login: { username: 'initial', password: crypto.randomUUID() },
    passwordHistory: sampleHistory(previous),
    fields: [{ name: 'Code', value: 'before', type: 1 }],
  })
  const page = await browser.newPage({ locale: 'en-US' })
  page.setDefaultTimeout(12000)
  let errors = 0
  page.on('pageerror', () => errors++)
  await page.goto(origin)
  const open = async (name, offline = false) => {
    await page.locator('#rows .row').filter({ hasText: new RegExp('^' + name) }).click()
    await page.click(offline ? '.draftEdit' : '.editBtn')
    await page.locator('#editor[open]').waitFor()
  }
  const save = async () => {
    await page.click('#edit .primary')
    await page.locator('#editor[open]').waitFor({ state: 'detached' })
  }
  const unlock = async (offline = false) => {
    await page.fill('#pass', pass)
    await page.click(offline ? '#offline' : '#submit')
    await page.locator('#rows .row').first().waitFor()
  }
  const lock = async () => {
    await page.click('#lock')
    await page.locator('#auth').waitFor()
  }
  await page.fill('#email', email)
  await unlock()

  stage = 'keep unrepresentable credentials and CRLF text intact'
  await open('Imported')
  for (const field of ['user', 'secret', 'otp']) {
    assert.ok(await page.locator('#' + field).evaluate(input =>
      input.readOnly && !input.value && input.getAttribute('aria-describedby') === 'editorPreserved'))
  }
  assert.ok(await page.isVisible('#editorPreserved'))
  assert.ok(await page.isHidden('#gen'))
  await page.fill('#name', 'Imported legacy')
  await save()
  const imported = await read('Imported legacy')
  assert.ok(imported.notes === 'alpha\r\nbeta')
  for (const key of Object.keys(legacy)) assert.ok(imported.login[key] === legacy[key])

  stage = 'delayed OTP completion must not use another editor'
  await open('First')
  assert.ok(await page.isEditable('#secret'))
  assert.ok(await page.isHidden('#editorPreserved'))
  await page.fill('#otp', 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
  // Delay only the first HMAC operation. The original signer computes the result.
  // Retain the first submit promise so this assertion never relies on a sleep.
  await page.evaluate(() => {
    const form = document.querySelector('#edit')
    const submit = form.onsubmit
    form.onsubmit = function (event) {
      form.onsubmit = submit
      window.pendingSave = submit.call(this, event)
      return window.pendingSave
    }
    const subtle = crypto.subtle
    const sign = subtle.sign.bind(subtle)
    subtle.sign = async (...args) => {
      if (args[0] === 'HMAC') {
        delete subtle.sign
        await new Promise(resolve => { window.releaseOtp = resolve })
      }
      return sign(...args)
    }
  })
  await page.click('#edit .primary')
  await page.waitForFunction(() => typeof window.releaseOtp === 'function')
  await page.keyboard.press('Escape')
  await page.locator('#editor[open]').waitFor({ state: 'detached' })
  await open('Second')
  await page.evaluate(async () => {
    window.releaseOtp()
    await window.pendingSave
    delete window.pendingSave
    delete window.releaseOtp
  })
  assert.ok(await page.isVisible('#editor'))
  assert.ok((await page.inputValue('#name')) === 'Second')
  const first = await read('First')
  assert.ok(!first.login.totp && first.login.uris[0].uri === 'https://first.example.invalid')
  await page.fill('#notes', 'second only')
  await save()
  assert.ok((await read('Second')).notes === 'second only')

  stage = 'offline draft preserves imported values'
  await page.click('#settings')
  await page.click('#cache')
  await page.locator('#message').filter({ hasText: 'Encrypted read-only snapshot saved.' }).waitFor()
  await lock()
  await page.context().setOffline(true)
  await unlock(true)
  await open('Imported legacy', true)
  assert.ok(!await page.isEditable('#secret'))
  await page.fill('#notes', 'local note')
  await save()
  await page.locator('#network').filter({ hasText: '1 local drafts' }).waitFor()
  await open('Compare', true)
  await page.fill('#user', 'local')
  await page.click('#customFields summary')
  await page.fill('#customFields [data-value]', 'draft-code')
  await save()
  await page.locator('#network').filter({ hasText: '2 local drafts' }).waitFor()
  await lock()

  stage = 'compare same-length histories and field types without showing previous passwords'
  const compare = await read('Compare')
  await remote.save({
    ...compare, passwordHistory: sampleHistory(replacement),
    fields: [{ name: 'Code', value: 'draft-code', type: 0 }],
  })
  await page.context().setOffline(false)
  await unlock()
  await page.click('#settings')
  await page.click('#draftReview')
  const review = page.locator('#draftRows')
  const importedRow = review.getByRole('region', { name: 'Imported legacy', exact: true })
  const compareRow = review.getByRole('region', { name: 'Compare', exact: true })
  const button = (row, name) => row.getByRole('button', { name, exact: true })
  const toggle = compareRow.locator('button[aria-controls]')
  assert.ok((await toggle.getAttribute('aria-expanded')) === 'false')
  assert.ok(await toggle.evaluate(node => !!document.getElementById(node.getAttribute('aria-controls'))))
  assert.equal(await compareRow.locator('select').count(), 2)
  await button(importedRow, 'Show online and local values').click()
  await importedRow.locator('.draftValues').waitFor()
  assert.equal(await importedRow.locator('.draftPair').count(), 1)
  assert.ok((await importedRow.innerText()).includes('local note'))
  await toggle.press('Enter')
  await compareRow.locator('.draftHistoryChanged').waitFor()
  assert.ok((await toggle.getAttribute('aria-expanded')) === 'true')
  const content = await review.textContent()
  assert.ok(content.includes('Code · Text') && content.includes('Code · Hidden text'))
  assert.ok(!content.includes(previous) && !content.includes(replacement))
  await toggle.press('Enter')
  assert.equal(await compareRow.locator('pre').count(), 0)
  await toggle.click()
  await compareRow.locator('.draftHistoryChanged').waitFor()
  await button(importedRow, 'Merge into online item').click()
  await page.locator('#confirm[open]').waitFor()
  assert.equal(await review.locator('pre').count(), 0)
  assert.equal(await review.locator('[aria-expanded=true]').count(), 0)
  await page.click('#yes')
  await page.locator('#network').filter({ hasText: '1 local drafts' }).waitFor()
  const merged = await read('Imported legacy')
  assert.ok(merged.notes === 'local note')
  for (const key of Object.keys(legacy)) assert.ok(merged.login[key] === legacy[key])
  await lock()
  assert.equal(await review.locator('section').count(), 0)
  stage = 'create offline and approve once after reconnecting'
  await page.context().setOffline(true)
  await unlock(true)
  await page.click('#draftAdd')
  const newName='Offline creation'
  const newSecret=crypto.randomUUID()
  await page.fill('#name',newName)
  await page.fill('#secret',newSecret)
  await save()
  await page.locator('#network').filter({hasText:'2 local drafts'}).waitFor()
  assert.ok(!(await page.evaluate(()=>JSON.stringify(localStorage))).includes(newSecret))
  assert.equal(await page.locator('.row').filter({hasText:newName}).count(),0)
  await page.click('#settings')
  await page.click('#draftReview')
  const fresh=review.getByRole('region',{name:newName,exact:true})
  await button(fresh,'Continue local draft').click()
  await page.fill('#notes','continued')
  await save()
  await page.locator('#network').filter({hasText:'2 local drafts'}).waitFor()
  await lock()
  await page.context().setOffline(false)
  await unlock()
  assert.equal((await remote.list()).filter(row=>row.name===newName).length,0)
  await page.click('#settings')
  await page.click('#draftReview')
  stage='lose creation reply and check receipt without another upload'
  await page.evaluate(()=>{
    const send=window.fetch.bind(window)
    window.draftUploads=0
    window.fetch=async (...args)=>{
      const response=await send(...args)
      if (String(args[0]).includes('/v1/draft-items/') && args[1]?.method==='PUT') {
        window.draftUploads++
        if (response.ok) throw Error('simulated lost reply')
      }
      return response
    }
  })
  await button(fresh,'Create in original vault').click()
  await page.click('#yes')
  await page.locator('.row').filter({hasText:newName}).waitFor()
  await page.click('#settings')
  await page.click('#draftReview')
  await button(fresh,'Check status only').click()
  await fresh.getByRole('status').filter({hasText:'Saved fields match'}).waitFor()
  assert.ok(!(await fresh.innerText()).includes(newSecret))
  assert.equal(await page.evaluate(()=>window.draftUploads),1)
  await button(fresh,'Check and retry creation').click()
  await page.click('#yes')
  await page.locator('#network').filter({hasText:'1 local drafts'}).waitFor()
  assert.equal(await page.evaluate(()=>window.draftUploads),1)
  const created=(await remote.list()).filter(row=>row.name===newName)
  assert.ok(created.length===1 && created[0].login.password===newSecret && created[0].notes==='continued')
  await lock()
  console.log('Offline create, resume, no automatic upload and original vault read-back passed')
  assert.equal(errors, 0)
  console.log('Editor value preservation, delayed submit isolation and draft comparisons passed')
} catch {
  // Do not echo form values from browser call logs, even for synthetic data.
  console.error('Editor regression failed at', stage)
  process.exitCode = 1
} finally {
  await browser.close()
  await remote.lock()
  server.close()
  db.close()
}
