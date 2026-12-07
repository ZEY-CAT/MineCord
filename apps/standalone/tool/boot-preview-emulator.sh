#!/usr/bin/env bash
# CI only. Boot a fresh hosted Linux emulator without signing into anything.
set -euo pipefail
: "${RUNNER_TEMP:?This must run on a disposable hosted CI worker}"
: "${ANDROID_HOME:?Android SDK required}"
apk=build/app/outputs/flutter-apk/app-debug.apk
image='system-images;android-34;google_apis;x86_64'
serial=emulator-5554
digest=$(sha256sum < "$apk")
[[ -c /dev/kvm ]] || { echo "Android emulator requires KVM on this runner" >&2; exit 1; }
if [[ ! -r /dev/kvm || ! -w /dev/kvm ]]; then
  sudo setfacl -m "u:$(id -un):rw" /dev/kvm
fi

export ANDROID_AVD_HOME="$RUNNER_TEMP/minecord-android-avd"
mkdir -p "$ANDROID_AVD_HOME"
tools_bin=
for bin in "$ANDROID_HOME/cmdline-tools/latest/bin" "$ANDROID_HOME"/cmdline-tools/*/bin; do
  if [[ -x "$bin/sdkmanager" && -x "$bin/avdmanager" ]]; then
    tools_bin=$bin
    break
  fi
done
[[ -n "$tools_bin" ]] || { echo 'Android SDK command-line tools are missing from ANDROID_HOME' >&2; exit 1; }
"$tools_bin/sdkmanager" --install emulator platform-tools "$image"
printf 'no\n' | "$tools_bin/avdmanager" create avd --name minecord_ci --package "$image"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

log="$RUNNER_TEMP/minecord-emulator.log"
emulator -avd minecord_ci -port 5554 -no-window -no-snapshot -no-audio -no-boot-anim -gpu swiftshader_indirect > "$log" 2>&1 &
pid=$!
cleanup() {
  local code=$?
  trap - EXIT
  kill "$pid" 2>/dev/null || true
  if (( code != 0 )); then tail -n 100 "$log" >&2; fi
  exit "$code"
}
trap cleanup EXIT
timeout 180 adb -s "$serial" wait-for-device
timeout 180 bash -c '
  until [[ $(adb -s "$1" shell getprop sys.boot_completed | tr -d "\r") == 1 ]]; do
    kill -0 "$2" || exit 1
    sleep 2
  done
' _ "$serial" "$pid"
adb -s "$serial" shell input keyevent KEYCODE_WAKEUP
adb -s "$serial" shell wm dismiss-keyguard
bash tool/smoke-android-preview.sh "$apk" "${digest%% *}" "$serial"
