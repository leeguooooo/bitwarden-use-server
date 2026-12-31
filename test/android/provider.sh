#!/usr/bin/env bash
set -euo pipefail
fixture_account="${KEYTOMO_ANDROID_FIXTURE:-}"
unset KEYTOMO_ANDROID_FIXTURE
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
echo '<resources><item type="id" name="login_password"/><item type="id" name="login_username"/><item type="id" name="login_code"/></resources>' > res/values/ids.xml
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

# A fresh AVD downloads Google's feature flags about a minute after boot. Each
# change to the autofill flags drops live sessions, so Android then discards
# the picker's result ("session not active"). Keep the flags fixed instead.
adb shell device_config set_sync_disabled_for_tests persistent
[[ "$(adb shell device_config get_sync_disabled_for_tests | tr -d '\r')" == persistent ]]

adb shell pm log-visibility --enable com.leeguooooo.bwupreview || true
provider=com.leeguooooo.bwupreview/dev.keytomo.autofill.KeyTomoService
adb shell settings put secure autofill_service "$provider"
adb shell cmd autofill set log_level verbose
# Settings can reflect the write several seconds before AutofillManager
# replaces the previous service. Check the live component on the fresh AVD.
wait_for_provider() {
  local selected state attempt
  for attempt in {1..30}; do
    selected=$(adb shell settings get secure autofill_service) || return 1
    state=$(adb shell dumpsys autofill) || return 1
    if [[ "$selected" == "$provider" ]] &&
      grep -Fxq "Component: ComponentInfo{$provider}" <<< "$(sed 's/^[[:space:]]*//;s/[[:space:]]*$//' <<< "$state")"; then
      echo "KeyTomo is the active AutofillManager component (check $attempt)"
      return 0
    fi
    sleep 1
  done
  echo 'Timed out waiting for the active KeyTomo autofill service' >&2
  return 1
}
wait_for_provider
adb shell am start -W -n org.example.keytomotest/.PreviewLogin
if ! python3 "$here/picker.py" "$hash"; then

  adb logcat -d -s AppsFilter | grep -E 'keytomotest|bwupreview' | tail -15 || true
  adb logcat -d -s KeyTomoProbe
  adb shell dumpsys window windows | grep -Ei 'Autofill|CurrentFocus' || true
  adb shell dumpsys autofill | grep -Ei 'keytomo|fillresponse|session #|dataset|shown|fillui|remote service|Augmented service' | tail -50 || true
  adb logcat -d -s KeyTomoProbe KeyTomoTest AutofillManagerService AutofillManagerServiceImpl AutofillManager RemoteFillService Session AutofillUI FillUi AndroidRuntime | tail -100
  exit 1
fi

if [[ "${TARGET:-}" == fill || "${TARGET:-}" == provider ]]; then
  # Framework control flow only. It redacts values, and every account is synthetic.
  adb shell cmd autofill set log_level debug
  umask 077
  if [[ "$TARGET" == fill ]]; then
    KEYTOMO_ANDROID_FIXTURE="$fixture_account" node "$here/fixture.mjs" "$hash"
  fi
  adb shell am force-stop org.example.keytomotest
  adb shell wm density | grep -F 'Override density: 320'
  # Each flow starts a fresh test activity. A failure in either still fails
  # the workflow, but cannot suppress diagnostics for the other field type.
  failed=0
  modes=(password)
  if [[ "${TEST_AUTHENTICATOR_CODE:-}" == 1 ]]; then modes=(code password); fi
  for mode in "${modes[@]}"; do
    intent=()
    args=()
    if [[ "$mode" == code ]]; then
      intent=(--ez oneTime true)
      args=(--code)
    fi
    adb shell am force-stop org.example.keytomotest
    wait_for_provider
    echo "Starting isolated $mode fill"
    # The previous picker can still be on top of the test app's task even
    # after force-stopping that app. Clear only this disposable task.
    launch=$(adb shell am start -W -f 0x10008000 -n org.example.keytomotest/.PreviewLogin "${intent[@]}")
    echo "$launch"
    grep -Fxq 'Activity: org.example.keytomotest/.PreviewLogin' <<< "$launch"
    grep -Fxq 'Status: ok' <<< "$launch"
    if ! KEYTOMO_ANDROID_FIXTURE="$fixture_account" python3 -Bu "$here/fill.py" "$hash" "${args[@]}"; then
      failed=1
      # Did the picker close at once, on a timeout, or after delivering a result?
      adb shell "date '+device clock %m-%d %H:%M:%S'" || true
      adb logcat -d -b events -v time | grep -E 'wm_(finish_activity|on_(paused|resumed|stop|destroy|activity_result|top_resumed)[a-z_]*|pause_activity|set_resumed_activity)' | grep -E 'keytomotest|bwupreview|dev.keytomo' | cut -c1-220 | tail -40 || true
      adb logcat -d -v time | grep -E 'Autofill|AutoFill' | grep -E 'setAuthenticationResult|uthentication|autoFill\(|autofill\(|not active|onFillRequest|requestNewFillResponse|removeSelf|destroy' | cut -c1-260 | tail -40 || true
      adb logcat -d -v time | grep -E 'FATAL|AndroidRuntime|Render process|ANR in' | cut -c1-200 | tail -10 || true
      adb shell dumpsys window windows | grep 'mCurrentFocus=' | grep -Eo 'PreviewLogin|PickerActivity|MainActivity|StatusBar|InputMethod|PermissionController' || true
      echo "::error::Android $mode fill failed"
      adb logcat -d -s KeyTomoTest | grep -Eo 'code focus request=(true|false)|code field clicked|code state [a-z= ]+|code field focused|test form created|test form resumed|single fallback request|autofill event [0-9]+|username matches=(true|false) password matches=(true|false)' | tail -20 || true
      adb logcat -d -s AutofillManager Session AutofillManagerServiceImpl | grep -Eo 'Ignoring|[a-zA-Z]+Exception|failed|invalid|cancelled|timeout|no response|not found|not available' | sort | uniq -c || true
      adb shell dumpsys autofill | grep -oE 'TYPE=[A-Z_]+|AUTHENTICATION_STATUS=[0-9]+|num_datasets=[0-9]+' | tail -20 || true
      adb logcat -d -s chromium | grep -oE 'net::ERR_[A-Z_]+|CORS policy|Mixed Content|Content Security Policy' | sort -u || true
    fi
  done
  exit "$failed"
fi
