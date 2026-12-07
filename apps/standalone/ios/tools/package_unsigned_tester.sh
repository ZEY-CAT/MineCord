#!/usr/bin/env bash
# Physical iOS/iPadOS tester input only. Do not sign or publish here.
set -euo pipefail
[[ $(uname -s) == Darwin && $# == 4 ]] || {
  echo "Usage on macOS: $0 DEVICE_APP NEW_OUTPUT_DIR BUILD_NUMBER SOURCE_SHA" >&2
  exit 2
}
app=$1
output=$2
build=$3
source_sha=$4
[[ "$app" == /*.app && "$output" == /* && ! -e "$output" && ! -L "$output" ]]
[[ "$build" =~ ^[1-9][0-9]{0,3}$ && "$source_sha" =~ ^[0-9a-f]{40}$ ]]
plist="$app/Info.plist"
read_info() { /usr/libexec/PlistBuddy -c "Print :$1" "$plist"; }
[[ $(read_info CFBundleIdentifier) == net.minecord.preview.minecordStandalone ]]
[[ $(read_info CFBundleVersion) == "$build" ]]
[[ $(read_info CFBundlePackageType) == APPL ]]
[[ $(read_info CFBundleSupportedPlatforms:0) == iPhoneOS ]]
[[ $(read_info UIDeviceFamily:0) == 1 && $(read_info UIDeviceFamily:1) == 2 ]]
[[ $(read_info FlutterDeepLinkingEnabled) == false ]]
[[ $(read_info CFBundleURLTypes:0:CFBundleURLSchemes:0) == com.onrender.minecord-8vg2 ]]
[[ -n $(read_info NSCameraUsageDescription) && -n $(read_info NSMicrophoneUsageDescription) ]]
executable=$(read_info CFBundleExecutable)
[[ "$executable" =~ ^[A-Za-z0-9_-]+$ && -x "$app/$executable" ]]
[[ ! -e "$app/embedded.mobileprovision" ]]
[[ $(xcrun lipo -archs "$app/$executable") == arm64 ]]
build_headers=$(xcrun vtool -show-build "$app/$executable")
grep -Eq 'platform[[:space:]]+IOS[[:space:]]*$' <<< "$build_headers"
signing=$(codesign -dv --verbose=4 "$app" 2>&1 || true)
if grep -Eq '^TeamIdentifier=[A-Z0-9]{10}$|^Authority=' <<< "$signing"; then
  echo "Unexpected developer/distribution identity in unsigned tester input." >&2
  exit 1
fi

# Detect device/simulator mismatches in required linked frameworks as well.
for framework in App Flutter; do
  binary="$app/Frameworks/$framework.framework/$framework"
  [[ -f "$binary" && $(xcrun lipo -archs "$binary") == arm64 ]]
  headers=$(xcrun vtool -show-build "$binary")
  grep -Eq 'platform[[:space:]]+IOS[[:space:]]*$|cmd[[:space:]]+LC_VERSION_MIN_IPHONEOS' <<< "$headers"
done

mkdir "$output"
workspace=$(mktemp -d)
trap 'rm -rf "$workspace"' EXIT
mkdir "$workspace/Payload"
ditto "$app" "$workspace/Payload/Runner.app"
name=MineCord-standalone-device-UNSIGNED.ipa
ditto -c -k --norsrc --keepParent "$workspace/Payload" "$output/$name"
unzip -tq "$output/$name"
entries=$(unzip -Z -1 "$output/$name")
grep -Fxq 'Payload/Runner.app/Info.plist' <<< "$entries"
grep -Fxq "Payload/Runner.app/$executable" <<< "$entries"
if grep -Fxq 'Payload/Runner.app/embedded.mobileprovision' <<< "$entries"; then exit 1; fi
(
  cd "$output"
  shasum -a 256 "$name" > "$name.sha256"
)
printf 'source_sha=%s\nworkflow_build_number=%s\nplatform=iphoneos-arm64\ndevice_families=1,2\nsigning=none (personal signing required)\nupdate_notices=daily-while-open-or-resumed; manual signing and installation only\n' \
  "$source_sha" "$build" > "$output/MineCord-iOS-tester-build.txt"
