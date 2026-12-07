# Android direct-download updates

The default standalone preview does not request APK install permission or
check for updates. Stable direct-download Android builds deliberately use
`net.minecord.standalone`; they cannot overwrite separate preview or older
Tauri installations.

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
