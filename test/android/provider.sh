#!/usr/bin/env bash
set -euo pipefail
# Guard against accidentally changing any real phone or persistent test profile.
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
serial=$(adb get-serialno)
[[ "$serial" == emulator-* && "$(adb shell getprop ro.kernel.qemu)" == 1 ]]
export ANDROID_SERIAL="$serial"
here="$PWD/test/android"
build="$ANDROID_HOME/build-tools/36.0.0"
jar="$ANDROID_HOME/platforms/android-35/android.jar"
cd "$(mktemp -d)"
mkdir -p classes dex res/values generated
echo '<resources><item type="id" name="login_password"/><item type="id" name="login_username"/></resources>' > res/values/ids.xml
"$build/aapt2" compile --dir res -o fixture.zip
"$build/aapt2" link -I "$jar" --manifest "$here/AndroidManifest.xml" --java generated -o test.apk fixture.zip
javac --release 11 -cp "$jar" -d classes "$here/PreviewLogin.java" generated/org/example/keytomotest/R.java
"$build/d8" --min-api 31 --lib "$jar" --output dex classes/org/example/keytomotest/*.class
(cd dex && zip -q ../test.apk classes.dex)
"$build/zipalign" -f 4 test.apk aligned.apk
keytool -genkeypair -keystore ephemeral.p12 -keyalg RSA -alias fixture -storepass disposable -keypass disposable -dname 'CN=Synthetic UI Test' -validity 1
"$build/apksigner" sign --ks ephemeral.p12 --ks-pass pass:disposable aligned.apk
hash=$("$build/apksigner" verify --print-certs aligned.apk | awk '/certificate SHA-256 digest:/{print $NF}')
[[ ${#hash} == 64 ]]
adb install aligned.apk

adb shell pm log-visibility --enable com.leeguooooo.bwupreview || true
adb shell settings put secure autofill_service com.leeguooooo.bwupreview/dev.keytomo.autofill.KeyTomoService
adb shell cmd autofill set log_level verbose
adb shell settings get secure autofill_service
sleep 3
adb shell am start -W -n org.example.keytomotest/.PreviewLogin
if ! python3 "$here/picker.py" "$hash"; then

  adb logcat -d -s AppsFilter | grep -E 'keytomotest|bwupreview' | tail -15 || true
  adb logcat -d -s KeyTomoProbe
  adb shell dumpsys window windows | grep -Ei 'Autofill|CurrentFocus' || true
  adb shell dumpsys autofill | grep -Ei 'keytomo|fillresponse|session #|dataset|shown|fillui|remote service|Augmented service' | tail -50 || true
  adb logcat -d -s KeyTomoProbe KeyTomoTest AutofillManagerService AutofillManagerServiceImpl AutofillManager RemoteFillService Session AutofillUI FillUi AndroidRuntime | tail -100
  exit 1
fi

if [[ "${TARGET:-}" == fill ]]; then
  adb shell cmd autofill set log_level off
  umask 077
  curl -fsSL --retry 2 https://github.com/cloudflare/cloudflared/releases/download/2026.12.2/cloudflared-linux-amd64 -o cloudflared
  echo '758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2  cloudflared' | sha256sum -c -
  chmod 700 cloudflared
  node "$here/fixture.mjs" "$hash" &
  fixture=$!
  tunnel=''
  cleanup() {
    if [[ -n "$tunnel" ]]; then kill "$tunnel" 2>/dev/null || true; fi
    kill "$fixture" 2>/dev/null || true
    for temp in fixture.json tunnel.log; do if [[ -f "$temp" ]]; then unlink "$temp"; fi; done
  }
  trap cleanup EXIT
  for _ in {1..30}; do
    if [[ -s fixture.json ]]; then break; fi
    sleep 1
  done
  local_url=$(jq -er .origin fixture.json)
  ./cloudflared tunnel --no-autoupdate --protocol http2 --url "$local_url" >tunnel.log 2>&1 &
  tunnel=$!
  public=''
  for _ in {1..30}; do
    public=$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' tunnel.log | head -1 || true)
    if [[ -n "$public" ]]; then break; fi
    sleep 1
  done
  test -n "$public"
  ready=0
  for _ in {1..15}; do
    status=$(curl --connect-timeout 4 --max-time 6 -s -o /dev/null -w "%{http_code}" "$public/v1/items" || true)
    echo "Temporary HTTPS fixture status $status"
    if [[ "$status" == 401 ]]; then ready=1;break;fi
    sleep 2
  done
  [[ "$ready" == 1 ]]
  adb shell dumpsys webviewupdate | grep -F 'Current WebView package' || true
  adb shell ping -w 3 -c 1 "${public#https://}" 2>&1 | sed -E 's/[a-z0-9-]+[.]trycloudflare[.]com/fixture/g' | head -2 || true
  adb shell wm density 320
  adb shell am force-stop org.example.keytomotest
  adb shell am start -W -n org.example.keytomotest/.PreviewLogin
  if ! python3 "$here/fill.py" "$hash" "$public"; then
    adb logcat -d -s chromium | grep -oE 'net::ERR_[A-Z_]+|CORS policy|Mixed Content|Content Security Policy' | sort -u || true
    exit 1
  fi
fi
