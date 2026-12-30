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
  put('java/dev/keytomo/autofill/Provider.kt', readFileSync(join(source, 'Provider.kt')))
  const dest = join(root, 'assets/keytomo-picker')
  mkdirSync(dest, { recursive: true })
  for (const file of ['index.html', 'picker.js', 'policy.js', 'picker.css']) {
    copyFileSync(join(source, file), join(dest, file))
  }
  for (const file of ['client.js', 'storage.js', 'crypto.js', 'offline.js']) {
    copyFileSync(join(ui, file), join(dest, file))
  }
  const permissions = xml.replace(
    '<application',
    '<uses-permission android:name="android.permission.HIDE_OVERLAY_WINDOWS"/>\n    <application',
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
    </application>`,
    ),
  )
}
