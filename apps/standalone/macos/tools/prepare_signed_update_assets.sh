#!/usr/bin/env bash
# Prepare exact local ZIP and appcast; never publishes or exports a private key.
set -euo pipefail
umask 077
if [[ $(uname -s) != Darwin || $# != 8 ||
      ${MINECORD_MACOS_ASSET_APPROVAL:-} != 'PREPARE VERIFIED MACOS ASSETS ONLY' ]]; then
  echo "Usage on an approved macOS signing host: $0 APPROVED_COMMIT MINECORD.app BUNDLE_ID TEAM_ID STABLE_VERSION PREVIOUS_SIGNED_APPCAST_OR_--first-release SIGN_UPDATE OUTPUT_DIR" >&2
  exit 2
fi
approved_commit=$1
app=$2
bundle_id=$3
team_id=$4
version=$5
previous=$6
sign_update=$7
output=$8
tools=$(cd -- "$(dirname -- "$0")" && pwd -P)
feed=https://github.com/ZEY-CAT/MineCord/releases/latest/download/MineCord-macOS-appcast.xml
account=${MINECORD_MACOS_KEYCHAIN_ACCOUNT:-}
approved_key=${MINECORD_MACOS_SPARKLE_PUBLIC_KEY:-}
approved_tool_sha=${MINECORD_MACOS_SIGN_TOOL_SHA256:-}

[[ "$approved_commit" =~ ^[a-f0-9]{40}$ &&
   "$(git -C "$tools" rev-parse HEAD)" = "$approved_commit" &&
   -z "$(git -C "$tools" status --porcelain --untracked-files=no)" ]] ||
  { echo 'Signing script checkout must match the exact approved Git commit.' >&2; exit 1; }
[[ "$bundle_id" =~ ^[A-Za-z0-9][A-Za-z0-9.-]{2,127}$ &&
   "$team_id" =~ ^[A-Z0-9]{10}$ &&
   "$version" =~ ^[1-9][0-9]{0,3}\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})$ &&
   "$account" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$ &&
   "$approved_key" =~ ^[A-Za-z0-9+/]{43}=$ &&
   "$approved_tool_sha" =~ ^[a-f0-9]{64}$ ]] ||
  { echo 'Approved stable version, identity, Keychain account and independent public/tool pins are required.' >&2; exit 1; }
[[ "$app" = /*/MineCord.app && -d "$app" && ! -L "$app" &&
   "$sign_update" = /*/sign_update && -f "$sign_update" && -x "$sign_update" && ! -L "$sign_update" &&
   "$output" = /* && ! -e "$output" && ! -L "$output" &&
   ( "$previous" = --first-release || ( "$previous" = /* && -f "$previous" && ! -L "$previous" ) ) ]] ||
  { echo 'Supply reviewed absolute inputs and a fresh local output directory.' >&2; exit 1; }
actual_tool_sha=$(/usr/bin/shasum -a 256 < "$sign_update")
[[ "${actual_tool_sha%% *}" = "$approved_tool_sha" ]] ||
  { echo 'Sparkle sign_update does not match the independently pinned tool.' >&2; exit 1; }

bash "$tools/verify_signed_update_app.sh" "$app" "$bundle_id" "$team_id"
read_info() { /usr/libexec/PlistBuddy -c "Print :$1" "$app/Contents/Info.plist"; }
build=$(read_info CFBundleVersion)
[[ "$build" =~ ^[1-9][0-9]{0,15}$ &&
   "$(read_info CFBundleShortVersionString)" = "$version" &&
   "$(read_info SUFeedURL)" = "$feed" &&
   "$(read_info SUPublicEDKey)" = "$approved_key" ]] ||
  { echo 'The signed app did not embed the approved version, feed or public key.' >&2; exit 1; }

# Verify the previous approved signed feed before the signing helper can use
# the protected Keychain, and only let that tool read the selected account.
if [[ "$previous" != --first-release ]]; then
  node - "$tools/update_assets.js" "$previous" "$approved_key" "$version" "$build" <<'JS'
const fs = require('node:fs');
const [script, previous, publicKey, version, build] = process.argv.slice(2);
const { nextAfter } = require(script);
const stat = fs.lstatSync(previous);
if (!stat.isFile() || stat.size > 64 * 1024) throw new Error('Invalid previous signed appcast.');
nextAfter(fs.readFileSync(previous), { publicKey, version, build });
JS
fi
parent=$(cd -- "$(dirname -- "$output")" && pwd -P)
temp=$(mktemp -d "$parent/.minecord-sparkle.XXXXXXXX")
trap 'rm -rf -- "$temp"' EXIT
mkdir "$temp/verified" "$temp/extracted"
archive="$temp/verified/MineCord-macOS-universal-$version.zip"
appcast="$temp/verified/MineCord-macOS-appcast.xml"
detached="$temp/zip-ed-signature.txt"

# The ZIP format must preserve framework symlinks, signing and notarization.
ditto -c -k --sequesterRsrc --keepParent "$app" "$archive"
unzip -tq "$archive"
ditto -x -k "$archive" "$temp/extracted"
bash "$tools/verify_signed_update_app.sh" "$temp/extracted/MineCord.app" "$bundle_id" "$team_id"
for field in CFBundleVersion CFBundleShortVersionString SUFeedURL SUPublicEDKey; do
  [[ "$(/usr/libexec/PlistBuddy -c "Print :$field" "$temp/extracted/MineCord.app/Contents/Info.plist")" = "$(read_info "$field")" ]]
done
"$sign_update" --account "$account" -p "$archive" > "$detached"
node "$tools/update_assets.js" generate "$archive" "$appcast" "$version" "$build" "$approved_key" "$detached" "$previous" "$feed"
"$sign_update" --account "$account" --disable-signing-warning -p "$appcast"
node "$tools/update_assets.js" verify "$archive" "$appcast" "$version" "$build" "$approved_key" "$detached" "$previous" "$feed"
# The verified output is exactly two files, with no keychain export, signing
# scratch file, app bundle or verification log. Keep this tree isolated.
[[ ! -e "$output" && ! -L "$output" ]]
mv -- "$temp/verified" "$output"
