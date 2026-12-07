# Native MineCord preview for a personal iPhone or iPad

The **Standalone iPhone and iPad tester IPA** workflow on `feature/minecord-client-next` builds a native, unsigned ARM64 iOS app. It is separate from the stable updater and the normal standalone release. It does not use an Apple Account, certificates, or paid provisioning and does not create a GitHub release. Its compile and package checks are not proof that the app launches or works on a phone.

## If the tester job never gets a runner

Automatic builds use GitHub's standard `macos-26-intel` runner. If GitHub cancels the job before checkout because a runner wasn't available, select **Run workflow** on the tester workflow, select **feature/minecord-client-next**, and choose the alternate standard runner (`macos-26`, Apple silicon). Manual dispatch builds the current head of that branch and receives its own tester build number; confirm the source commit before using the artifact. Both runners are [standard and free for public repositories](https://docs.github.com/en/actions/reference/runners/github-hosted-runners#standard-github-hosted-runners-for-public-repositories). The job verifies the packaged binaries target physical ARM64 iOS on either host.

## Get and verify the exact test build

1. In **GitHub → ZEY-CAT/MineCord → Actions**, select **Standalone iPhone and iPad tester IPA** and a successful run for the intended commit. Download and extract the `minecord-ios-ipados-personal-tester-<run-number>-<attempt>` artifact. The outer GitHub Actions download is **not** the IPA. Use `MineCord-standalone-device-UNSIGNED.ipa` inside. It works as signing input for either device family.
2. Confirm the full commit SHA and tester build number in `MineCord-iOS-tester-build.txt` match the intended Actions run. Compare the IPA's SHA-256 with the included `.sha256` file **before** importing or signing it. Stop if they differ.

   From the extracted folder on Windows PowerShell:

   ```powershell
   $file = 'MineCord-standalone-device-UNSIGNED.ipa'
   $expected = ((Get-Content ".\$file.sha256" -Raw).Trim() -split '\s+')[0]
   if ((Get-FileHash ".\$file" -Algorithm SHA256).Hash.ToLowerInvariant() -cne $expected) {
       throw 'The IPA checksum does not match. Do not sign or install it.'
   }
   ```

   On macOS: `shasum -a 256 -c MineCord-standalone-device-UNSIGNED.ipa.sha256`.

## Personally sign and install with iLoader

- Use only the [official desktop iLoader](https://iloader.app/) if you accept its account-handling model. It is a third-party signing client and asks you to authenticate using your own Apple Account; never give an assistant, MineCord, or anyone else your password, verification codes, certificates, or pairing files. On Windows, the official iLoader download page currently lists iTunes as a prerequisite. Apple's [Xcode Personal Team route](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices) is the first-party alternative if you can use a Mac and prefer not to authenticate with a third-party app.
- Connect and unlock **your own device** over USB and approve its trust prompt if shown. In iLoader, select the connected iPhone or iPad and the option to install/import an IPA. Choose the verified extracted `.ipa`, not the Actions ZIP, checksum, or build text. Complete personal sign-in directly in the trusted tool when it asks; keep the signing identity and application identifier consistent on later installs. If it asks to revoke an existing certificate that another personal app uses, stop and review that impact rather than proceeding automatically.
- Complete Apple's [Developer Mode](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device) flow only if the device requires it and you want to enable it. If installation fails or signing is refused, stop and keep the exact non-sensitive error. This process does not disable entitlement, certificate, or device checks. Do not remove a working app to force an install: signing differently may create a separate app or prevent an in-place update.
- Repeat with the same process on your other device, if you want to test both. Apple's [free Personal Team provisioning](https://developer.apple.com/help/account/basics/about-your-developer-account/) is time-limited (profiles expire after seven days); refresh or re-sign through your normal signing setup. This workflow needs no paid Apple membership and does not use TestFlight, App Store enrollment, or unattended refresh.

## Device checks before anyone calls it verified

- **First launch:** On a physical iPhone and a physical iPad, launch the installed app after confirming each installed build matches the run. Check the sign-in screen and that iPad navigation lays out correctly in both orientations.
- **Browser sign-in:** Only exercise this against a backend that advertises standalone browser return support. Begin a test-account login, finish in the system browser, and tap **Open MineCord**. Verify it resumes the pending in-memory sign-in in the existing app, then verify cancellation doesn't log anyone in. Force-close MineCord during a second pending login; a cold return must not create a session or route the app to an OAuth URL. Don't capture callback URLs or query parameters.
- **Calls:** With a consenting test peer, test audio, video, camera switches, microphone/camera denial, and hang-up; record results separately for each family. The tester build enables experimental calling. Backend support and cross-device media still need real validation.
- **New-build notice:** The tester lane enables a daily check while open or returning to foreground, not a background installer. A notice can only appear if a separately authorized, public **prerelease** tagged `ios-test-<higher-build-number>` contains an uploaded asset named `MineCord-standalone-device-UNSIGNED.ipa`. Publishing that is not part of this workflow. A notice opens the release page; it never downloads, signs, or installs an app. Verify the prompted build is newer, that selecting the link opens the expected repo/tag, and that declining does not change the installed app. Manually verify the IPA again and repeat personal signing to update.
