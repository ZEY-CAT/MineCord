#!/usr/bin/env bash
# Install and open the exact CI package on a fresh disposable Android emulator.
# No login, no service requests, no user data inspection.
set -euo pipefail
if [[ $# != 3 ]]; then
  echo "Usage: $0 PATH_TO_APK EXPECTED_SHA256 emulator-NNNN" >&2
  exit 2
fi
apk=$1
expected=${2,,}
serial=$3
package=net.minecord.preview.minecord_standalone
component="$package/.MainActivity"
screen=/data/local/tmp/minecord-preview-smoke.xml
[[ -f $apk && $expected =~ ^[0-9a-f]{64}$ && $serial =~ ^emulator-[0-9]+$ ]] || exit 2
actual=$(sha256sum < "$apk")
[[ ${actual%% *} == "$expected" ]] || { echo "APK checksum mismatch" >&2; exit 1; }
device() { timeout 45 adb -s "$serial" "$@"; }
[[ $(device get-state | tr -d '\r') == device &&
   $(device shell getprop ro.kernel.qemu | tr -d '\r') == 1 &&
   $(device shell getprop sys.boot_completed | tr -d '\r') == 1 ]] ||
  { echo "Target must be a booted emulator" >&2; exit 1; }
existing=$(device shell pm list packages "$package" | tr -d '\r')
[[ -z $existing ]] || { echo "Use a fresh emulator; preview package already exists" >&2; exit 1; }
device install -t "$apk" | grep -qx 'Success'
launched=$(device shell am start -W -n "$component" | tr -d '\r')
grep -qx 'Status: ok' <<< "$launched"
trap 'device shell rm -f "$screen" >/dev/null 2>&1 || true' EXIT
for ((i=0; i<5; i++)); do
  if device shell uiautomator dump "$screen" >/dev/null && xml=$(device shell cat "$screen"); then
    if [[ $xml == *"package=\"$package\""* && $xml == *"Sign in to MineCord"* ]]; then
      echo "Verified: expected preview APK installed and MineCord's sign-in screen rendered."
      exit 0
    fi
  fi
  sleep 2
done
echo "MineCord sign-in screen did not render on the emulator" >&2
exit 1
