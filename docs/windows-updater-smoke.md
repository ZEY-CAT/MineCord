# Windows updater smoke test (disposable CI only)

Use this before a real **Tauri NSIS** release. It does not test the Flutter standalone ZIP, which has no installed updater. It is not an installer for a personal PC and
does not use any MineCord service, database, production key, stable tag, feed,
or release. The script refuses a non-GitHub-hosted Windows environment.

## Prerequisites

- A fresh **GitHub-hosted Windows x64** runner with Node 24, Git, Windows
  PowerShell, MSVC/Rust toolchain, and the Edge WebView2 runtime.
- Tauri's **tauri-driver** and a matching **msedgedriver.exe**. Use the
  [official Tauri Windows WebDriver guidance](https://v2.tauri.app/develop/tests/webdriver/ci/).
- An interactive Windows desktop that permits WebView2 and the fixture's
  per-user NSIS install. Do not pass repository signing secrets to this job.
- The desired Git commit checked out, with the harness committed in the
  checkout. The harness copies `HEAD` with Git archive; uncommitted changes
  are intentionally excluded.

Dispatch **Signed Tauri Windows updater smoke** on the candidate commit, or run this in the same disposable job as a PowerShell step (not locally):

```powershell
./scripts/test-windows-updater-e2e.ps1 -EdgeDriver "<absolute path to msedgedriver.exe>"
```

The runner builds two copies of the committed app at synthetic versions
`9.0.0` and `9.0.1` using a disposable bundle ID, executable name, signer, TLS
certificate, and HTTPS loopback origin. The trust certificate is removed on
exit; GitHub discards the runner. Only version N is manually installed.
WebDriver confirms that merely offering N+1 does not download or replace the
installed executable. The first **Install and restart** receives tampered
bytes with the real signature and must fail, leaving the same executable and
process running. A retry receives the original signed bytes. The pass gate
requires the N+1 executable hash and an updated, restarted process. A timeout is a failure, not a
passed or skipped upgrade.

The fixture page is intentionally limited to updater UI; it does not test
account login, production feed publishing, production Authenticode, or any
physical user's Windows installation. Local cross-platform tests cover
configuration and feed safety. To also generate and cryptographically verify
a disposable Tauri signature on a synthetic file, opt in to the extra test:

```sh
TAURI_FIXTURE_CLI="$PWD/node_modules/@tauri-apps/cli/tauri.js" \
  node --test tests/updater-e2e-fixture.test.js
```

## What this does not unblock automatically

An installed Tauri preview may still receive `404` from the stable feed until
a deliberate release publishes a matching signed manifest and a newer package.
Do not treat this fixture as permission to publish that feed, overwrite the
Flutter preview, or uninstall an older version. A signed updater rejection
must leave the existing app intact; this fixture does not prove automatic
rollback after a correctly signed but defective application is installed.
