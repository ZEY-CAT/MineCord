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
  once per eight hours unless asked to check manually) at the latest stable
  GitHub release. The catalog identifies only the app, increasing version,
  byte count and digest. The APK comes from that exact tagged release; only
  same-repository or GitHub release-asset HTTPS redirects are followed.
- The user chooses whether to download and then whether to open Android's
  installer. Before that step MineCord verifies catalog signature, APK byte
  count and hash, package identity/version and exact installed APK signer.
  Android then makes its own install decision. No silent sideloading.

Publish both canonical assets together only after platform checks pass. Do
not label debug or disposable test artifacts as stable, and do not attach keys
or keystores to a release. Validate real upgrade N→N+1 on Android first:
same app ID and signing certificate, allow/deny installer permission,
cancelled install leaving N intact, valid update preserving data, and altered
catalog/APK or older versions rejected. The Play Store should manage its own
updates if a Play flavor is added; do not ship this sideload permission there.
