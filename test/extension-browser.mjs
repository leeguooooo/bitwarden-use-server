// Ephemeral Chromium, only synthetic HTML intercepted locally.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN })
try {
  const page = await browser.newPage()
  const url = 'https://example.test/login'
  await page.route('**/*', r => {
    const request = new URL(r.request().url())
    if (request.href === url) return r.fulfill({contentType:'text/html',body:'<!doctype html><title>Test</title>'})
    if (request.origin !== 'https://example.test' || !/^\/[a-zA-Z0-9_-]+[.]js$/.test(request.pathname))
      return r.abort()
    return r.fulfill({contentType:'text/javascript',body:readFileSync('dist/extension'+request.pathname)})
  })
  await page.goto(url)
  // Chrome serializes the injected function without its module scope. Do
  // the same with the packaged module inside the disposable browser only.
  const fillSource = await page.evaluate(async () => (await import('/extension.js')).fillForm.toString())
  assert.ok(fillSource.startsWith('function fillForm('))
  const inject = async (html) => {
    await page.setContent(html)
    return page.evaluate(`(${fillSource})('${url}','alice','synthetic')`)
  }
  const inputs = '<input autocomplete=username><input type=password>'
  assert.ok(await inject('<form method=post>' + inputs + '</form>'))
  assert.equal(await page.locator('input').first().inputValue(), 'alice')
  assert.equal(await page.locator('input').last().inputValue(), 'synthetic')
  for (const html of [
    '<form method=get>' + inputs + '</form>',
    '<form method=post action="https://elsewhere.test">' + inputs + '</form>',
    '<form method=post>' + inputs + '<button formaction="https://elsewhere.test">Send</button></form>',
    '<form method=post>' + inputs + '<input type=password></form>',
    '<input type=password autocomplete=new-password>',
    '<input type=password autocomplete="new-password arbitrary">',
    '<input autocomplete=username value="another"><input type=password autocomplete=current-password>',
    '<input autocomplete=username maxlength=2><input type=password>',
    '<input autocomplete=username><input type=password autocomplete=cc-csc>',
    '<div style="opacity:0">' + inputs + '</div>',
    '<form method=post><input oninput="this.form.action=\'https://elsewhere.test\'"><input type=password></form>',
  ]) {
    assert.equal(await inject(html), false, html)
    assert.equal(await page.locator('[type=password]').first().inputValue(), '')
  }
  const step = async (html, mode, probe=false, expires=Date.now()+60000) => {
    await page.setContent(html)
    const args=[url, mode==='username'?'alice':'',mode==='otp'?'012345':'',mode,probe,expires]
    return page.evaluate(`(${fillSource})(...${JSON.stringify(args)})`)
  }
  const userPage='<form method=post><input autocomplete=username></form>'
  assert.equal(await step(userPage,'username',true),'username')
  assert.equal(await page.inputValue('input'),'')
  assert.equal(await step(userPage,'username'),true)
  assert.equal(await page.inputValue('input'),'alice')
  assert.equal(await step('<input autocomplete="section-a username webauthn">','username'),true)
  assert.equal(await step('<input autocomplete="new-password username">','username'),false)
  const otpPage='<form method=post><input autocomplete=one-time-code type=tel maxlength=6></form>'
  assert.equal(await step(otpPage,'otp'),true)
  assert.equal(await page.inputValue('input'),'012345')
  for (const html of [
    '<input autocomplete=one-time-code hidden>',
    '<input autocomplete=one-time-code maxlength=1>',
    '<input autocomplete=one-time-code readonly>',
    '<input autocomplete=one-time-code value=987654>',
    '<input autocomplete=one-time-code><input autocomplete=one-time-code>',
    '<form method=get><input autocomplete=one-time-code></form>',
    '<form method=post action="https://elsewhere.test/"><input autocomplete=one-time-code></form>',
    '<input autocomplete=one-time-code style="position:absolute;top:10px;left:10px"><div style="position:fixed;background:#fff;inset:0"></div>',
    '<input autocomplete=username>',
  ]) assert.equal(await step(html,'otp'),false)
  assert.equal(await step(otpPage,'otp',false,1),false)
  assert.equal(await step('<input type=email autocomplete=email>','username'),false)
  assert.equal(await step('<input autocomplete=username value="other">','username'),false)
  assert.equal(await step('<input type=password autocomplete=current-password>','login',true),'password')
  await page.setContent('<form method=post><input type=password autocomplete=current-password></form>')
  assert.ok(await page.evaluate(`(${fillSource})('${url}','','sample','password')`))
  assert.equal(await page.inputValue('input'),'sample')
  const personal=(mode,probe=false)=>page.evaluate(
    `(${fillSource})('${url}','','${probe?'':'synthetic'}','field:${mode}',${probe})`)
  const form=fields=>'<form method=post>'+fields+'</form>'
  const address='<input autocomplete="section-order shipping address-line1">'
  const number='<input autocomplete="billing cc-number">'
  await page.setContent(form(number+address+'<input autocomplete="cc-csc">'))
  assert.equal(await personal('cc-number',true),'field:cc-number:billing')
  assert.equal(await personal('cc-number'),false)
  assert.equal(await personal('cc-number:billing'),true)
  assert.equal(await personal('cc-number:billing'),false)
  assert.equal(await personal('address-line1',true),'field:address-line1:shipping')
  assert.equal(await personal('address-line1:shipping'),true)
  assert.deepEqual(await page.locator('input').evaluateAll(inputs=>inputs.map(input=>input.value)),['synthetic','synthetic',''])
  for (const html of [number,form(number+number),form('<input autocomplete=cc-number hidden>'),
    form('<input autocomplete=cc-number readonly>'),form('<input autocomplete=cc-number value="prior">'),
    form('<input autocomplete=cc-number type=password>'),form(number+'<button formmethod=get>go</button>'),
    form(number)+'<div style="position:fixed;inset:0;background:white"></div>',
    '<form method=get>'+number+'</form>','<form method=post action="https://other.test">'+number+'</form>']) {
    await page.setContent(html)
    assert.equal(await personal('cc-number',true),false)
    assert.equal(await personal('cc-number:billing'),false)
  }
  const chooseOption=(purpose,value,probe=false)=>page.evaluate(
    `(${fillSource})('${url}','','${probe?'':value}','field:${purpose}',${probe})`)
  const dropdown=(purpose,options,attrs='')=>'<select autocomplete="'+purpose+'" '+attrs+'><option value="">Choose</option>'+options+'</select>'
  const monthOption='<option value="02">2</option>'
  for (const [purpose,scope,options,secret,expected] of [
    ['cc-exp-month','billing',monthOption,'2','02'],
    ['cc-exp-year','','<option>2031</option>','2031','2031'],
    ['country-name','shipping','<option value="JP">Japan</option>','Japan','JP'],
    ['country','shipping','<option value="JP">日本</option>','jp','JP'],
    ['address-level1','','<option value="13">東京都</option>','東京都','13'],
    ['address-level2','','<option value="C">City</option>','City','C'],
  ]) {
    await page.setContent(form(dropdown(scope+' '+purpose,options)))
    const token=purpose==='country'?'country-name':purpose
    const bound=token+(scope?':'+scope:'')+(purpose==='country'?':country-select':':select')
    assert.equal(await chooseOption(token,'',true),'field:'+bound)
    assert.equal(await chooseOption(token,secret),false)
    await page.evaluate(()=>{
      window.sent=[]
      for(const type of ['input','change','submit']) document.querySelector('form').addEventListener(type,e=>{
        e.preventDefault()
        window.sent.push(type)
      })
    })
    assert.equal(await chooseOption(bound,secret),true)
    assert.equal(await page.inputValue('select'),expected)
    assert.equal(await chooseOption(bound,secret),false)
    assert.deepEqual(await page.evaluate(()=>window.sent),['input','change'])
  }
  const selectMonth=(options,attrs)=>dropdown('billing cc-exp-month',options,attrs)
  for (const markup of [
    selectMonth(monthOption,'multiple'),selectMonth(monthOption,'size=3'),
    selectMonth(monthOption,'disabled'),selectMonth(monthOption,'hidden'),
    selectMonth(monthOption+'<option value="2">02</option>'),
    selectMonth(monthOption+'<option value="02">3</option>'),
    selectMonth('<option value="01">02</option>'),selectMonth('<option value="02">Feb</option>'),
    selectMonth('<option disabled value="2">2</option>'),selectMonth('<option hidden>2</option>'),
    selectMonth('<optgroup disabled label="months">'+monthOption+'</optgroup>'),
    selectMonth(monthOption)+'<input autocomplete="cc-exp-month">',
    selectMonth(monthOption)+'<button formaction="https://elsewhere.test">Submit</button>',
    dropdown('shipping cc-exp-month',monthOption),'<input autocomplete="billing cc-exp-month">',
  ]) {
    await page.setContent(form(markup))
    assert.equal(await chooseOption('cc-exp-month:billing:select','02'),false)
    assert.equal(await page.locator('select,input').first().inputValue(),'')
  }
  await page.setContent(form(dropdown('cc-number',monthOption)))
  assert.equal(await chooseOption('cc-number','',true),false)
  console.log('Single-select scope, unique options, events and rejection cases passed')
  console.log('Chromium synthetic form checks passed')
  // Exercise the popup with Chrome APIs stubbed, independently of a user profile.
  const popup = await browser.newPage({ locale:'zh-CN',viewport: { width: 400, height: 590 } })
  popup.setDefaultTimeout(2500)
  popup.on('pageerror', (e) => console.error(e.message))
  const manifest = JSON.parse(readFileSync('dist/extension/manifest.json', 'utf8'))
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting'])
  assert.equal(manifest.host_permissions, undefined)
  await popup.route('**/*', (r) => {
    const file = new URL(r.request().url()).pathname.slice(1)
    if (!/^[a-z0-9-]+\.(js|html|css|svg)$/.test(file)) return r.abort()
    let body = readFileSync('dist/extension/' + file, 'utf8')
    if (file === 'app.js') {
      // Replace only the fixture's URL scheme. Exercise the product check.
      const original = body
      body = body.replace(/^const extension = .+$/m, line =>
        line.replaceAll('location.protocol', "'chrome-extension:'"))
      assert.notEqual(body === original, true, 'popup fixture must substitute its extension scheme')
    }
    if (file === 'client.js')
      body = `export class Vault {
      origin='https://vault.test'
      async unlock(){}
      async list(){
        return ['alice','bob'].map(name=>({id:name,type:1,name:'Account',login:{
          username:name,password:'fake-'+name,totp:'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',uris:[{uri:'https://example.test/'}]}})).concat([{id:'card',type:3,name:'Synthetic card',card:{number:'fake-number',code:'excluded-csc'}},{id:'identity',type:4,name:'Synthetic address',identity:{address1:'sample-address',passportNumber:'excluded-passport'}}])
      }
      lock(){}
    }`
    const contentType = { js: 'text/javascript', html: 'text/html', css: 'text/css', svg: 'image/svg+xml' }[
      file.split('.')[1]
    ]
    return r.fulfill({
      body,
      contentType,
      headers: { 'content-security-policy': manifest.content_security_policy.extension_pages },
    })
  })
  await popup.addInitScript((url) => {
    const tab = { id: 8, url }
    window.close = () => {}
    window.calls = []
    window.chrome ??= {}
    window.chrome.tabs = { query: async () => [tab] }
    window.chrome.scripting = {
      executeScript: async (req) => {
        window.calls.push(req.args || [])
        return [{ frameId: 0, documentId: 'd1', result: req.args[4] ? req.args[3] : true }]
      },
    }
  }, url)
  await popup.goto('https://popup.test/index.html')
  await popup.fill('#server', 'https://vault.test')
  await popup.fill('#email', 'test@example.test')
  await popup.fill('#pass', 'synthetic')
  await popup.click('#submit')
  await popup.waitForSelector('.row,#message:not([hidden])')
  assert.equal(await popup.locator('#message').textContent(), '')
  await popup.click('#add')
  await popup.evaluate(()=>document.getElementById('useCurrentSite').click())
  assert.equal(await popup.inputValue('#uri'),'')
  await popup.click('#useCurrentSite')
  assert.equal(await popup.inputValue('#uri'),'https://example.test')
  assert.equal(await popup.inputValue('#name'),'example.test')
  assert.equal(await popup.inputValue('#secret'),'')
  await popup.click('#cancel')
  await popup.locator('.row').filter({ hasText: 'bob' }).click()
  await popup.evaluate(() => document.querySelector('#detail button.primary').click())
  assert.deepEqual(await popup.evaluate(() => window.calls), [])
  await popup.click('#detail button.primary')
  await popup.waitForFunction(() => window.calls.length === 2)
  assert.deepEqual(await popup.evaluate(() => window.calls), [[url,'','','login',true], [url, 'bob', 'fake-bob','login',false]])
  await popup.getByRole('button',{name:'仅填账号'}).click()
  await popup.waitForFunction(() => window.calls.length === 4)
  await popup.evaluate(() => { Date.now=()=>58000 })
  await popup.getByRole('button',{name:'仅填验证码'}).click()
  await popup.waitForFunction(() => window.calls.length === 6)
  const steps=await popup.evaluate(()=>window.calls.slice(2))
  assert.deepEqual(steps.slice(0,3),[[url,'','','username',true],[url,'bob','','username',false],[url,'','','otp',true]])
  assert.deepEqual(steps[3],[url,'','287082','otp',false,60000])
  await popup.click('#detail .back')
  await popup.locator('.row').filter({hasText:'Synthetic card'}).click()
  await popup.click('.personalFill summary')
  const choose=popup.locator('.personalFill button').filter({hasText:'卡号'})
  await choose.evaluate(node=>node.click())
  assert.equal(await popup.evaluate(()=>window.calls.length),6)
  await choose.click()
  await popup.waitForSelector('#confirm[open]')
  assert.ok((await popup.textContent('#explain')).includes('https://example.test'))
  assert.equal(await popup.evaluate(()=>window.calls.length),7)
  await popup.click('#no')
  await choose.click()
  await popup.waitForSelector('#confirm[open]')
  await popup.click('#yes')
  await popup.waitForFunction(()=>window.calls.length===9)
  assert.deepEqual(await popup.evaluate(()=>window.calls.slice(6)),[
    [url,'','','field:cc-number',true],[url,'','','field:cc-number',true],
    [url,'','fake-number','field:cc-number',false]])
  await popup.click('#detail .back')
  await popup.locator('.row').filter({hasText:'Synthetic address'}).click()
  await popup.click('.personalFill summary')
  assert.equal(await popup.locator('.personalFill button').count(),1)
  await popup.click('.personalFill button')
  await popup.waitForSelector('#confirm[open]')
  await popup.click('#yes')
  await popup.waitForFunction(()=>window.calls.length===11)
  assert.deepEqual(await popup.evaluate(()=>window.calls.slice(9)),[
    [url,'','','field:address-line1',true],[url,'','sample-address','field:address-line1',false]])
  await popup.click('#settings')
  await popup.click('#pinProfile')
  await popup.waitForFunction(() => document.querySelector('#profileSelect').options.length === 2)
  await popup.click('#dismiss')
  await popup.click('#lock')
  await popup.fill('#server','https://other.test')
  await popup.fill('#email','another@example.org')
  await popup.fill('#pass','must-not-cross-profiles')
  await popup.selectOption('#profileSelect','0')
  assert.equal(await popup.inputValue('#pass'),'')
  assert.equal(await popup.inputValue('#server'),'https://vault.test')
  assert.equal(await popup.inputValue('#email'),'test@example.test')
  assert.equal(await popup.textContent('#detail'),'')
  assert.equal(await popup.textContent('#rows'),'')
  console.log('Mock popup selected account, explicit click and profile switch passed')
} finally {
  await browser.close()
}
