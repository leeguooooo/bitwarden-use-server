// Run against the generated public site, never against a vault or a browser profile.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFileSync,existsSync} from 'node:fs'
import {resolve,extname} from 'node:path'
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const dir=resolve('dist/site')
const origin=process.env.SITE_ORIGIN
assert.ok(origin?.startsWith('https://'))
const headers=readFileSync(dir+'/_headers','utf8')
const policy=headers.match(/Content-Security-Policy:\s*([^\n]+)/i)?.[1]
assert.ok(policy)
const sitemap=readFileSync(dir+'/sitemap.xml','utf8')
const links=[...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1])
assert.equal(new Set(links).size,15)
assert.ok(readFileSync(dir+'/robots.txt','utf8').includes(origin+'/sitemap.xml'))
assert.ok(readFileSync(dir+'/llms.txt','utf8').includes('KeyTomo'))
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://127.0.0.1').pathname
 const file=resolve(dir,'.'+path+(path.endsWith('/')?'index.html':''))
 const mime={'.js':'text/javascript','.html':'text/html','.css':'text/css','.png':'image/png','.svg':'image/svg+xml'}[extname(file)]
 if(!mime||!file.startsWith(dir+'/')||!existsSync(file)){res.writeHead(404);res.end();return}
 res.writeHead(200,{'Content-Type':mime,'Content-Security-Policy':policy})
 res.end(readFileSync(file))
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const base='http://127.0.0.1:'+server.address().port
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN})
try {
 const page=await browser.newPage({reducedMotion:'reduce'})
 page.setDefaultTimeout(4000)
 const issues=[]
 page.on('pageerror',e=>issues.push(e.message))
 page.on('request',req=>{if(!req.url().startsWith(base+'/'))issues.push('third-party request')})
 page.on('response',r=>{if(r.status()!==200)issues.push('HTTP '+r.status()+' '+r.url())})
 for (const url of links) {
  assert.equal(new URL(url).origin,origin)
  const path=new URL(url).pathname
  await page.goto(base+path)
  assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'),url)
  assert.equal(await page.locator('link[hreflang]').count(),4)
  assert.equal(await page.locator('h1').count(),1)
  assert.equal(await page.locator('input,form,iframe').count(),0)
  assert.equal(await page.locator('meta[name=robots][content*=noindex]').count(),0)
  const og=new URL(await page.locator('meta[property="og:image"]').getAttribute('content'))
  assert.equal(og.origin,origin)
  assert.ok(existsSync(dir+og.pathname))
  const structured=JSON.parse(await page.locator('script[type="application/ld+json"]').first().textContent())
  assert.ok(structured['@context'].includes('schema.org'))
  for (const width of [1440,390,320]) {
   await page.setViewportSize({width,height:844})
   const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
   if (overflow > 1) {
    const offenders = await page.evaluate(() => [...document.querySelectorAll('h1,h2,p,nav,code,summary,li,button')].filter(el=>el.getBoundingClientRect().right>innerWidth+1).slice(0,6).map(el=>el.tagName+'.'+el.className+' '+el.textContent.slice(0,30)))
    issues.push(path+' overflow '+width+': '+overflow+' '+offenders.join(', '))
   }
   if (/^\/(zh|ja|en)\/$/.test(path)) {
    const layout=await page.evaluate(()=>{
      const rect=s=>document.querySelector(s).getBoundingClientRect()
      return { main: rect('main').width, footer: rect('footer').top, hero: rect('.hero').bottom }
    })
    if (layout.main < width*.95 || layout.footer < layout.hero)
      issues.push(path+' main and footer are not stacked at '+width)
   }
   if (process.env.SITE_SHOTS && /^\/(zh|ja|en)\/$/.test(path) && width!==320) {
    await page.screenshot({path:process.env.SITE_SHOTS+'/'+path.split('/')[1]+width+'.png'})
   }
  }
  if(/^\/(zh|ja|en)\/$/.test(path)){
   await page.click('#lock')
   assert.equal(await page.locator('#lock').getAttribute('aria-pressed'),'true')
   await page.click('#lock')
   await page.click('[data-source="1"]')
   assert.ok(await page.isVisible('[data-panel="1"]'))
   await page.click('#flag')
   assert.doesNotMatch(await page.locator('#import').innerText(),/--preview/)
   await page.click('#flag')
   assert.match(await page.locator('#import').innerText(),/--preview/)
  }
  console.log('OK',path)
 }
 assert.deepEqual(issues,[])
} finally {
 await browser.close()
 server.close()
}
