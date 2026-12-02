#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
if [[ "$(uname -s)" != Darwin ]]; then
  echo 'A Mac with Xcode is required to archive MineCord for iOS.' >&2
  exit 1
fi
if [[ ! "${1:-}" =~ ^[1-9][0-9]*$ || ! "${APPLE_DEVELOPMENT_TEAM:-}" =~ ^[A-Z0-9]{10}$ || $# -gt 2 ]]; then
  echo 'Set APPLE_DEVELOPMENT_TEAM and supply a positive build number, with an optional private IPA output directory.' >&2
  exit 1
fi

# Export only to an existing, empty directory outside this checkout.
if [[ -n "${2:-}" ]]; then
  export_dir=$(cd "$2" && pwd -P)
  case "$export_dir/" in
    "$(pwd -P)/"*) echo 'Choose an IPA output directory outside the checkout.' >&2; exit 1 ;;
  esac
  if [[ -n "$(ls -A "$export_dir")" ]]; then
    echo 'Choose an empty IPA output directory.' >&2
    exit 1
  fi
fi

command -v xcodegen >/dev/null
if [[ ! -f src-tauri/gen/apple/project.yml ]]; then
  npm run tauri -- ios init --ci
fi
npm run generate:icons
npm run tauri -- ios build --target aarch64 --build-number "$1" --archive-only

archives=(src-tauri/gen/apple/build/*.xcarchive)
if [[ ${#archives[@]} -ne 1 || ! -d "${archives[0]}" ]]; then
  echo 'Expected one iOS archive in src-tauri/gen/apple/build. Check the Tauri archive path.' >&2
  exit 1
fi
archive="${archives[0]}"
apps=("$archive"/Products/Applications/*.app)
if [[ ${#apps[@]} -ne 1 || ! -d "${apps[0]}" ]]; then
  echo 'Expected one MineCord app in the archive.' >&2
  exit 1
fi
app="${apps[0]}"
plist=/usr/libexec/PlistBuddy
[[ "$("$plist" -c 'Print CFBundleIdentifier' "$app/Info.plist")" == com.minecord.app ]]
families=$("$plist" -c 'Print UIDeviceFamily' "$app/Info.plist")
grep -qx '[[:space:]]*1' <<< "$families"
grep -qx '[[:space:]]*2' <<< "$families"
codesign --verify --strict "$app"
codesign --display --verbose=4 "$app" 2>&1 | grep -Fx "TeamIdentifier=$APPLE_DEVELOPMENT_TEAM" >/dev/null
profile="$app/embedded.mobileprovision"
test -f "$profile"
profile_id=$(security cms -D -i "$profile" | plutil -extract Entitlements.application-identifier raw -)
if [[ "$profile_id" != *.com.minecord.app ]]; then
  echo 'The embedded profile does not authorize the explicit MineCord App ID.' >&2
  exit 1
fi
echo "Verified signed iPhone and iPad archive at $archive"

if [[ -n "${export_dir:-}" ]]; then
  options=$(mktemp "${TMPDIR:-/tmp}/minecord-export.XXXXXX")
  trap 'rm -f -- "$options"' EXIT
  cat > "$options" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>release-testing</string>
  <key>destination</key><string>export</string>
  <key>teamID</key><string>$APPLE_DEVELOPMENT_TEAM</string>
  <key>signingStyle</key><string>automatic</string>
</dict></plist>
PLIST
  xcodebuild -exportArchive -archivePath "$archive" -exportPath "$export_dir" -exportOptionsPlist "$options" -allowProvisioningUpdates
  ipas=("$export_dir"/*.ipa)
  if [[ ${#ipas[@]} -ne 1 || ! -s "${ipas[0]}" ]]; then
    echo 'Xcode did not produce a registered-device IPA.' >&2
    exit 1
  fi
  echo "Exported signed registered-device IPA to ${ipas[0]}"
fi
