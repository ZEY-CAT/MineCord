# MineCord desktop update release gate

Ordinary branch builds are unsigned and do not offer automatic updates. For a
signed candidate, configure the matching Tauri key pair and HTTPS feed in
GitHub Actions: `TAURI_SIGNING_PRIVATE_KEY`, optional
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, `MINECORD_UPDATER_PUBKEY`, and
`MINECORD_UPDATER_ENDPOINT`. Keep a private offline backup of the key; do not
commit it, print it in logs, or send it in chat. Never replace an established
production key without planning how existing clients will migrate to it.

1. Use two increasing versions and a disposable key and HTTPS feed for initial
   validation. Build and sign both from isolated checkouts, not against the
   live update channel. Use the matching version in `package.json`. Install the
   older build on a clean test machine. Verify that it reports no update with
   a same-version feed, then point the test feed at the signed newer version.
2. From the installed app, check for an update and install it. After restart
   verify the new installed version, retained sign-in and app settings, and
   that checking again reports no update. Repeat with a deliberately changed
   copy of the downloaded artifact in the test feed. Installation must fail
   and leave the older app intact. Do not test tampering on the live feed.
3. Test Windows x64 using NSIS, macOS on both Intel and Apple silicon, and the
   Linux AppImage. Check macOS Developer ID signing and notarization separately
   from the Tauri update signature. Android, Linux .deb/.rpm packages, the
   web app, and legacy Electron are not updated by this feed.
4. For a production candidate, dispatch **Tauri Build & Release** on the trusted release candidate branch
   with **signed_candidate** checked and **create_release** unchecked. Download
   the resulting artifacts. The pipeline must produce the original installed
   packages and their `.sig` sidecars alongside a four-platform `latest.json`.
5. Only after the installed upgrade tests pass should an authorized maintainer
   request a release with a new stable version and **create_release** checked.
   The public endpoint is
   `https://github.com/ZEY-CAT/MineCord/releases/latest/download/latest.json`.
   The workflow stages a draft and checks that the feed and every named
   installer/signature pair are attached before publishing it.

Clients built with the updater disabled must install the first trusted signed
build manually. They cannot turn on signed updates from an unsigned old build.

## Android APK release gate

The public v1.0.2 APK uses package `com.minecord.app`, version code 1001,
and a release certificate distinct from a debug key. To upgrade installations
in place, configure the original release keystore in the trusted GitHub
Actions workflow using `ANDROID_RELEASE_KEYSTORE_B64`,
`ANDROID_RELEASE_KEYSTORE_PASSWORD`, `ANDROID_RELEASE_KEY_ALIAS`, and
`ANDROID_RELEASE_KEY_PASSWORD`. Keep the keystore and passwords private.
Do not generate a replacement key merely to make the release build pass.

A trusted signed-candidate dispatch can produce the signed Android artifact
when all four inputs are configured; otherwise it still produces a debug APK
for testers. Publishing requires the release APK, matching certificate, same
package ID, greater version code than v1.0.2, and all four packaged ABIs.
Debug APKs are excluded from release assets. On a physical test device, verify
upgrade over v1.0.2, sign-in persistence, and calls without uninstalling first.
