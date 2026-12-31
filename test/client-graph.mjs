// Resolve the actual ES module graph without running the application or
// making any browser, network or credential requests. Isolate each build.
import {SourceTextModule, runInNewContext} from 'node:vm'
import {readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'

const [kind,folder]=process.argv.slice(2)
assert.ok(['web','extension','picker'].includes(kind))
const root=resolve(folder)
const read=file=>readFileSync(join(root,file),'utf8')
const html=read('index.html')
const entry=kind==='picker'?'picker.js':'app.js'
assert.ok(html.includes('src="'+entry+'"') || html.includes('src="./'+entry+'"'))
let allowed
if (kind==='web') {
  const events={}
  let installed
  runInNewContext(read('sw.js'),{
    self:{addEventListener:(name,fn)=>{events[name]=fn}},
    caches:{open:async()=>({addAll:requests=>{installed=Array.from(requests,r=>r.path)}})},
    Request:class { constructor(path){this.path=path} },
  },{timeout:1000})
  let ready
  events.install({waitUntil:job=>{ready=job}})
  await ready
  assert.ok(installed.includes('/'))
  assert.equal(new Set(installed).size,installed.length)
  allowed=new Set()
  for (const path of installed) {
    if (path==='/') continue
    assert.match(path,/^\/[a-zA-Z0-9_-]+\.(?:js|css|svg)$/)
    read(path.slice(1))
    allowed.add(path.slice(1))
  }
} else if (kind==='picker') {
  const kotlin=readFileSync(join(root,'../../java/dev/keytomo/autofill/Provider.kt'),'utf8')
  const files=kotlin.match(/private val files = setOf\(([^)]*)\)/)?.[1]
  assert.ok(files)
  allowed=new Set(Array.from(files.matchAll(/"([^"]+)"/g),m=>m[1]))
  for(const file of allowed) read(file)
}
const modules=new Map()
function load(file) {
  assert.match(file,/^[a-zA-Z0-9_-]+\.js$/)
  if (allowed) assert.ok(allowed.has(file),kind+' does not provide '+file)
  if (!modules.has(file)) modules.set(file,new SourceTextModule(read(file),{identifier:file}))
  return modules.get(file)
}
const link=(spec,from)=>{
  assert.match(spec,/^\.\/[a-zA-Z0-9_-]+\.js$/,from.identifier+' unexpected import '+spec)
  return load(spec.slice(2))
}
const starts=[entry]
if (kind!=='picker') starts.push('biometric.js','activity.js','team-client.js')
if (kind==='extension') starts.push('extension.js')
for(const file of starts) {
  const mod=load(file)
  if(mod.status==='unlinked') await mod.link(link)
  assert.equal(mod.status,'linked')
}
assert.ok(modules.has('personal-access.js'))
console.log(kind,modules.size,'linked modules')
