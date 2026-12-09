# Android direct-download updates

The default standalone preview does not request APK install permission or
check for updates. Stable direct-download Android builds deliberately use
`net.minecord.standalone`; they cannot overwrite separate preview or older
Tauri installations.

## Separate Android App Bundle for development

The ordinary standalone preview workflow also builds a separate
`MineCord-Android-DEBUG.aab` for package inspection. Its checksum is included.
It uses the preview app ID and disposable debug signing; it is neither the
installable preview APK nor an upload-ready Play Store build. CI verifies the
bundle archive, Android module/architecture entries and JAR integrity. To
rehearse split APK generation use Google's
[bundletool](https://developer.android.com/tools/bundletool) with a spare
emulator. A Play release needs a separately approved identity and upload key;
the direct-download APK updater and its install permissions are not for Play.

## Stable build and release contract

- Only enable the stable direct-distribution Gradle mode with
  `-PminecordStableSideload=true` for a release build. Use the intended stable
  version and a strictly increasing Android build number. Supply the approved
  Android keystore, alias, and passwords from protected release inputs
  (`MINECORD_ANDROID_KEYSTORE`, `MINECORD_ANDROID_KEY_ALIAS`,
  `MINECORD_ANDROID_KEYSTORE_PASSWORD`, `MINECORD_ANDROID_KEY_PASSWORD`).
  Set `MINECORD_ANDROID_UPDATE_PUBLIC_KEY_B64` to the pinned public RSA
  catalog signing key (base64 DER SPKI, RSA 2048–4096). Do not check in a key.
- Generate `MineCord-Android-update.json` with
  `scripts/android-standalone-update.js`, the original signed stable APK
  named `MineCord-Android.apk`, the SDK build-tools directory, the protected
  separate catalog private key, and the previous stable version code. The
  script also requires `MINECORD_ANDROID_APK_SIGNER_SHA256`, the same trusted
  APK certificate fingerprint existing installs expect.
- The installed app checks for the signed catalog at startup/resume (at most
  once per eight hours after success, or on a later resume at least five
  minutes after a failed check, unless asked to check manually) at the latest stable
  GitHub release. The catalog identifies only the app, increasing version,
  byte count and digest. The APK comes from that exact tagged release; only
  same-repository or GitHub release-asset HTTPS redirects are followed.
- The user chooses whether to download and then whether to open Android's
  installer. Before that step MineCord verifies catalog signature, APK byte
  count and hash, package identity/version and exact installed APK signer.
  MineCord checks the current signed catalog and the staged APK again
  before handing the APK to Android. A withdrawn, replaced, inaccessible or
  modified update never opens the installer. Android then makes its own
  install decision. No silent sideloading.

Publish both canonical assets together only after platform checks pass. Do
not label debug or disposable test artifacts as stable, and do not attach keys
or keystores to a release. Validate real upgrade N→N+1 on Android first:
same app ID and signing certificate, allow/deny installer permission,
cancelled install leaving N intact, valid update preserving data, and altered
catalog/APK or older versions rejected. The Play Store should manage its own
updates if a Play flavor is added; do not ship this sideload permission there.

## Independent read-only release preflight

After signing the approved stable APK and its catalog, a separate release
verification environment can inspect the exact pair without using a signing
key. Independently pin the same catalog public key embedded in the stable app
and the approved APK signer SHA-256 fingerprint, and supply the version and
previous version code from the protected release record:

```sh
node scripts/verify-android-standalone-update.js \
  /private/staged/MineCord-Android.apk \
  /private/staged/MineCord-Android-update.json \
  "$TRUSTED_ANDROID_BUILD_TOOLS" "$APPROVED_VERSION" "$PREVIOUS_VERSION_CODE"
```

The verifier requires those pins in
`MINECORD_ANDROID_UPDATE_PUBLIC_KEY_B64` and
`MINECORD_ANDROID_APK_SIGNER_SHA256`. It checks the catalog RSA signature, exact
asset size/SHA-256, package ID, build version, native APK signature/signer,
strictly increasing version code and a non-debuggable APK. It does not read a
private key, perform a device upgrade, upload an artifact or enable updates.
Only a successful on-device update and the required protected release approvals
permit switching the stable feed.

The offline install-boundary fixture exercises fresh-catalog comparison,
same-length staged APK tampering, missing bytes and a rejected native signer.
Run from the repository root with Kotlin and JDK 17:

```sh
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
kotlinc -jvm-target 17 -include-runtime -d "$tmp/install-fixture.jar" \
  apps/standalone/android/app/src/main/kotlin/net/minecord/preview/minecord_standalone/AndroidReleaseCrypto.kt \
  apps/standalone/android/tests/AndroidReleaseInstallFixture.kt
java -jar "$tmp/install-fixture.jar"
```

This uses a disposable JVM-only key and file. It does not exercise Android's
package installer or substitute for a real signed device upgrade.

## Disposable emulator: test Android's real package replacement

Only run this against a fresh, single-user Android emulator with no existing
`net.minecord.standalone` installation. The harness rejects physical-device
serials, different package IDs, invalid or differently signed APKs, and equal
or decreasing Android version codes. Supply the **public** SHA-256 certificate
fingerprint from a trusted release record (not from the candidate update) and a
local trusted Android SDK with JDK, platform-tools, and build-tools 35.0.0
(or set `MINECORD_ANDROID_BUILD_TOOLS_VERSION` to the installed version).

```sh
export MINECORD_ANDROID_APK_SIGNER_SHA256=approved_certificate_sha256_without_colons
node scripts/test-android-standalone-upgrade.js emulator-5554 \
  /private/rehearsal/older.apk /private/rehearsal/newer.apk "$ANDROID_HOME"
```

The harness installs the old APK, installs the new APK with Android's normal
replacement flag, and verifies the reported version, original install time and
application UID. It does not uninstall the test app, clear data, allow a
downgrade, read keys, or use a live update feed. The final test app remains on
the emulator. Use a fresh snapshot for each run. This checks the package
replacement itself, not the app's data migration or updater UI. Verify those
separately with two release-mode builds and a test account: seed a non-default
app preference and a test conversation, upgrade via the verified installer,
then check the preference survives and the conversation is visible. Don't use
a production account or change the stable feed for the rehearsal.

For an independent OS-level data check, add `--synthetic-debug-probe` when
both APKs are explicitly debuggable builds with the same app ID, strictly
increasing version codes and the **same disposable test certificate**.
Set the pin to that test certificate only for the emulator run. The probe
uses Android's `run-as` to write a random app-private marker before the update
and checks it after replacement. Never use a release key for debug builds,
publish debug APKs as releases, or enable debugging in a stable APK to run the
probe. A passing probe is not permission to publish or a replacement for
release-mode testing.
