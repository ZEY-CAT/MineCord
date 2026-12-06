#!/usr/bin/env bash
# Inspect only the exact Developer ID/notarized app that would enter the feed.
set -euo pipefail
if [[ $(uname -s) != Darwin || $# != 3 ]]; then
  echo "Usage on macOS: $0 /path/to/MineCord.app expected.bundle.id EXPECTED_TEAM_ID" >&2
  exit 2
fi
app=$1
bundle_id=$2
team_id=$3
[[ "$app" = /* && "$app" = *.app && -d "$app/Contents" ]]
[[ "$team_id" =~ ^[A-Z0-9]{10}$ ]]
info="$app/Contents/Info.plist"
read_info() { /usr/libexec/PlistBuddy -c "Print :$1" "$info"; }
[[ $(read_info CFBundleIdentifier) = "$bundle_id" ]]
[[ $(read_info LSMinimumSystemVersion) = 12.0 ]]
[[ $(read_info MineCordSignedUpdatesEnabled) = true ]]
[[ $(read_info SURequireSignedFeed) = true ]]
[[ $(read_info SUVerifyUpdateBeforeExtraction) = true ]]
[[ $(read_info SUSignedFeedFailureExpirationInterval) = 0 ]]
[[ $(read_info SUEnableInstallerLauncherService) = true ]]
[[ $(read_info SUFeedURL) = https://* ]]
public_key=$(read_info SUPublicEDKey)
python3 - "$public_key" <<'PY'
import base64
import sys
raw = sys.argv[1]
key = base64.b64decode(raw, validate=True)
if len(key) != 32 or not any(key) or base64.b64encode(key).decode("ascii") != raw:
    raise SystemExit("Missing or invalid public EdDSA key in signed app.")
PY

main="$app/Contents/MacOS/$(read_info CFBundleExecutable)"
sparkle="$app/Contents/Frameworks/Sparkle.framework/Versions/B"
[[ -x "$main" && -f "$sparkle/Sparkle" && -d "$sparkle/XPCServices/Installer.xpc" ]]
lipo -verify_arch x86_64 arm64 "$main"
lipo -verify_arch x86_64 arm64 "$sparkle/Sparkle"
lipo -verify_arch x86_64 arm64 "$sparkle/Autoupdate"
lipo -verify_arch x86_64 arm64 "$sparkle/Updater.app/Contents/MacOS/Updater"
lipo -verify_arch x86_64 arm64 "$sparkle/XPCServices/Installer.xpc/Contents/MacOS/Installer"

codesign --verify --deep --strict "$app"
details=$(codesign -d --verbose=4 "$app" 2>&1)
grep -Fxq "TeamIdentifier=$team_id" <<< "$details"
grep -Eq '^Authority=Developer ID Application:' <<< "$details"
grep -Eq '^CodeDirectory .*flags=.*runtime' <<< "$details"

entitlements=$(mktemp)
trap 'rm -f -- "$entitlements"' EXIT
codesign -d --entitlements :- "$app" > "$entitlements"
[[ $(/usr/libexec/PlistBuddy -c 'Print :com.apple.security.app-sandbox' "$entitlements") = true ]]
[[ $(/usr/libexec/PlistBuddy -c 'Print :com.apple.security.network.client' "$entitlements") = true ]]
[[ $(/usr/libexec/PlistBuddy -c 'Print :com.apple.security.temporary-exception.mach-lookup.global-name:0' "$entitlements") = "$bundle_id-spks" ]]
[[ $(/usr/libexec/PlistBuddy -c 'Print :com.apple.security.temporary-exception.mach-lookup.global-name:1' "$entitlements") = "$bundle_id-spki" ]]
xcrun stapler validate "$app"
spctl --assess --type execute "$app"
echo "Verified universal, hardened, Developer ID signed and notarized direct-update app."
