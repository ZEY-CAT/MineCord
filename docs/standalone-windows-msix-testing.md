# Standalone Windows signed update fixture

The Flutter standalone ZIP still has **no installed updater**. The older
Tauri updater and its stable feed are a separate channel. Do not install
either package over the other.

This preview-only workflow exercises Windows' MSIX install and update APIs
without shipping a background updater. The owner can dispatch **Standalone
Windows MSIX updater smoke** on a reviewed commit, with the exact input
`RUN DISPOSABLE UPDATER TEST`. It is not authorized by a regular build,
does not use release credentials, and must never run on a personal PC.
The required MakeAppx/SignTool and AppX service are those supplied by the
Windows SDK/hosted Windows image.

The fixture packages the exact built Flutter app twice, at disposable
versions 90.0.0.0 and 90.0.1.0. It uses a fixture-only package family and a
temporary code-signing certificate, plus a separate, trusted HTTPS loopback
certificate. The package descriptor pins the expected identity, version,
publisher, architecture, URL, byte count, and SHA-256. Redirects are refused,
a different signer is rejected, and an unsigned or modified package must
not be registered. The test verifies that N remains intact after rejection
and that the authenticated, signed N+1 registers under the same Windows
package family with the expected payload. It removes the fixture registration
and throwaway certificates from the disposable job. It uploads no artifacts.

This is an **OS package registration test**, not a GUI first-launch or
restart test. It does not exercise user files, automatic rollback from a
correctly signed defective release, production WebView/account flows, or
App Installer availability. No App Installer on-launch/background update
settings are enabled because Windows can apply packaged desktop updates
without the expected in-app consent UI. Install/restart behavior and
explicit user consent still need real-device verification before a standalone
updater is advertised.

Local guard tests:

```sh
node --test tests/standalone-windows-msix-fixture.test.js
```

Before a public standalone update, choose and reserve the distinct production
package identity and publisher, configure an approved Windows-trusted signing
service, choose the authorized HTTPS feed, implement and verify the in-app
approval/handoff and restart behavior, and validate first install and update
on a disposable Windows device before publishing anything. A test certificate
and this loopback descriptor are not production trust.

## Production-shaped standalone release assets

The packaging tool can now prepare a **separate** release channel for
`ZEYCAT.MineCord.Standalone`. It does not enable updates for the beta ZIP,
the signed fixture, or the older Tauri/NSIS builds. It does not publish or
install anything. Production browser sign-in needs its own packaged protocol
activation check; the preview's opt-in registry helper is not included.

- Fix the production publisher to the exact Windows-trusted certificate
  subject at the first release. For later releases, keep the same subject and
  package identity, and pass the identity JSON from the previous successfully
  distributed standalone release. A certificate renewal may change the
  pinned signer hash but must not change the publisher identity.
- Use a stable standalone Flutter version of at least 1.0.0. The pre-release
  0.x preview is intentionally rejected. The script checks the version in
  `apps/standalone/pubspec.yaml` and transforms it to `MAJOR.MINOR.PATCH.0`
  for the Windows package. Each published package and descriptor must strictly
  increase. If rollback is ever necessary, issue a newly signed **higher**
  version containing the known-good code; do not enable downgrades.
- Build the exact approved commit in a clean, trusted GitHub-hosted Windows
  build for the official repository. Bring an independently provisioned
  Windows-trusted code-signing identity. The tool requires the approved SHA,
  exact publisher, public SHA-256 certificate pin, and a trusted RFC 3161
  timestamp service. No certificate, keys, credentials, paid subscription, or
  release workflow is provisioned by this tool.
- On a future reviewed, explicitly dispatched main-branch job, use the
  packaging script with the exact approved commit and version. Use
  `-FirstStandaloneRelease` only for the first publication; afterward use
  `-PreviousIdentity <path>` with the previously published identity asset.
  The command also requires the exact operator approval text
  `PREPARE SIGNED ASSETS ONLY`. It produces a signed `.msix`, checksum,
  `.appinstaller`, and identity record in its output folder. Signing,
  timestamp verification, package identity, and the exact signer are all
  checked before returning those assets.

Wait for an approved release before posting the assets to GitHub. The stable
App Installer URL is
`https://github.com/ZEY-CAT/MineCord/releases/latest/download/MineCord-Standalone-Windows-x64.appinstaller`.
It refers to the versioned MSIX asset at
`https://github.com/ZEY-CAT/MineCord/releases/download/v<version>/MineCord-Standalone-Windows-x64-<version>.msix`.
Publish the pair with the identity and checksum; **every release that becomes
GitHub's latest must retain the stable App Installer asset**. If a release
has no new standalone package, do not make it latest without carrying the
still-current descriptor forward. Verify both direct downloads, including
their completion after GitHub's HTTPS redirects, before sharing the
installer. Do not point installed apps at a mutable versioned package.

Users download and open the `.appinstaller` file once in Windows App
Installer. The initial package trust is provided by the publicly trusted
signature, not a new certificate imported by the user. The OS is configured
to check at app launch and apply newer signed updates without blocking
startup; it does not use a custom service or alter privileges. Device
policy can still disallow sideloading. Merely installing an MSIX directly
or extracting the ZIP does not enroll it in this feed.

Readiness remains conditional on testing first install from the descriptor,
app launch, automatic N → N+1 update and next-launch version on an eligible
clean Windows device. The existing local-loopback test separately checks
Windows package registration and rejects tampering; it does not prove
App Installer channel enrollment or a real GitHub update. Start there,
then exercise two successive authorized versions in a nonpublic staging
channel before activating the stable release. Nothing in these tools
makes the stable URL live by itself.
