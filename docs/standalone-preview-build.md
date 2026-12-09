# Standalone Flutter CI artifacts

Ordinary standalone branch builds upload Actions artifacts without publishing a
release. Its
macOS/iOS runners install the platform-matched Flutter SDK directly from [the
official Flutter SDK archive](https://docs.flutter.dev/install/archive), verify
the pinned SHA-256 before extraction, and do not need a GitHub sign-in to
install Flutter. To update Flutter, change the version, commit, and macOS
checksums together; look up both architectures in Flutter's official
`releases_macos.json`.

The macOS job requires x86_64 and arm64 slices in the executable, Flutter
framework, Dart app framework, and native libraries. It places the verified
unsigned app in a macOS zip to keep executable permissions and framework
symlinks when downloaded from GitHub Actions. Intel and Apple Silicon physical
launch are separate from architecture verification. The Android debug APK and
unsigned iOS package are previews only. The iOS job uploads
`MineCord-standalone-device-UNSIGNED.ipa` with its checksum. It contains the
device ARM64 build and both device families in a standard Payload archive;
it is a signing input, **not** an installable app. Personal iLoader signing,
installation, and functionality still require a real iPhone or iPad.

Linux uploads a tarball rather than individual files to preserve its launcher's
executable bit. The Windows job produces a build directory, not a signed
installer or live update. Keep the executable and supporting files together.

## Publishing a build-only preview

An explicit `standalone-preview-YYYYMMDD.N` tag on the reviewed commit opts in
to a separate GitHub **prerelease**. The tag workflow compiles Windows, Linux,
macOS and Android without the client test suite or Android emulator check. It
uploads the four preview archives with SHA-256 checksums, then makes their draft
prerelease public without marking it Latest. It does not sign desktop packages,
publish an iOS IPA, activate updater feeds or deploy the live web app. On iPhone
and iPad use the free web app. Never reuse a tag or retag an existing release.

## Release checks still open

- Signed Windows upgrade and restart from a previous version on an isolated
  update feed. Keep the older installations until the replacement passes.
- Physical Intel Mac launch and iPhone/iPad installation after personal signing.
- Native media, system push when the client is offline, and automatic game
  detection are separate from in-app pets, inbox items, and manual Rich Presence.
- Confirm calls and screen sharing on different networks using real devices.
- Nintendo play-testing still requires authorized SDK access. No console build
  or unauthorized installation is part of this preview.

The Windows tray closes the window to the notification area by default, but
only after verifying Windows has a usable icon. **Quit MineCord** still exits.
The optional **Show desktop pet** action opens a native tabby overlay. It is
independent of the signed-in companion, with click-through, local dragging,
and no startup or account sync. See the tray and pet checks before offering
it as a tested Windows feature.

Windows browser sign-in uses the installed browser, never a WebView. Once the
server advertises support, pick a provider on the extracted app’s sign-in
screen. This opt-in registers only the preview’s current-user return protocol;
it never replaces an existing handler. There is no PowerShell setup for normal
sign-in. If Windows refuses the registration, keep its protections enabled
and use the web app or password sign-in. Installed Windows verification is
still required.

## Android DM alerts

On a preview APK, sign in and choose **Account settings → Turn on Android DM
alerts for this sign-in**. Allow notifications when Android asks. Put the app
in the background and send one DM from a second test account. Look for a generic
indicator in the notification drawer: it should not contain the sender or
message, or appear on the lock screen. Open the app to clear it; test that
foreground delivery, disabled Android permission, and the app setting turned
off do not post another notification. Signing out clears the indicator and
turns the feature off.

The preview uses the existing connected session. It cannot receive after the
OS suspends or kills the process, or when its connection drops; it is not
background push. A physical Android test is still required.

### Android preview build gate

The standalone Android preview job installs its exact debug APK in a fresh
Android 14 emulator and checks that the actual MineCord sign-in screen renders
before uploading the package. This does not use Render accounts or send
messages, and it does not verify notification delivery. To test alerts, use an
isolated fixture backend with synthetic accounts and cover Android permission
denial, foreground versus background, duplicate delivery, reconnect, and
sign-out. A real-device run can then confirm platform behaviors the emulator
does not reproduce.
