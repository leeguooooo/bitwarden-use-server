#!/bin/bash
# Turns the unsigned Mac build into the directly distributed app: adds the
# local agent, signs both with Developer ID and, with NOTARIZE=1, notarizes.
# Usage: mac-direct.sh <KeyTomo-macos.tar.gz> <folder with the two profiles> <output.zip>
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
input=$1 profiles=$2 output=$3
identity=${KEYTOMO_SIGN_IDENTITY:-Developer ID Application: LI GUO (6ZPXG4KVVS)}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
tar xzf "$input" -C "$work"
app="$work/KeyTomo.app"
[[ -d "$app" && ! -L "$app" ]]

helper="$app/Contents/Helpers/KeyTomoAgent.app/Contents"
mkdir -p "$helper/MacOS" "$app/Contents/Library/LaunchAgents"
xcrun swiftc -swift-version 5 -O -target arm64-apple-macos13 \
  "$here/macos/agent/Core.swift" "$here/macos/agent/main.swift" -o "$helper/MacOS/agent"
# The test build has no keychain and no prompt. It must never ship.
if LC_ALL=C grep -aq KEYTOMO-AGENT-TESTING-BUILD "$helper/MacOS/agent"; then
  echo 'Refusing to package the test agent' >&2
  exit 1
fi
version=$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")
cp "$here/macos/agent/Info.plist" "$helper/Info.plist"
plutil -replace CFBundleShortVersionString -string "$version" "$helper/Info.plist"
cp "$profiles/agent.provisionprofile" "$helper/embedded.provisionprofile"
cp "$profiles/app.provisionprofile" "$app/Contents/embedded.provisionprofile"
cp "$here/macos/agent/com.leeguooooo.keytomo.agent.plist" "$app/Contents/Library/LaunchAgents/"
xattr -cr "$app"

sign() { codesign --force --options runtime --timestamp --entitlements "$1" --sign "$identity" "$2"; }
sign "$here/macos/agent/agent.entitlements" "$app/Contents/Helpers/KeyTomoAgent.app"
sign "$here/macos/agent/app.entitlements" "$app"
codesign --verify --deep --strict --verbose=2 "$app"

ditto -c -k --keepParent "$app" "$work/KeyTomo.zip"
if [[ ${NOTARIZE:-0} == 1 ]]; then
  xcrun notarytool submit "$work/KeyTomo.zip" --keychain-profile "${KEYTOMO_NOTARY_PROFILE:-chrome-use-notary}" --wait
  xcrun stapler staple "$app"
  spctl --assess --type execute --verbose=2 "$app"
  rm "$work/KeyTomo.zip"
  ditto -c -k --keepParent "$app" "$work/KeyTomo.zip"
fi
mv "$work/KeyTomo.zip" "$output"
(cd "$(dirname "$output")" && shasum -a 256 "$(basename "$output")" > "$(basename "$output").sha256")
cat "$output.sha256"
