import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { installAndroidProvider } from '../scripts/android-provider.mjs'
import { candidates, validBinding, codeChoice } from '../src-tauri/android-provider/policy.js'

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
  assert.equal(source('java/dev/keytomo/autofill/FillRequests.java'),
    readFileSync('src-tauri/android-provider/FillRequests.java','utf8'))
  assert.match(kt,/if \(structure\?\.activityComponent == ComponentName\(this, PickerActivity::class\.java\)\) \{\s*callback\.onSuccess\(null\)\s*return\s*\}\s*val id = UUID\.randomUUID\(\)\.toString\(\)\s*val deadline[^\n]*\s*requests\.begin\(id, deadline\)/)
  assert.match(kt,/setOnCancelListener \{ requests\.cancel\(id\) \}/)
  assert.match(kt,/requests\.claim\(intent\.data\?\.lastPathSegment/)
  assert.match(kt,/onStop\(\) \{\s*revoke\(\)/)
  assert.equal(kt.match(/setResult\(RESULT_OK/g)?.length,1)
  assert.match(kt,/!requests\.complete\(ticket.id, SystemClock.elapsedRealtime\(\)\)[\s\S]*setResult\(RESULT_OK/)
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
  for (const file of ['picker.js', 'client.js', 'crypto.js', 'storage.js', 'offline.js', 'drafts.js', 'policy.js', 'personal-access.js', 'totp.js']) {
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
  assert.match(execFileSync(process.execPath,
    ['--experimental-vm-modules','test/android/picker-bridge.mjs',join(base,'assets/keytomo-picker')],
    {stdio:'pipe',encoding:'utf8'}),/one-time code approval verified/)
  writeFileSync(join(base,'assets/keytomo-picker/personal-access.js'),'export const wrongName = true')
  assert.throws(checkPicker,/personalAccess/)

})

test('Android code request binds one approval to one account without returning password or seed',async()=>{
  const item=entry(binding)
  item.login.totp='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
  assert.equal(candidates([entry(binding)],binding,'otp').length,0)
  assert.equal(candidates([item],binding,'sms').length,0)
  assert.deepEqual(candidates([item],binding,'otp'),[item])
  const choice=codeChoice(item,binding)
  assert.deepEqual(choice.request,{binding,user:'demo'})
  const nonce=crypto.randomUUID()
  const [first,duplicate]=await Promise.allSettled([choice.approve(nonce,()=>58000),choice.approve(nonce,()=>58000)])
  assert.equal(first.status,'fulfilled')
  assert.equal(duplicate.status,'rejected')
  assert.deepEqual(first.value,{binding,challenge:nonce,code:'287082',generated:58000,expires:60000})
  delete item.login.password
  assert.equal(candidates([item],binding).length,0)
  assert.equal(candidates([item],binding,'otp').length,1)
})

test('Android code approval rejects stale time, missing approval and changed account or certificate',async()=>{
  const make=()=>({...entry(binding),login:{...entry(binding).login,totp:'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'}})
  for (const times of [[59000,59000],[58000,59001],[58000,57000]]) {
    const selected=codeChoice(make(),binding)
    await assert.rejects(selected.approve(crypto.randomUUID(),()=>times.shift()))
  }
  for(const mutate of [i=>i.login.username='other',i=>i.login.totp='different',
    i=>i.login.uris=[],i=>i.reprompt=1,i=>i.collectionIds=['org'],i=>i.deletedDate='past']){
    const item=make()
    const selected=codeChoice(item,binding)
    mutate(item)
    await assert.rejects(selected.approve(crypto.randomUUID(),()=>58000))
  }
  assert.throws(()=>codeChoice(make(),binding.replace('one','two')))
  const choice=codeChoice(make(),binding)
  await assert.rejects(choice.approve('not a challenge'))
  await assert.rejects(choice.approve(crypto.randomUUID(),()=>58000))
})

test('native code responses are restricted to a separate focused target and checked at delivery',()=>{
  const source=readFileSync('src-tauri/android-provider/Provider.kt','utf8')
  assert.match(source,/hints == setOf\("2faAppOTPCode"\)/)
  assert.match(source,/otp != null \|\| !node.isFocused/)
  assert.match(source,/otp\?\.let[\s\S]*user != null \|\| pass != null[\s\S]*return null/)
  const branch=source.slice(source.indexOf('private fun deliverCode'),source.indexOf('private fun complete('))
  assert.match(branch,/ticket.target.oneTime && valid\(ticket\)/)
  assert.match(branch,/result.get\("challenge"\) == nonce/)
  assert.match(branch,/now \+ 1001L/)
  assert.equal(branch.match(/\.setValue\(/g)?.length,1)
  assert.match(branch,/AutofillValue.forText\(code\)/)
  assert.doesNotMatch(branch,/password|totp|\.user\b/i)
})
