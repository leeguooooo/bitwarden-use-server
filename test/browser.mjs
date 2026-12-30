import { execFileSync } from 'node:child_process'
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
  pass = 'fixture-only-' + crypto.randomUUID()
try {
  const page = await browser.newPage({locale:'zh-CN'})
  page.setDefaultTimeout(6000)
  page.on('pageerror', (e) => console.error(e.message))
  await page.goto(host)
  await page.waitForSelector('#setupFields')
  await page.click('#auth [data-privacy]')
  assert.match(await page.locator('#privacy').innerText(), /leeguooooo@gmail.com/)
  await page.click('#closePrivacy')
  await page.fill('#email', email)
  await page.fill('#pass', pass)
  await page.fill('#repeat', pass)
  await page.fill('#code', env.SETUP)
  await page.click('#submit')
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.click('#add')
  await page.fill('#name', 'Alpha')
  await page.fill('#user', 'alice')
  await page.fill('#uri', 'https://example.org/' + 'x'.repeat(125))
  await page.click('#gen')
  await page.click('#edit .primary')
  await page.click('.row')
  await page.getByRole('button', { name: '复制账号' }).click()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'alice')
  await page.getByRole('button', { name: '显示密码' }).click()
  assert.equal(await page.locator('.masked').count(), 0)
  await page.getByRole('button', { name: '隐藏密码' }).click()
  assert.equal(await page.locator('.masked').count(), 1)
  await page.getByText('编辑', { exact: true }).click()
  await page.fill('#name', 'Beta')
  await page.click('#edit .primary')
  await page.waitForSelector('.row:has-text("Beta")')
  await page.setInputFiles('#file', {
    name: 'vault.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({ items: [{ type: 1, name: 'More', login: { username: 'Bob', password: 'secret' } }] }),
    ),
  })
  await page.click('#yes')
  await page.waitForSelector('.row:has-text("More")')
  const apple = {
    name: 'passwords.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Title,URL,Username,Password,Notes,OTPAuth\nPrivate title,https://example.org,user,sample-password,,'),
  }
  await page.click('#import')
  await page.waitForSelector('#migration[open]')
  assert.match(await page.locator('#migration').innerText(), /1Password/)
  const picker = page.waitForEvent('filechooser')
  await page.click('#pickImport')
  await (await picker).setFiles(apple)
  await page.waitForSelector('#importReport:visible')
  assert.equal(await page.locator('#importSource').innerText(), 'Apple Passwords CSV')
  assert.doesNotMatch(await page.locator('#confirm').innerText(), /Private title|sample-password/)
  await page.click('#no')
  assert.equal(await page.locator('.row').count(), 2)
  await page.setInputFiles('#file', apple)
  await page.click('#yes')
  await page.waitForSelector('.row:has-text("Private title")')
  await page.setInputFiles('#file', apple)
  await page.waitForSelector('#importReport:visible')
  assert.equal(await page.locator('#importDuplicates').innerText(), '1')
  assert.ok(await page.isHidden('#yes'))
  await page.click('#no')
  const onepux = execFileSync('python3', ['-c', `
import json, io, sys, zipfile
out = io.BytesIO()
item = dict(categoryUuid='001',state='active',overview=dict(title='OneBrowser'),
            details=dict(loginFields=[dict(designation='password',fieldType='P',value='test-archive-value')]))
with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
    z.writestr('export.attributes',json.dumps(dict(version=3)))
    z.writestr('export.data',json.dumps(dict(accounts=[dict(vaults=[dict(items=[item])])])))
sys.stdout.buffer.write(out.getvalue())
`])
  await page.setInputFiles('#file', { name: 'sample.1pux', mimeType: 'application/zip', buffer: onepux })
  await page.waitForSelector('#importReport:visible')
  assert.equal(await page.locator('#importSource').innerText(), '1Password 1PUX')
  await page.click('#yes')
  await page.waitForSelector('.row:has-text("OneBrowser")')
  await page.setViewportSize({ width: 390, height: 750 })
  await page.fill('#query', 'bob')
  await page.click('.row')
  await page.waitForSelector('article:has-text("More")')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.keyboard.press('Control+k')
  assert.ok(await page.isVisible('#query'))
  await page.fill('#query', 'Beta')
  await page.click('.row')
  assert.ok(
    await page.evaluate(
      () => document.querySelector('#detail').scrollWidth <= document.querySelector('#detail').clientWidth,
    ),
  )
  await page.click('.back')
  await page.click('#toolMenu')
  assert.ok(await page.isVisible('#import'))
  await page.keyboard.press('Escape')
  assert.ok(await page.isHidden('#import'))
  for (const width of [320, 390, 768, 920, 1440]) {
    await page.setViewportSize({ width, height: 740 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.ok(await page.isVisible('#lock'))
  }
  await page.click('#lock')
  assert.equal(await page.locator('#rows').innerText(), '')
  await v.unlock(email, pass)
  const imported = await v.list()
  assert.equal(imported.length, 4)
  assert.equal(imported.find(i => i.name === 'OneBrowser').login.password, 'test-archive-value')
  await page.setViewportSize({ width: 1024, height: 770 })
  await page.fill('#pass', pass)
  await page.click('#submit')
  await page.waitForSelector('.row')
  const removeAccount = async () => {
    await page.click('#settings')
    await page.getByRole('button', { name: '账户安全', exact: true }).click()
    await page.getByRole('button', { name: '删除账户', exact: true }).click()
    await page.waitForSelector('#vaultTools [pattern=DELETE]')
  }
  await removeAccount()
  await page.fill('#vaultTools input[type=password]', pass)
  await page.fill('#vaultTools [pattern=DELETE]', 'NO')
  await page.getByRole('button', { name: '永久删除', exact: true }).click()
  assert.equal((await v.list()).length, 4)
  await page.keyboard.press('Escape')
  await page.waitForSelector('#vaultTools', {state:'hidden'})
  await removeAccount()
  await page.fill('#vaultTools input[type=password]', pass)
  await page.fill('#vaultTools [pattern=DELETE]', 'DELETE')
  await page.getByRole('button', { name: '永久删除', exact: true }).click()
  await page.waitForSelector('#setupFields')
  assert.equal(await page.inputValue('#email'), '')
  assert.equal(await page.evaluate(() => localStorage.getItem('email')), null)
  assert.equal((await v.request('/v1/info')).registration, true)
  await assert.rejects(v.list())
  console.log('Browser confirmed cancellation and explicit account deletion')
  console.log('Chromium setup, generate, edit, import, mobile search, lock OK')
} finally {
  await browser.close()
  await v.lock()
  server.close()
  db.close()
}
