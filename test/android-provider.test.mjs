import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { installAndroidProvider } from '../scripts/android-provider.mjs'
import { candidates, validBinding } from '../src-tauri/android-provider/policy.js'

const binding = 'keytomo-app://org.example.one/sha256/' + 'ab'.repeat(32)
const entry = (uri, match = 1) => ({
  type: 1,
  login: { username: 'demo', password: 'synthetic', uris: [{ uri, match }] },
})
test('Android credentials require an explicit signed native-app URI', () => {
  assert.ok(validBinding(binding))
  const original = entry(binding)
  const invalid = [
    entry(binding.replace('one', 'two')),
    entry(binding.slice(0, -1) + '0'),
    entry('androidapp://org.example.one'),
    entry('https://example.org'),
    entry(binding + '?evil=1'),
    ...[2, 4, 5, 6, '1', false].map((m) => entry(binding, m)),
    { ...original, reprompt: 1 },
    { ...original, organizationId: 'shared' },
    { ...original, viewPassword: false },
    { ...original, deletedDate: '2026-12-29' },
  ]
  assert.deepEqual(candidates([original, ...invalid], binding), [original])
  for (const bad of [
    'https://example.org',
    'keytomo-app://a/b',
    binding + '?a',
    binding.slice(0, -1),
    binding + '\n',
  ]) {
    assert.equal(validBinding(bad), false)
    assert.deepEqual(candidates([entry(bad)], bad), [])
  }
})
test('generated project provider has private one-use picker and protected service', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kt-provider-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const base = join(dir, 'app/src/main')
  mkdirSync(base, { recursive: true })
  const manifest = join(base, 'AndroidManifest.xml')
  writeFileSync(join(dir, 'app/build.gradle.kts'), 'android {}\ndependencies {\n}\n')
  const install = () => installAndroidProvider(dir, 'src-tauri/android-provider', 'ui')
  writeFileSync(manifest, '<manifest><application></application></manifest>')
  assert.throws(install, /protected/)
  writeFileSync(
    manifest,
    '<manifest><application android:allowBackup="false" android:usesCleartextTraffic="false"></application></manifest>',
  )
  install()
  assert.throws(install, /protected/)
  const xml = readFileSync(manifest, 'utf8')
  assert.match(xml, /<queries><intent><action android:name="android.intent.action.MAIN".*android.intent.category.LAUNCHER/)
  assert.doesNotMatch(xml, /QUERY_ALL_PACKAGES/)
  assert.match(xml, /android.permission.HIDE_OVERLAY_WINDOWS/)
  assert.match(xml, /android.permission.BIND_AUTOFILL_SERVICE/)
  assert.match(xml, /PickerActivity"[^>]+android:exported="false"/)
  const source = (path) => readFileSync(join(base, path), 'utf8')
  assert.match(source('res/values-v31/keytomo_autofill.xml'), />true</)
  assert.match(source('res/values/keytomo_autofill.xml'), />false</)
  assert.match(source('res/values-v34/keytomo_passkey.xml'), />true</)
  assert.match(source('res/values/keytomo_passkey.xml'), />false</)
  assert.match(xml, /android.permission.BIND_CREDENTIAL_PROVIDER_SERVICE/)
  assert.match(xml, /android.permission.USE_BIOMETRIC/)
  assert.match(xml, /PasskeyActivity"[^>]+android:exported="false"/)
  const service = source('java/dev/keytomo/passkeys/Passkeys.kt')
  assert.match(service, /override fun onStop\(\)\s*\{\s*cancel\.cancel\(\)\s*finish\(\)\s*super\.onStop\(\)/)
  assert.match(service, /ticket = pending\.getAndSet\(null\) \?: return finish\(\)/)
  assert.match(service, /if \(state != null \|\| ticket\.token != intent\.data\?\.lastPathSegment \|\| !active\(\)\) return finish\(\)/)
  const store = source('java/dev/keytomo/passkeys/PasskeyStore.kt')
  const policy = source('java/dev/keytomo/passkeys/PasskeyPolicy.kt')
  assert.match(service, /requireAssociation\(req.rp, caller\)/)
  assert.match(service, /signature === op/)
  assert.match(service, /auth.authenticationType == BiometricPrompt.AUTHENTICATION_RESULT_TYPE_BIOMETRIC/)
  assert.match(service, /option.clientDataHash == null/)
  assert.match(policy, /!info.isOriginPopulated/)
  assert.match(policy, /delegate_permission\/common.get_login_creds/)
  assert.match(policy, /followRedirects\(false\)/)
  assert.match(store, /setUserAuthenticationParameters\(0, KeyProperties.AUTH_BIOMETRIC_STRONG\)/)
  assert.match(store, /isUserAuthenticationRequirementEnforcedBySecureHardware/)
  assert.doesNotMatch(store, /private\.encoded|PKCS8|setKeyEntry|Log\./)
  assert.match(source('../test/java/dev/keytomo/passkeys/AssociationTest.kt'), /wrongCertificate/)
  const kt = source('java/dev/keytomo/autofill/Provider.kt')
  assert.match(kt, /View.AUTOFILL_HINT_PASSWORD in hints &&/)
  assert.match(kt, /it == View.AUTOFILL_HINT_PASSWORD \|\| it == "passwordAuto"/)
  assert.doesNotMatch(kt, /node\.(?:text|hint|idEntry)\b/)
  for (const key of [
    'FLAG_ONE_SHOT',
    'EXTRA_AUTHENTICATION_RESULT_EPHEMERAL_DATASET',
    'FLAG_SECURE',
    'BIND_AUTOFILL_SERVICE',
    'apkContentsSigners',
    'webDomain',
    'node.htmlInfo',
    'node.isFocused',
    'isSaveEnabled = false',
    'EXTRA_ASSIST_STRUCTURE',
    'node.webScheme',
    'setHideOverlayWindows(true)',
  ]) {
    assert.ok((kt + xml).includes(key), key)
  }
  assert.doesNotMatch(kt, /addJavascriptInterface|Log\.|setSaveInfo|SharedPreferences/)
  for (const file of ['picker.js', 'client.js', 'crypto.js', 'storage.js', 'offline.js', 'drafts.js', 'policy.js', 'personal-access.js']) {
    assert.ok(kt.includes(JSON.stringify(file)), 'Missing provider allowlist entry: ' + file)
    const mod = source('assets/keytomo-picker/' + file)
    for (const [, path] of mod.matchAll(/from '\.\/([^']+)'/g))
      assert.ok(source('assets/keytomo-picker/' + path))
  }
  assert.match(source('assets/keytomo-picker/picker.js'), /event\.isTrusted/)
  const checkPicker=()=>execFileSync(process.execPath,
    ['--experimental-vm-modules','test/client-graph.mjs','picker',join(base,'assets/keytomo-picker')],
    {stdio:'pipe',encoding:'utf8'})
  assert.match(checkPicker(),/linked modules/)
  writeFileSync(join(base,'assets/keytomo-picker/personal-access.js'),'export const wrongName = true')
  assert.throws(checkPicker,/personalAccess/)

})
