#!/usr/bin/env bash
# Disposable, credential-free harness for the generated provider. Never distributed.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
work="$RUNNER_TEMP/provider-probe"
mkdir -p "$work/app/src/main"
export JAVA_HOME="$JAVA_HOME_17_X64"
export PATH="$JAVA_HOME/bin:$PATH"
(
  cd "$work"
  touch settings.gradle.kts
  gradle --no-daemon wrapper --gradle-version 8.14.3
)
cat > "$work/settings.gradle.kts" <<'GRADLE'
pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }
dependencyResolutionManagement { repositories { google(); mavenCentral() } }
include(":app")
GRADLE
cat > "$work/app/build.gradle.kts" <<'GRADLE'
plugins {
  id("com.android.application") version "8.10.1"
  id("org.jetbrains.kotlin.android") version "2.1.21"
}
android {
  namespace = "com.leeguooooo.bwupreview"
  compileSdk = 35
  defaultConfig {
    applicationId = "com.leeguooooo.bwupreview"
    minSdk = 28
    targetSdk = 35
  }
  // Match what is distributed: R8 on, same rule set, no debugger.
  buildTypes {
    getByName("release") {
      isMinifyEnabled = true
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
      signingConfig = signingConfigs.getByName("debug")
    }
  }
  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
}
dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    testImplementation("junit:junit:4.13.2")
}
GRADLE
echo 'android.useAndroidX=true' > "$work/gradle.properties"
cat > "$work/app/src/main/AndroidManifest.xml" <<'XML'
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:label="KeyTomo" android:allowBackup="false" android:usesCleartextTraffic="false"></application>
</manifest>
XML
node --input-type=module - "$work" <<'JS'
import {installAndroidProvider} from './scripts/android-provider.mjs'
import {readFileSync, writeFileSync} from 'node:fs'
const root=process.argv[2]
installAndroidProvider(root,'src-tauri/android-provider','ui')
const manifest=root+'/app/src/main/AndroidManifest.xml'
writeFileSync(manifest,readFileSync(manifest,'utf8').replaceAll('@mipmap/ic_launcher','@android:drawable/ic_lock_lock'))
const src=root+'/app/src/main/java/dev/keytomo/autofill/Provider.kt'
const kt=readFileSync(src,'utf8').split('\n').map((line,i)=>{
 if (line.includes('val hints = node.autofillHints')) return '            android.util.Log.i("KeyTomoProbe","roles="+node.autofillHints?.contentToString()+" resource="+node.idEntry+" class="+node.className+" type="+node.inputType)\n'+line
 if(i>130)return line
 return line.replace(/return (false|null)$/,(_,result)=>'return run { android.util.Log.i("KeyTomoProbe","declined at '+(i+1)+'"); '+result+' }')
}).join('\n').replace('}.getOrNull()\n        if (!signal', '}.onFailure { android.util.Log.i("KeyTomoProbe",it.javaClass.name) }.getOrNull()\n        if (!signal')
// Record only control flow and source line numbers in the throwaway debug build.
writeFileSync(src,kt
 .replace('callback.onSuccess(null)', 'android.util.Log.i("ProbeFlow","ignored picker"); callback.onSuccess(null)')
 .replace('requests.begin(id, deadline)', 'android.util.Log.i("ProbeFlow","request"); requests.begin(id, deadline)')
 .replace('signal.setOnCancelListener {', 'signal.setOnCancelListener { android.util.Log.i("ProbeFlow","cancel");')
 .replace('val result = JSONObject(message.data', 'android.util.Log.i("ProbeFlow","bridge"); val result = JSONObject(message.data')
 .replaceAll('}.onFailure { finish() }', '}.onFailure { e -> android.util.Log.i("ProbeFlow","failed "+e.javaClass.name+" "+e.message); finish() }')
 .replace('reply(nonce) else finish()', 'reply(nonce) else { android.util.Log.i("ProbeFlow","code request no longer valid"); finish() }')
 .replace('challenge = nonce', 'android.util.Log.i("ProbeFlow","approved"); challenge = nonce')
 .replace('setResult(RESULT_OK', 'android.util.Log.i("ProbeFlow","delivered"); setResult(RESULT_OK')
 .replace('dialog = AlertDialog.Builder', 'android.util.Log.i("ProbeFlow","confirm"); dialog = AlertDialog.Builder')
 .replace('override fun onStop() {', 'override fun onStop() { android.util.Log.i("ProbeFlow","stop");'))
writeFileSync(root+'/app/src/main/assets/keytomo-picker/client.js',readFileSync('test/android/probe-client.js'))
JS
(cd "$work" && ./gradlew --no-daemon --max-workers 2 :app:testDebugUnitTest :app:assembleRelease)
adb install "$work/app/build/outputs/apk/release/app-release.apk"
bash test/android/observe.sh
trap 'adb logcat -d -s ProbeFlow:I | tail -30' EXIT
TEST_AUTHENTICATOR_CODE=1 bash test/android/provider.sh
