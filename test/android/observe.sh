#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
serial=$(adb get-serialno)
[[ "$serial" == emulator-* && "$(adb shell getprop ro.kernel.qemu)" == 1 ]]
export ANDROID_SERIAL="$serial"
here="$PWD/test/android"
build="$ANDROID_HOME/build-tools/36.0.0"
jar="$ANDROID_HOME/platforms/android-35/android.jar"
cd "$(mktemp -d)"
mkdir classes dex
cat > AndroidManifest.xml <<'XML'
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="org.example.ktobserve">
  <uses-sdk android:minSdkVersion="31" android:targetSdkVersion="35"/>
  <application android:allowBackup="false"/>
  <instrumentation android:name=".Observe" android:targetPackage="org.example.ktobserve"/>
</manifest>
XML
"$build/aapt2" link -I "$jar" --manifest AndroidManifest.xml -o test.apk
javac --release 11 -cp "$jar" -d classes "$here/Observe.java" "$here/PickerTree.java"
"$build/d8" --min-api 31 --lib "$jar" --output dex classes/org/example/ktobserve/*.class
(cd dex && zip -q ../test.apk classes.dex)
"$build/zipalign" -f 4 test.apk aligned.apk
keytool -genkeypair -keystore ephemeral.p12 -keyalg RSA -alias fixture -storepass disposable -keypass disposable -dname 'CN=Synthetic UI Test' -validity 1
"$build/apksigner" sign --ks ephemeral.p12 --ks-pass pass:disposable aligned.apk
adb install aligned.apk
