import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN })
const { server, env, db } = fixture()
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const host = 'http://127.0.0.1:' + server.address().port
const v = new Vault(host)
const email = 'alex@example.org'
const pass = 'test-' + crypto.randomUUID()
const output = process.env.APP_SHOTS
const issues = []
if (output) mkdirSync(output, { recursive: true })
try {
  await v.setup(email, pass, env.SETUP)
  await v.unlock(email, pass)
  for (const [name, user, domain] of [
    ['Atlas Studio', 'alex', 'app'], ['Cloud Notes', 'alex', 'studio'],
    ['Cloud Notes', 'editor', 'studio'], ['Forest Mail', 'design', 'orbit'],
    ['North Coffee', 'alex', 'fox'], ['Paper Library', 'alex', 'paper'],
    ['工作室 · 管理后台', 'admin', 'craft'], ['デザイン素材', 'editor', 'design'],
  ]) {
    await v.save({ type: 1, name, favorite: name === 'Atlas Studio',
      notes: name === 'Atlas Studio' ? 'Design team' : null,
      login: { username: user + '@example.org', password: crypto.randomUUID(),
        uris: [{ uri: 'https://' + domain + '.example.org', match: 1 }] } })
  }
  for (const locale of ['zh-CN', 'en-US', 'ja-JP']) {
    const page = await browser.newPage({ locale, reducedMotion: 'reduce' })
    page.setDefaultTimeout(6500)
    page.on('pageerror', e => issues.push(e.name))
    page.on('requestfailed', req => {
      if (!req.failure()?.errorText.includes('ABORTED')) issues.push(new URL(req.url()).pathname)
    })
    page.on('response', res => {
      if (res.status() >= 400 && res.status() !== 401) issues.push(new URL(res.url()).pathname+' '+res.status())
    })
    const frame = async (name, width, height) => {
      await page.setViewportSize({width, height})
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const bad = await page.evaluate(() => {
        const result = []
        if (document.documentElement.scrollWidth > innerWidth+1) result.push('page')
        for (const el of document.querySelectorAll('dialog[open],#auth,#query,#submit,#email,#pass,#lock')) {
          const box = el.getBoundingClientRect()
          if (box.width && (box.left < -1 || box.right > innerWidth+1)) result.push(el.id)
        }
        return result
      })
      if (bad.length) issues.push([locale,name,width,bad])
      if (output) await page.screenshot({path:join(output,locale+'-'+name+'.png'), animations:'disabled'})
    }
    await page.goto(host)
    await page.waitForSelector('#submit')
    await frame('auth',1240,794)
    await frame('phone',390,844)
    assert.ok(await page.locator('#language').evaluate(el => el.getBoundingClientRect().width >= 110))
    await page.focus('#pass')
    assert.equal(await page.locator('.scene .awake').first().isVisible(),false)
    await page.locator('#pass').blur()
    await frame('compact',320,660)
    await page.fill('#email',email)
    await page.fill('#pass',pass)
    await page.click('#submit')
    await page.waitForSelector('.row')
    await frame('mobile',390,844)
    await page.click('.row')
    await page.waitForSelector('article h2')
    assert.ok(await page.locator('.masked').count())
    await frame('detail',390,844)
    await frame('vault',1240,794)
    await page.click('#add')
    await page.waitForSelector('#editor[open]')
    await frame('editor',390,844)
    await page.click('#cancel')
    await frame('narrow',360,640)
    await page.click('#lock')
    assert.equal(await page.locator('#rows').innerText(),'')
    await page.close()
    console.log('Checked',locale)
  }
  assert.deepEqual(issues,[])
} finally {
  await browser.close()
  await v.lock()
  server.close()
  db.close()
}
