import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Only touch the generated, isolated Android package. Refuse unknown templates. */
export function installAndroidProvider(project, source, ui) {
  const root = join(project, 'app/src/main')
  const manifest = join(root, 'AndroidManifest.xml')
  const xml = readFileSync(manifest, 'utf8')
  if (
    !xml.includes('android:allowBackup="false"') ||
    !xml.includes('android:usesCleartextTraffic="false"') ||
    xml.includes('dev.keytomo.autofill') ||
    xml.split('</application>').length !== 2
  ) {
    throw Error('Expected one protected Android application before installing autofill')
  }
  const put = (path, body) => {
    const file = join(root, path)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, body, { flag: 'wx' })
  }
  for (const [folder, enabled] of [
    ['values', false],
    ['values-v31', true],
  ]) {
    put(
      'res/' + folder + '/keytomo_autofill.xml',
      '<resources><bool name="keytomo_autofill_available">' + enabled + '</bool></resources>\n',
    )
  }
  put(
    'res/xml/keytomo_autofill.xml',
    '<autofill-service xmlns:android="http://schemas.android.com/apk/res/android" />\n',
  )
  for (const file of ['Provider.kt','FillRequests.java']) {
    put('java/dev/keytomo/autofill/'+file, readFileSync(join(source,file)))
  }
  const dest = join(root, 'assets/keytomo-picker')
  mkdirSync(dest, { recursive: true })
  for (const file of ['index.html', 'picker.js', 'picker.css']) {
    copyFileSync(join(source, file), join(dest, file))
  }
  copyFileSync(join(ui, 'android-policy.js'), join(dest, 'policy.js'))
  for (const file of ['personal-access.js', 'totp.js', 'client.js', 'storage.js', 'crypto.js', 'offline.js', 'drafts.js']) {
    copyFileSync(join(ui, file), join(dest, file))
  }
  const gradle = join(project, 'app/build.gradle.kts')
  const template = readFileSync(gradle, 'utf8')
  const marker = '\ndependencies {'
  if (template.split(marker).length !== 2) throw Error('Unexpected Android dependencies block')
  writeFileSync(
    gradle,
    template.replace(
      marker,
      marker +
        `
    implementation("androidx.credentials:credentials:1.5.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.upokecenter:cbor:4.5.6")
    testImplementation("org.json:json:20250517")`,
    ),
  )
  for (const [folder, enabled] of [
    ['values', false],
    ['values-v34', true],
  ]) {
    put(
      'res/' + folder + '/keytomo_passkey.xml',
      '<resources><bool name="keytomo_passkey_available">' + enabled + '</bool></resources>\n',
    )
  }
  put(
    'res/xml/keytomo_passkey.xml',
    `<credential-provider xmlns:android="http://schemas.android.com/apk/res/android">
    <capabilities>
        <capability name="androidx.credentials.TYPE_PUBLIC_KEY_CREDENTIAL" />
    </capabilities>
</credential-provider>
`,
  )
  for (const file of ['Passkeys.kt', 'PasskeyStore.kt', 'PasskeyPolicy.kt']) {
    put('java/dev/keytomo/passkeys/' + file, readFileSync(join(source, file)))
  }
  put(
    '../test/java/dev/keytomo/passkeys/AssociationTest.kt',
    readFileSync(join(source, 'AssociationTest.kt')),
  )
  const permissions = xml.replace(
    '<application',
    '<queries><intent><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent></queries>\n    <uses-permission android:name="android.permission.HIDE_OVERLAY_WINDOWS"/>\n    <uses-permission android:name="android.permission.USE_BIOMETRIC"/>\n    <application',
  )
  writeFileSync(
    manifest,
    permissions.replace(
      '</application>',
      `
        <service
            android:name="dev.keytomo.autofill.KeyTomoService"
            android:label="KeyTomo"
            android:enabled="@bool/keytomo_autofill_available"
            android:permission="android.permission.BIND_AUTOFILL_SERVICE"
            android:exported="true">
            <intent-filter><action android:name="android.service.autofill.AutofillService"/></intent-filter>
            <meta-data android:name="android.autofill" android:resource="@xml/keytomo_autofill"/>
        </service>
        <activity
            android:name="dev.keytomo.autofill.PickerActivity"
            android:enabled="@bool/keytomo_autofill_available"
            android:exported="false"
            android:excludeFromRecents="true"
            android:noHistory="true"
            android:stateNotNeeded="true"
            android:allowTaskReparenting="false"
            android:taskAffinity=""
            android:theme="@android:style/Theme.Material.Light.NoActionBar"/>
        <service
            android:name="dev.keytomo.passkeys.PasskeyService"
            android:enabled="@bool/keytomo_passkey_available"
            android:exported="true"
            android:label="KeyTomo"
            android:icon="@mipmap/ic_launcher"
            android:permission="android.permission.BIND_CREDENTIAL_PROVIDER_SERVICE">
            <intent-filter><action android:name="android.service.credentials.CredentialProviderService"/></intent-filter>
            <meta-data android:name="android.credentials.provider" android:resource="@xml/keytomo_passkey"/>
        </service>
        <activity
            android:name="dev.keytomo.passkeys.PasskeyActivity"
            android:enabled="@bool/keytomo_passkey_available"
            android:exported="false"
            android:excludeFromRecents="true"
            android:stateNotNeeded="true"
            android:allowTaskReparenting="false"
            android:taskAffinity=""
            android:theme="@android:style/Theme.Material.Light.NoActionBar"/>
    </application>`,
    ),
  )
}
