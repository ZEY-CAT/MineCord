# Standalone Flutter CI artifacts

The standalone workflow builds previews without publishing a release. Its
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

## Release checks still open

- Signed Windows upgrade and restart from a previous version on an isolated
  update feed. Keep the older installations until the replacement passes.
- Physical Intel Mac launch and iPhone/iPad installation after personal signing.
- Native media and OS notifications, desktop pet overlay, and automatic game
  detection are separate from in-app pets, inbox items, and manual Rich Presence.
- Confirm calls and screen sharing on different networks using real devices.
- Nintendo play-testing still requires authorized SDK access. No console build
  or unauthorized installation is part of this preview.
