import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const read = (path) => readFileSync(new URL('../src-tauri/' + path, import.meta.url), 'utf8')
test('native builds use the packaged vault with no JS command permissions', () => {
  const { build, app, bundle } = JSON.parse(read('tauri.conf.json'))
  assert.equal(build.frontendDist, '../ui')
  assert.equal(build.devUrl, undefined)
  const html = read(build.frontendDist + '/index.html')
  assert.match(html, /id="server"/)
  assert.equal(app.withGlobalTauri, false)
  assert.deepEqual(
    app.security.capabilities.flatMap((c) => c.permissions),
    [],
  )
  assert.match(app.security.csp, /connect-src https:;/)
  assert.doesNotMatch(app.security.csp, /unsafe-eval|unsafe-inline/)
  assert.equal(app.windows.length, 1)
  const [window] = app.windows
  assert.equal(window.create, false)
  assert.equal(window.useHttpsScheme, true)
  assert.equal(window.onNewWindow.action, 'deny')
  assert.equal(window.devtools, false)
  for (const os of ['macOS', 'iOS', 'android']) assert.ok(bundle[os])
})
test('native guard rejects an insecure WebView and requires HTTPS on a supported one', () => {
  for (const isSecureContext of [true, false]) {
    const input = {}
    let blocked = false
    const document = {
      addEventListener(name, listener) {
        assert.equal(name, 'DOMContentLoaded')
        listener()
      },
      getElementById: () => input,
      body: {
        replaceChildren: () => {
          blocked = true
        },
      },
    }
    runInNewContext(read('src/guard.js'), {
      isSecureContext,
      document,
      crypto,
      HTMLDialogElement: { prototype: { showModal() {} } },
    })
    assert.equal(blocked, !isSecureContext)
    if (isSecureContext) assert.equal(input.pattern, 'https://.+')
  }
})
