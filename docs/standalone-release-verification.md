# Standalone MineCord release verification

The standalone preview is separate from the website, the installed Tauri
preview, and the stable Windows feed. A build or a source commit is not a
release or an installed-device test.

| Area | Verified locally | Before calling it ready |
| --- | --- | --- |
| Browser sign-in | Isolated backend callback, one-use exchange, session cookie, legacy scheme compatibility; platform handoff source on Android, Windows, iPhone/iPad and Mac | Complete sign-in and cancellation with each intended provider on installed builds, including Windows opt-in protocol registration and Apple signing |
| Android DM alerts | Permission and lifecycle decisions and signed debug APK | Confirm a background DM, OS denial, privacy of alert content, and no alerts after sign-out on a real device; this is not offline push |
| Native calls | Earlier Android opt-in build compiled; earlier loopback signaling and consent tests used simulated media. The new private and group call code has not been tested. Group calling requires the updated server capability. | Exercise two-way real voice and video on separate networks, including browser peers, group membership and relay. Native screen sharing is not available. |
| Windows game activity | Native classifier and opt-in publication tests; emits edition only | Verify genuine Java and Bedrock locally; retest opt-out, privacy settings and session expiry |
| Existing Tauri Windows updater | Fixture signs a synthetic package and rejects tampering | Run signed install/consent/upgrade/restart on a disposable Windows host, separate from the stable feed |
| Standalone Windows updater | A disposable MSIX signing and upgrade fixture is prepared; the preview ZIP does not update itself | Run the fixture on Windows, then verify an installed upgrade with a trusted identity and feed |
| Platform packaging | Earlier standalone previews, plus local Android debug builds for the new code | Build this exact candidate on Windows, Linux and Apple runners; verify supported real devices. Unsigned iPhone/iPad output is signing input, not a distributable install |

Keep all of these checks isolated from production user data. Never copy real
signing keys, account information, environment files, or a database into the
repository or test artifacts. Do not replace old installations before the
replacement and its update path are verified.

## Update routes for the public release

- **iPhone/iPad:** Free web app. Any free native tester IPA remains separate
  and only offers a notice; it cannot install a new version.
- **Android:** Protected stable APK with a signed catalog and user-confirmed
  Android installer. See [Android update verification](standalone-android-updates.md).
- **Windows:** Standalone App Installer package, not the portable ZIP or the
  existing Tauri updater. Use a trusted publisher and confirm N→N+1 on Windows.
- **macOS:** Opt-in signed Sparkle distribution for macOS 12+ must be signed,
  notarized and tested on Intel and Apple Silicon. Keep unsigned preview
  separate. See [the Apple update gates](standalone-apple-updates.md).
- **Linux:** Signed APT channel for Ubuntu 24.04 x86-64, with an opt-in
  app-only update timer; the portable archive does not update itself.
- **Web/PWA:** Use in-place browser distribution or an explicit safe update
  restart after the new app shell is ready. Recheck Safari on iPhone/iPad.

Keep the stable release and update feeds gated on real platform checks. A
separate, explicitly untested prerelease may package portable preview builds
without presenting them as the stable release or serving updater feeds. See
[build-only preview publishing](standalone-preview-build.md).
