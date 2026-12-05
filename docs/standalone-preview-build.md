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
