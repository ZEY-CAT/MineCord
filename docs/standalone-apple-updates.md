# MineCord standalone updates on Apple devices

| Distribution | What updates it | Status |
| --- | --- | --- |
| macOS direct, signed release | Sparkle 2 with signed appcast and archives, opt-in automatic installation | Source and staging gate implemented; no configured key/feed, Developer ID/notarized release, or upgrade test |
| Existing macOS unsigned preview | Replace the preview manually | No background updater, no added sandbox exception, and macOS 10.15 minimum unchanged |
| iPhone/iPad free Personal Team preview | Rebuild, sign, and run the newer app in Xcode | Supported manual test route only; no background updater |
| iPhone/iPad App Store | App Store, using the device's automatic updates setting | No MineCord Store listing or approved Apple distribution account configuration in this task |

## macOS direct distribution (Intel and Apple Silicon)

This path uses [Sparkle 2.10.1](https://github.com/sparkle-project/Sparkle/releases/tag/2.10.1) in an explicitly prepared release checkout. The version is pinned by tag and revision. Swift Package Manager verifies the binary archive checksum from the package manifest. Sparkle's package requires macOS 12 or newer; do not silently change the supported systems in the legacy preview. The **signed direct build** remains universal and retains the App Sandbox. It permits only Sparkle's documented per-bundle installer Mach services, not a general sandbox exception, and uses the network-client entitlement it already has. See [Sparkle sandboxing](https://sparkle-project.org/documentation/sandboxing/).

From a fresh **disposable** copy of the repository on an authorized Mac, set up Flutter normally, then prepare the copy. The feed and public key must be approved for the intended release channel; do not invent or reuse production credentials for a smoke test. The corresponding private EdDSA key never goes in source, application settings, the app bundle, or CI artifacts.

```sh
cd apps/standalone
flutter pub get --enforce-lockfile
flutter build macos --release --config-only
python3 macos/tools/prepare_signed_update.py \
  --macos-dir macos --disposable-tree --bundle-id "$APPROVED_BUNDLE_ID" \
  --feed "$APPROVED_HTTPS_APPCAST" --public-key "$SPARKLE_PUBLIC_EDDSA_KEY"
```

Open `macos/Runner.xcworkspace` in Xcode. For **Developer ID direct distribution**, use the Release configuration with both `arm64` and `x86_64`, only the approved Developer ID team, and Xcode Archive and Export. Confirm the exported app and all Sparkle helpers are signed and notarized; do not assume a regular Flutter preview artifact is fit for distribution. Staple the exported app and inspect the exact app intended for the update archive:

```sh
bash macos/tools/verify_signed_update_app.sh \
  "/absolute/path/to/MineCord.app" "$APPROVED_BUNDLE_ID" "$APPROVED_TEAM_ID"
```

The verifier checks file signatures, runtime hardening, notarization, expected team and bundle, and both architectures in the main executable, framework, and installer/updater helpers. It verifies the app configuration only. It does not publish anything or certify a successful upgrade. Keep the Sparkle updater out of any Apple Store build, where the Store is the update mechanism.

Use Sparkle's official [publishing workflow](https://sparkle-project.org/documentation/publishing/) to sign update archives and the appcast; the direct build requires the signed appcast and validates the archive before extraction. Feed-signature failures do not expire into trust. A manual check opens the standard Sparkle prompt. Background installation is initially off and enabled only by a user selecting **MineCord → Automatically Install Updates** or accepting Sparkle's equivalent preference. Do not publish an appcast containing an older build number or another release channel's key.

### Required rehearsal before activation

1. Use a throwaway bundle ID, HTTPS appcast, signing key, and device/VM; keep these separate from release keys and URLs. Create version N and a strictly newer N+1 with the same bundle ID, signer, and EdDSA key.
2. Run the exact signed candidate. Verify a mismatched appcast signature and then tampered archive each leave N unchanged, and that opting out never triggers a background install.
3. With a valid feed, install N+1 by manual consent, verify the actual installed executable and the restarted process. Repeat with the automatic preference on and confirm the regular Sparkle policy installs the next signed build without a manual download.
4. Repeat on Intel and Apple Silicon; confirm the old unsigned preview still behaves as documented. A compile, signed archive, or successful feed check alone does not satisfy these steps.

## iPhone and iPad without paid Apple membership

The supported no-paid test path is **Xcode → Personal Team → select and run on your own connected device**. Sign Xcode in yourself; use your own per-team bundle ID as needed. To update, select the newest reviewed source, increment the build number, and run the next build using the same team and bundle identifier. For meaningful testing, verify the newer build actually opens on both device families. Back up any important local test data before switching teams/bundle identifiers, which can result in a different app rather than an update.

The existing CI artifact can be checked against its SHA-256 sidecar and inspected as a device ARM64 signing input, but an **unsigned IPA cannot be installed as a regular app or self-update**. The draft must never ask the installed application to download or install an executable. Apple's [developer account overview](https://developer.apple.com/help/account/basics/about-your-developer-account) says free Personal Team provisioning profiles expire after seven days and app testing may require rebuilding and reinstalling. App Store distribution and TestFlight using the standard Apple workflow require eligible program membership. Do not enroll, add a payment method, or change distribution settings for Zayn.

If an approved App Store listing is created later, direct users to that verified listing; **Settings → Apps → App Store → App Updates** is the OS setting and updates are on by default for Store downloads, per [Apple Support](https://support.apple.com/en-us/102629). There is nothing to implement as a separate iOS executable updater for that channel. Validate Store N to N+1 behavior on real iPhone and iPad before claiming it works for MineCord. Other distribution channels have separate regional, signing, and eligibility requirements and are not a free Personal Team substitute.

## Optional free test IPA notices

The public iPhone/iPad product is the MineCord web app, not a native IPA. A
separate personal tester build may enable notice-only updates with
`--dart-define=MINECORD_IOS_TEST_UPDATE_NOTICES=true` and an integer
`--build-number`. The app checks the official GitHub repository for a public
prerelease tagged `ios-test-<build-number>` with an uploaded
`MineCord-standalone-device-UNSIGNED.ipa`. Publish that only as a separately
authorized tester asset, never as the main Apple download. The build number
must match the actual IPA and increase.

The checker runs at most daily when the app opens or returns to foreground;
testers can also check manually. It can open the GitHub prerelease page, but
it does not download, sign or install an IPA. A new build still needs the
tester's normal signing and sideloading procedure. No Apple enrollment or
paid Store setup is part of this route.

## Produce verified macOS release assets locally

Once the exact approved build has been Developer ID signed, notarized and
stapled on an authorized macOS signing host, the direct release script can
derive the ZIP and appcast together. This automation is intentionally separate
from the unsigned standalone preview job. It does not run Xcode, sign an
unsigned app, add credentials, publish a feed, or verify an installed upgrade.

Point the already-reviewed app at the approved stable feed
`https://github.com/ZEY-CAT/MineCord/releases/latest/download/MineCord-macOS-appcast.xml`
when preparing the signed distribution checkout. An authorized signing
coordinator independently pins the public Sparkle key embedded in that app
and the SHA-256 of the reviewed Sparkle **2.10.1** `sign_update` tool. The
private signing key stays in the coordinator's existing Keychain under the
selected account. Neither this script nor its verifier accepts a private key
file, an argument containing private key bytes, or a downloaded signer.

Use a **clean script checkout** at the exact approved source commit (the
exported app comes from its separately reviewed prepared Xcode checkout).
Provide a stable app version and a positive integer CFBundleVersion. For
subsequent releases point the script at the previous authenticated appcast
from this channel. Use `--first-release` only when the protected reviewer has
confirmed that a previous release does not exist.

```sh
MINECORD_MACOS_ASSET_APPROVAL='PREPARE VERIFIED MACOS ASSETS ONLY' \
MINECORD_MACOS_KEYCHAIN_ACCOUNT="$APPROVED_KEYCHAIN_ACCOUNT" \
MINECORD_MACOS_SPARKLE_PUBLIC_KEY="$APPROVED_SPARKLE_PUBLIC_KEY" \
MINECORD_MACOS_SIGN_TOOL_SHA256="$APPROVED_SIGN_TOOL_SHA256" \
bash apps/standalone/macos/tools/prepare_signed_update_assets.sh \
  "$APPROVED_SOURCE_COMMIT" "/absolute/path/to/MineCord.app" \
  "$APPROVED_BUNDLE_ID" "$APPROVED_TEAM_ID" "$STABLE_VERSION" \
  "/absolute/path/to/previous/MineCord-macOS-appcast.xml" \
  "/absolute/path/to/reviewed/bin/sign_update" "/absolute/private/staging-output"
```

The output directory must not exist and must not be a synced/live publishing
destination. The script verifies the original app and a fresh extraction of
the exact ZIP; both must still pass codesign, stapling, Gatekeeper and
universal architecture checks. It then verifies both the signed ZIP and
signed appcast against the key compiled into the app, requires a strictly
increasing display version **and** Sparkle build number over the previous
signed release, and exposes exactly the versioned
`MineCord-macOS-universal-<version>.zip` and `MineCord-macOS-appcast.xml`.

The public appcast refers to the immutable tagged ZIP. Once release and
feed publication are separately approved after successful, real Intel and
Apple Silicon rehearsal, publish the matching ZIP before exposing its
appcast. Keep that stable appcast reachable across subsequent GitHub latest
release changes. The local command does not authorize publishing. If a
correctly signed release must be rolled back, ship the known-good build
with higher version and build numbers instead of publishing an older
appcast.
