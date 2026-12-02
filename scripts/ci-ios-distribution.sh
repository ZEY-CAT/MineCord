#!/usr/bin/env bash
set -euo pipefail
umask 077

: "${RUNNER_TEMP:?Run on an authorized macOS GitHub Actions runner}"
[[ "${APPLE_BUILD_NUMBER:-}" =~ ^[1-9][0-9]*$ ]]
[[ "${APPLE_DEVELOPMENT_TEAM:-}" =~ ^[A-Z0-9]{10}$ ]]
: "${APPLE_DISTRIBUTION_P12_BASE64:?Missing Apple distribution certificate}"
: "${APPLE_DISTRIBUTION_P12_PASSWORD:?Missing certificate password}"

case "${APPLE_OPERATION:-}" in
  registered-device-ipa)
    : "${APPLE_AD_HOC_PROFILE_BASE64:?Missing Ad Hoc profile}"
    [[ "${APPLE_IPA_AGE_RECIPIENT:-}" =~ ^age1[0-9a-z]+$ ]]
    encoded_profile=$APPLE_AD_HOC_PROFILE_BASE64
    method=release-testing
    destination=export
    ;;
  testflight-internal)
    : "${APPLE_ASC_KEY_P8_BASE64:?Missing App Store Connect API key}"
    : "${APPLE_APP_STORE_PROFILE_BASE64:?Missing App Store Connect profile}"
    [[ "${APPLE_ASC_KEY_ID:-}" =~ ^[A-Z0-9]+$ ]]
    [[ "${APPLE_ASC_ISSUER_ID:-}" =~ ^[0-9a-fA-F-]{36}$ ]]
    encoded_profile=$APPLE_APP_STORE_PROFILE_BASE64
    method=app-store-connect
    destination=upload
    ;;
  *) echo 'Unsupported signing operation.' >&2; exit 1 ;;
esac

work=$(mktemp -d "$RUNNER_TEMP/minecord-signing.XXXXXX")
keychain="$work/signing.keychain-db"
profile_path=
cleanup() {
  if [[ -n "$profile_path" ]]; then rm -f -- "$profile_path"; fi
  security delete-keychain "$keychain" >/dev/null 2>&1 || true
  # Only our dedicated temporary directory contains signing material.
  rm -rf -- "$work"
}
trap cleanup EXIT

printf '%s' "$APPLE_DISTRIBUTION_P12_BASE64" | base64 -D > "$work/distribution.p12"
printf '%s' "$encoded_profile" | base64 -D > "$work/app.mobileprovision"
unset encoded_profile APPLE_DISTRIBUTION_P12_BASE64 APPLE_AD_HOC_PROFILE_BASE64 APPLE_APP_STORE_PROFILE_BASE64
security cms -D -i "$work/app.mobileprovision" > "$work/profile.plist"

profile_uuid=$(python3 - "$work/profile.plist" <<'PY'
import datetime, os, plistlib, re, sys
from pathlib import Path

profile = plistlib.loads(Path(sys.argv[1]).read_bytes())
def require(condition, message):
    if not condition:
        sys.exit(message)

team = os.environ["APPLE_DEVELOPMENT_TEAM"]
entitlements = profile["Entitlements"]
expiry = profile["ExpirationDate"].replace(tzinfo=datetime.timezone.utc)
require(team in profile["TeamIdentifier"], "Provisioning profile belongs to another team")
require(entitlements["application-identifier"].split(".", 1)[-1] == "com.minecord.app", "Profile must authorize the explicit MineCord bundle ID")
require(expiry > datetime.datetime.now(datetime.timezone.utc), "Provisioning profile has expired")
require(not entitlements.get("get-task-allow") and not profile.get("ProvisionsAllDevices"), "Use a distribution profile")
require(bool(profile.get("ProvisionedDevices")) == (os.environ["APPLE_OPERATION"] == "registered-device-ipa"), "Select the correct Ad Hoc or App Store Connect profile")
require(re.fullmatch(r"[0-9a-fA-F-]{36}", profile["UUID"]), "Invalid provisioning profile UUID")
print(profile["UUID"])
PY
)

keychain_password=$(openssl rand -hex 24)
security create-keychain -p "$keychain_password" "$keychain"
security set-keychain-settings -lut 3600 "$keychain"
security unlock-keychain -p "$keychain_password" "$keychain"
security import "$work/distribution.p12" -k "$keychain" -P "$APPLE_DISTRIBUTION_P12_PASSWORD" -T /usr/bin/codesign >/dev/null
unset APPLE_DISTRIBUTION_P12_PASSWORD
security set-key-partition-list -S apple-tool:,apple: -s -k "$keychain_password" "$keychain" >/dev/null
security list-keychains -d user -s "$keychain"
security find-identity -v -p codesigning "$keychain" | grep -q 'Apple Distribution'

profile_dir="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
mkdir -p "$profile_dir"
profile_path="$profile_dir/$profile_uuid.mobileprovision"
install -m 600 "$work/app.mobileprovision" "$profile_path"

cat > "$work/Signing.xcconfig" <<CONFIG
CODE_SIGN_STYLE = Manual
DEVELOPMENT_TEAM = $APPLE_DEVELOPMENT_TEAM
CODE_SIGN_IDENTITY[sdk=iphoneos*] = Apple Distribution
PROVISIONING_PROFILE_SPECIFIER[sdk=iphoneos*] = $profile_uuid
CONFIG

XCODE_XCCONFIG_FILE="$work/Signing.xcconfig" bash scripts/archive-ios.sh "$APPLE_BUILD_NUMBER"
archives=(src-tauri/gen/apple/build/*.xcarchive)

python3 - "$work/export.plist" "$method" "$destination" "$profile_uuid" <<'PY'
import os, plistlib, sys

path, method, destination, profile = sys.argv[1:]
options = dict(method=method, destination=destination, signingStyle="manual",
               teamID=os.environ["APPLE_DEVELOPMENT_TEAM"], signingCertificate="Apple Distribution",
               provisioningProfiles={"com.minecord.app": profile})
if destination == "upload":
    options.update(testFlightInternalTestingOnly=True, manageAppVersionAndBuildNumber=False)
with open(path, "wb") as file:
    plistlib.dump(options, file)
PY

export_args=(-exportArchive -archivePath "${archives[0]}" -exportPath "$work/export" -exportOptionsPlist "$work/export.plist")
if [[ "$destination" == upload ]]; then
  printf '%s' "$APPLE_ASC_KEY_P8_BASE64" | base64 -D > "$work/AuthKey_$APPLE_ASC_KEY_ID.p8"
  unset APPLE_ASC_KEY_P8_BASE64
  xcodebuild "${export_args[@]}" -allowProvisioningUpdates \
    -authenticationKeyPath "$work/AuthKey_$APPLE_ASC_KEY_ID.p8" \
    -authenticationKeyID "$APPLE_ASC_KEY_ID" -authenticationKeyIssuerID "$APPLE_ASC_ISSUER_ID"
else
  ipas=("$work"/export/*.ipa)
  [[ ${#ipas[@]} -eq 1 && -s "${ipas[0]}" ]]
  age -r "$APPLE_IPA_AGE_RECIPIENT" -o "$RUNNER_TEMP/MineCord.ipa.age" "${ipas[0]}"
fi
