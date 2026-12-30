import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN })
const { server, env, db } = fixture()
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const host = 'http://127.0.0.1:' + server.address().port
const v = new Vault(host)
const email = 'test@example.org',
  pass = 'fixture-' + crypto.randomUUID(),
  backupPass = crypto.randomUUID()
try {
  await v.setup(email, pass, env.SETUP)
  await v.unlock(email, pass)
  for (const name of ['Juniper', 'Linden'])
    await v.save({
      type: 1,
      name,
      login: { username: 'north', password: 'duplicate-sample', totp: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' },
    })
  const page = await browser.newPage({locale:'zh-CN'})
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => console.log(e.message))
  await page.goto(host)
  await page.fill('#email', email)
  await page.fill('#pass', pass)
  await page.click('#submit')
  await page.click('[data-filter=reused]')
  await page.waitForSelector('.row')
  assert.equal(await page.locator('.row').count(), 2)
  await page.getByText('查看动态验证码', { exact: true }).click()
  await page.getByText(/^\d{6} · \d+ 秒$/).waitFor()
  await page.click('#settings')
  await page.click('#export')
  await page.fill('#archivePass', backupPass)
  await page.fill('#archiveAgain', backupPass)
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#archiveSubmit')])
  const archive = readFileSync(await download.path())
  assert.ok(!archive.includes('Juniper') && !archive.includes('duplicate-sample'))
  await v.remove((await v.list())[0])
  await page.click('#settings')
  await page.click('#restore')
  await page.setInputFiles('#archiveFile', {
    name: 'archive.json',
    mimeType: 'application/json',
    buffer: archive,
  })
  await page.fill('#archivePass', backupPass)
  await page.click('#archiveSubmit')
  await page.waitForSelector('#prompt:has-text("恢复 1 条")')
  assert.match(await page.textContent('#explain'), /备份创建时间 \d{4}-\d{2}-\d{2}T.+Z，共 2 条/)
  await page.click('#yes')
  await page.waitForSelector('output:has-text("已恢复并核验")')
  assert.equal((await v.list()).length, 2)
  await page.click('#settings')
  await page.click('#cache')
  await page.waitForSelector('output:has-text("加密快照")')
  const local = await page.evaluate(() => JSON.stringify(localStorage))
  assert.ok(!local.includes('Juniper') && !local.includes('duplicate-sample'))
  await page.click('#lock')
  await page.context().setOffline(true)
  await page.reload()
  await page.fill('#pass', pass)
  await page.click('#offline')
  await page.waitForSelector('.row:has-text("Juniper")')
  assert.ok(await page.isHidden('#add'))
  assert.ok(await page.isHidden('#import'))
  await page.click('#settings')
  await page.click('#cache')
  await page.waitForSelector('#auth')
  assert.ok(await page.isHidden('#offline'))
  console.log('Review, encrypted backup, selective restore, cold offline reload and deletion OK')
} finally {
  await browser.close()
  await v.lock()
  server.close()
  db.close()
}
