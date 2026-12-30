import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import assert from 'node:assert/strict'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN })
const { server, env, db } = fixture()
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const host = 'http://127.0.0.1:' + server.address().port
const v = new Vault(host)
const email = 'test@example.org',
  pass = crypto.randomUUID(),
  literal = '密码'
try {
  await v.setup(email, pass, env.SETUP)
  await v.unlock(email, pass)
  await v.save({ type: 1, name: literal, login: { username: '账户', password: 'synthetic' } })
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 390, height: 790 } })
  page.setDefaultTimeout(10000)
  await page.goto(host)
  await page.getByText('Unlock your vault', { exact: true }).waitFor()
  await page.selectOption('#language', 'ja')
  await page.reload()
  await page.getByText('保管庫をロック解除', { exact: true }).waitFor()
  await page.fill('#email', email)
  await page.fill('#pass', pass)
  await page.click('#submit')
  await page.click('.row')
  assert.equal(await page.textContent('#detail h2'), literal)
  await page.click('#settings')
  await page.selectOption('#settingsLanguage', 'en')
  await page.getByRole('button', { name: 'Back', exact: true }).waitFor()
  await page.click('#dismiss')
  await page.getByRole('button', { name: 'Show Password' }).waitFor()
  assert.equal(await page.textContent('#detail h2'), literal)
  await page.click('#settings')
  await page.selectOption('#settingsLanguage', 'zh-CN')
  await page.click('#dismiss')
  await page.getByRole('button', { name: '显示密码', exact: true }).waitFor()
  await page.click('#lock')
  await page.getByText('解锁密码库', { exact: true }).waitFor()
  console.log('Language persistence, live selection and unchanged vault content OK')
} finally {
  await browser.close()
  await v.lock()
  server.close()
  db.close()
}
