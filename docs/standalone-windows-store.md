# MineCord Microsoft Store desktop preparation

This is the native x64 Flutter app, not the Electron/Tauri app, a WebView wrapper, or the direct-download MSIX update channel. Store packaging is local-only: it neither uses a private signing key nor changes the OS, uploads, creates listings, submits, or publishes. Microsoft signs and services Store packages after submission; the direct-download channel remains separate.

## Validate the existing Windows Preview

Use the release folder from a trusted Windows Flutter build. Verify the downloaded ZIP's SHA-256 against the digest in GitHub Actions before extracting. This tool needs Node and the repository's npm dependencies (`npm ci --ignore-scripts` suffices for staging). From the repository root:

```powershell
node apps/standalone/tool/windows-store/package.js 'C:\MineCord\FlutterRelease' 'C:\MineCord\StoreFixtureStage' --fixture
```

The staging directory must be new and outside the release folder. Staging runs on any OS. It validates x64 PE files, emits the desktop manifest and official artwork at Store sizes, and copies the runner, DLLs, and Flutter data. It does not include the portable OAuth setup script or readme, a direct-update feed, or private keys. The fixture uses a visibly different package identity, not the eventual Store identity.

To test semantic package validation on Windows, locate `makeappx.exe` in the installed Windows SDK's x64 tools and append its absolute path and an unused output pathname with **Fixture** in the filename:

```powershell
node apps/standalone/tool/windows-store/package.js 'C:\MineCord\FlutterRelease' 'C:\MineCord\StoreFixturePackStage' --fixture 'C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64\makeappx.exe' 'C:\MineCord\MineCordStoreFixture.msix'
```

This runs normal MakeAppx validation, unpacks the resulting MSIX into a clean temporary directory, rejects changed or unexpected files, and prints the package SHA-256. Use an output location on an NTFS volume supporting hard links; the final package filename appears only after verification succeeds, and the tool never replaces an existing package. The fixture is unsigned and is neither an installable release nor something to upload. Do not weaken signing or alter the user's PC to force an install. A separately authorized, disposable Windows test environment is required for installed-package tests.

## Owner-approved Store candidate

1. The owner handles Partner Center account/listing prerequisites and agreements, without purchasing services. Once an app listing is authorized, copy the exact **Package/Identity/Name**, **Package/Identity/Publisher**, and **Package/Properties/PublisherDisplayName** from Partner Center Product identity into a local JSON file with keys `name`, `publisher`, and `publisherDisplayName`, respectively. The Store identity cannot be the direct-download package name (`ZEYCAT.MineCord.Standalone`) or the fixture name. This is public identity metadata, not secret signing material; never put keys or passwords in the JSON.
2. Select a reproducible standalone Windows release commit and a Store-eligible Flutter version. The script reads `apps/standalone/pubspec.yaml` in that checkout, maps `major.minor.patch+build` to `major.minor.patch.0` (the Store reserves the fourth component), and refuses non-fixture staging with a zero major. Every candidate must use a newer Store version than its predecessor. Do not bump the preview or mint a release merely to run the fixture.
3. Repeat the packing command, replacing `--fixture` with the path to the identity JSON, and use a fresh output filename and staging directory. Keep the unsigned submission input and its recorded hash; do not ship it as a direct download.
4. Check the package identity, actual supported Windows versions, and VCLibs Desktop runtime minimum against the selected Windows toolchain. On a clean Windows account, validate install and launch, login with an existing account, Google and Microsoft browser redirects/callbacks, relaunch/return to the original window, messaging, media permissions and calls, and Store-managed update/uninstall behavior. Packaged browser OAuth is a **release gate**, not verified by successful staging or by testing portable Preview OAuth. Do not copy the portable registry helper into the Store candidate to make this pass.
5. Run Windows App Certification Kit and record the reports. The owner must approve the Store listing, its audience and policies, and any publishing step. Upload or final publication is not part of this workflow.

### Local certification check (not Microsoft certification)

Run the current [Windows App Certification Kit](https://learn.microsoft.com/en-us/windows/uwp/debug-test-perf/windows-app-certification-kit) in an active administrator session **only on a disposable Windows test environment**. The following is the package-file workflow, not an install command:

```powershell
cd "${env:ProgramFiles(x86)}\Windows Kits\10\App Certification Kit"
.\appcert.exe reset
.\appcert.exe test -appxpackagepath 'C:\MineCord\MineCordStoreCandidate.msix' -reportoutputpath 'C:\MineCord\MineCordStoreWack.xml'
```

Record the SHA-256 printed by the packager alongside the XML/HTML report. Read the verdict and all failures or skipped cases; producing a report or passing the kit is not proof that Microsoft has approved the submission. If the kit won't accept the unsigned candidate on that environment, keep certification pending rather than weakening signature trust on the user's machine.

## Listing worksheet (draft, not submitted)

- **Product name:** MineCord.
- **Description:** A standalone Minecraft-themed app for chatting and playing with friends. Describe only features verified in the exact Store build and clarify that MineCord is independent, not endorsed by Mojang or Microsoft.
- **Platform:** Windows desktop x64; verify minimum Windows version and dependencies on a clean machine before listing.
- **Privacy and support:** Confirm current public privacy/support URLs, camera and microphone disclosures, account setup, and how to report or remove user-generated content. Keep Analytics out of authenticated surfaces. Use only verified screenshots and the official MineCord logo.
- **Certification notes:** Explain the full-trust desktop capability for the Flutter Win32 runner; microphone and webcam are used for calls, with OS-controlled access. If reviewers need credentials, prepare an isolated test account through an authorized channel, never a personal account or repository secret.

References: [Store readiness checklist](https://learn.microsoft.com/en-us/windows/apps/publish/store-readiness-checklist), [package version rules](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/package-version-numbering), [MSIX package uploads](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/upload-app-packages), [Store signing](https://learn.microsoft.com/en-us/windows/msix/package/sign-msix-package-guide), and [Microsoft MakeAppx](https://learn.microsoft.com/en-us/windows/msix/package/create-app-package-with-makeappx-tool).
