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
screen="/data/local/tmp/minecord-preview-smoke-$$.xml"
[[ -f $apk && $expected =~ ^[0-9a-f]{64}$ && $serial =~ ^emulator-[0-9]+$ ]] || exit 2
actual=$(sha256sum < "$apk")
[[ ${actual%% *} == "$expected" ]] || { echo "APK checksum mismatch" >&2; exit 1; }
device() { timeout 45 adb -s "$serial" "$@"; }
prop() { device shell getprop "$1" | tr -d '\r'; }
state=$(device get-state | tr -d '\r')
kernel_qemu=$(prop ro.kernel.qemu)
boot_qemu=$(prop ro.boot.qemu)
boot_completed=$(prop sys.boot_completed)
if [[ "$state" != device || "$boot_completed" != 1 ||
      ( "$kernel_qemu" != 1 && "$boot_qemu" != 1 ) ]]; then
  printf 'Target must be a booted emulator (state=%s complete=%s kernel_qemu=%s boot_qemu=%s).\n' \
    "$state" "$boot_completed" "$kernel_qemu" "$boot_qemu" >&2
  exit 1
fi
existing=$(device shell pm list packages "$package" | tr -d '\r')
[[ -z $existing ]] || { echo "Use a fresh emulator; preview package already exists" >&2; exit 1; }
install_report=$(device install -t "$apk" | tr -d '\r') || { echo 'APK installation failed.' >&2; exit 1; }
if ! grep -qx 'Success' <<< "$install_report"; then
  printf 'Android did not confirm installation:\n%s\n' "$install_report" >&2
  exit 1
fi
if ! launched=$(device shell am start -W -n "$component" 2>&1 | tr -d '\r'); then
  printf 'Android launch command failed:\n%s\n' "$launched" >&2
  exit 1
fi
if grep -qx 'Status: timeout' <<< "$launched"; then
  echo 'Android launch timer expired; checking for the actual preview sign-in screen.'
elif ! grep -qx 'Status: ok' <<< "$launched"; then
  printf 'Android did not confirm launch:\n%s\n' "$launched" >&2
  exit 1
fi
trap 'device shell rm -f "$screen" >/dev/null 2>&1 || true' EXIT
for ((i=0; i<8; i++)); do
  if timeout 10 adb -s "$serial" shell uiautomator dump "$screen" >/dev/null &&
      xml=$(device shell cat "$screen"); then
    if grep -E '<node([[:space:]][^<>]*)?>' -o <<< "$xml" |
        grep -F "package=\"$package\"" |
        grep -F 'Sign in to MineCord' >/dev/null; then
      echo "Verified: expected preview APK installed and MineCord's sign-in screen rendered."
      exit 0
    fi
  fi
  sleep 2
done
echo "MineCord sign-in screen did not render on the emulator" >&2
printf '%s\n' "$launched" >&2
device shell logcat -b crash -d -t 60 >&2 || true
exit 1
