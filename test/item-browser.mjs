import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import assert from 'node:assert/strict'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN })
const { server, env, db } = fixture()
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = 'http://127.0.0.1:' + server.address().port
const v = new Vault(url)
const mail = 'test@example.org',
  pass = crypto.randomUUID()
try {
  await v.setup(mail, pass, env.SETUP)
  await v.unlock(mail, pass)
  const folder = await v.storage().createFolder('Examples')
  const page = await browser.newPage({ locale: 'en-US' })
  page.setDefaultTimeout(10000)
  await page.goto(url)
  await page.fill('#email', mail)
  await page.fill('#pass', pass)
  await page.click('#submit')
  await page.selectOption('#folderFilter', folder.id)
  for (const [id, kind, key] of [
    [2, 'secureNote', null],
    [3, 'card', 'number'],
    [4, 'identity', 'address1'],
    [5, 'sshKey', 'privateKey'],
  ]) {
    await page.click('#add')
    await page.selectOption('#kind', String(id))
    await page.fill('#name', 'Record ' + id)
    await page.fill('#notes', 'test')
    if (id === 2) {
      await page.click('#customFields summary')
      await page.click('#customFields [data-add]')
      await page.fill('[data-name]', 'Test field')
      await page.fill('[data-value]', 'synthetic-hidden')
      assert.equal(await page.getAttribute('[data-value]', 'type'), 'password')
      await page.selectOption('#customFields [data-kind]', '2')
      await page.click('#customFields [data-add]')
      await page.locator('[data-value]').last().check()
      await page.locator('.customRow').last().getByRole('button', { name: 'Move up' }).click()
    }
    if (key) await page.fill('[data-property=' + key + ']', 'synthetic')
    await page.click('#edit .primary')
    await page
      .locator('.row')
      .filter({ hasText: 'Record ' + id })
      .click()
    await page.click('.editBtn')
    await page.fill('#notes', 'updated')
    await page.click('#edit .primary')
    await page.waitForSelector('#editor', { state: 'hidden' })
    const row = (await v.list()).find((x) => x.type === id)
    assert.equal(row.notes, 'updated')
    assert.equal(row.folderId, folder.id)
    if (id === 2) {
      assert.deepEqual(row.fields.map(f => [f.type, f.value]), [[2, 'true'], [1, 'synthetic-hidden']])
      assert.equal(row.fields[1].name, 'Test field')
    }
    if (key) assert.equal(row[kind][key], 'synthetic')
  }
  for (const bucket of ['archive', 'trash']) {
    await page.locator('.row').filter({ hasText: 'Record 2' }).click()
    if (bucket === 'archive') await page.click('.storageAction')
    await page.getByRole('button', { name: 'Move to ' + bucket, exact: true }).click()
    await page.click('#yes')
    await page.locator('.row').filter({ hasText: 'Record 2' }).waitFor({ state: 'detached' })
    await page.click('#settings')
    await page.getByRole('button', { name: bucket === 'trash' ? 'Trash' : 'Archive', exact: true }).click()
    await page.getByRole('button', { name: 'Restore item', exact: true }).click()
    await page.click('#yes')
    await page.locator('.row').filter({ hasText: 'Record 2' }).waitFor()
  }
  await page.click('#add')
  await page.selectOption('#kind', '2')
  await page.fill('#name', 'Example service')
  await page.selectOption('#templateKind', 'api')
  await page.click('#applyTemplate')
  await page.click('#edit .primary')
  await page.waitForSelector('#editor[open]')
  const hidden = page.locator('.customRow input[type=password]').first()
  await hidden.fill('synthetic-field-value')
  await page.click('#edit .primary')
  await page.waitForSelector('#editor', {state:'hidden'})
  const template = (await v.list()).find(item => item.name === 'Example service')
  assert.equal(template.type, 2)
  assert.ok(template.fields.some(f => f.type === 1 && f.value === 'synthetic-field-value'))
  await page.locator('.row').filter({ hasText: 'Example service' }).click()
  await page.click('.storageAction')
  await page.getByRole('button', { name: 'Duplicate item', exact: true }).click()
  await page.click('#yes')
  await page.locator('.row').filter({ hasText: 'Example service (copy)' }).waitFor()
  const clone = (await v.list()).find(item => item.name === 'Example service (copy)')
  assert.notEqual(clone.key, template.key)
  assert.deepEqual(clone.fields, template.fields)
  await page.click('#lock')
  assert.equal(await page.locator('#folderFilter').textContent(), '')
  assert.equal(await page.locator('#extraFields').textContent(), '')
  assert.equal(await page.locator('#customFields [data-rows]').textContent(), '')
  console.log('Personal types and folder filter verified')
} finally {
  await browser.close()
  await v.lock()
  server.close()
  db.close()
}
