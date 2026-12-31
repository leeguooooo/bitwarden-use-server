#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
classes=$(mktemp -d)
trap 'python3 -B -c "import shutil,sys;shutil.rmtree(sys.argv[1])" "$classes"' EXIT
javac -J-Xmx96m -J-XX:ActiveProcessorCount=1 -proc:none --release 11 -d "$classes" \
  src-tauri/android-provider/FillRequests.java test/android/FillRequestsTest.java
java -Xmx48m -XX:ActiveProcessorCount=1 -cp "$classes" dev.keytomo.autofill.FillRequestsTest
