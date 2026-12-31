import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, readdirSync, symlinkSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

test('Safari, Firefox and Chromium packages share code but separate target metadata and permissions', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'keytomo-ext-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  symlinkSync(fileURLToPath(new URL('../ui/',import.meta.url)),join(cwd,'ui'),'dir')
  const script = fileURLToPath(new URL('../scripts/extension.mjs',import.meta.url))
  for (const args of [[], ['--firefox'], ['--safari']]) execFileSync(process.execPath,[script,...args],{cwd})
  const read = (dir,file) => readFileSync(join(cwd,'dist',dir,file),'utf8')
  const firefox = JSON.parse(read('firefox','manifest.json'))
  const chrome = JSON.parse(read('extension','manifest.json'))
  assert.equal(firefox.browser_specific_settings.gecko.strict_min_version,'153.0')
  assert.equal(firefox.minimum_chrome_version,undefined)
  assert.equal(chrome.browser_specific_settings,undefined)
  const safari = JSON.parse(read('safari','manifest.json'))
  assert.equal(safari.browser_specific_settings,undefined)
  assert.equal(safari.minimum_chrome_version,undefined)
  assert.equal(safari.commands,undefined)
  assert.match(read('safari','app.js'),/safari-web-extension:/)
  for (const m of [firefox,chrome,safari]) {
    assert.deepEqual(m.permissions,['activeTab','scripting'])
    assert.equal(m.host_permissions,undefined)
    assert.equal(m.content_scripts,undefined)
    assert.equal(m.background,undefined)
    assert.doesNotMatch(m.content_security_policy.extension_pages,/unsafe-eval|unsafe-inline/)
  }
  for (const file of readdirSync(join(cwd,'dist','extension')).filter(f => f.endsWith('.js'))) {
    assert.equal(read('extension',file),read('firefox',file))
    assert.equal(read('extension',file),read('safari',file))
  }
  const verify=(kind,path)=>execFileSync(process.execPath,
    ['--experimental-vm-modules',fileURLToPath(new URL('./client-graph.mjs',import.meta.url)),kind,path],
    {stdio:'pipe',encoding:'utf8'})
  assert.match(verify('web',join(cwd,'ui')),/linked modules/)
  for(const name of ['extension','firefox','safari']) {
    assert.match(verify('extension',join(cwd,'dist',name)),/linked modules/)
  }
  // A file in the source tree must not conceal an incomplete archive.
  rmSync(join(cwd,'dist','firefox','personal-access.js'))
  assert.throws(()=>verify('extension',join(cwd,'dist','firefox')),/personal-access[.]js/)

})
