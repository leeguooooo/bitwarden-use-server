import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { protectAndroid, installIosIcon, verifyStoreIcon } from '../scripts/native-package.mjs'

const read = (file) => readFileSync(new URL('../src-tauri/' + file, import.meta.url), 'utf8')
test('Android releases require the secure activity patch, no backup or cleartext', (t) => {
  const project = mkdtempSync(join(tmpdir(), 'kt-native-test-'))
  t.after(() => rmSync(project, { recursive: true, force: true }))
  const dir = join(project, 'app/src/main')
  mkdirSync(join(dir, 'java/dev/test'), { recursive: true })
  const manifest = join(dir, 'AndroidManifest.xml')
  const activity = join(dir, 'java/dev/test/MainActivity.kt')
  writeFileSync(manifest, '<application\n android:usesCleartextTraffic="${usesCleartextTraffic}">')
  writeFileSync(activity, 'class MainActivity : TauriActivity() {}')
  assert.throws(() => protectAndroid(project), /Unexpected Tauri template/)
  writeFileSync(activity, '    super.onCreate(savedInstanceState)')
  protectAndroid(project)
  const xml = readFileSync(manifest, 'utf8')
  assert.match(xml, /android:allowBackup="false"/)
  assert.match(xml, /android:usesCleartextTraffic="false"/)
  assert.match(readFileSync(activity, 'utf8'), /FLAG_SECURE\)\s+super.onCreate/)
  assert.throws(() => protectAndroid(project), /Unexpected Tauri template/)
})
test('Apple lifecycle observer shields inactive scenes and checks lock after iOS background', () => {
  const native = read('src/privacy.m')
  assert.match(native, /UIApplicationWillResignActiveNotification/)
  assert.match(native, /UIApplicationDidEnterBackgroundNotification/)
  assert.match(native, /NSApplicationWillResignActiveNotification/)
  assert.match(native, /keytomo:suspend/)
  assert.match(native, /self.epoch != epoch/)
  assert.match(native, /if \(error \|\| !\[result isEqual:@YES\]\)/)
  assert.match(read('src/lib.rs'), /keytomo_install_privacy\(platform.inner\(\)\)/)
})
test('native HTTPS hint respects selected language and system fallback', () => {
  for (const [pref, system, expected] of [
    ['ja', 'en', 'HTTPS の'],
    ['zh-CN', 'ja', '请输入'],
    [null, 'en-US', 'Enter an'],
  ]) {
    const input = {}
    runInNewContext(read('src/guard.js'), {
      document: { addEventListener: (_, cb) => cb(), getElementById: () => input },
      localStorage: { getItem: (key) => (key === 'keytomo.locale' ? pref : null) },
      navigator: { language: system },
      crypto,
      isSecureContext: true,
      HTMLDialogElement: { prototype: { showModal() {} } },
    })
    assert.ok(input.title.startsWith(expected))
  }
})

test('iOS store icon is opaque in the source PNG and every compiled 1024px rendition', () => {
  const icon = readFileSync('src-tauri/ios-assets/AppIcon.appiconset/AppIcon.png')
  assert.equal(icon.readUInt32BE(16), 1024)
  assert.equal(icon.readUInt32BE(20), 1024)
  assert.equal(icon[25], 2) // truecolor RGB, no alpha channel
  const good = { Name: 'AppIcon', PixelWidth: 1024, Opaque: true }
  verifyStoreIcon([good])
  assert.throws(() => verifyStoreIcon([]))
  assert.throws(() => verifyStoreIcon([good, { ...good, Opaque: false }]))
  assert.throws(() => installIosIcon('src-tauri/ios-assets'), /AppIcon set/)
})
