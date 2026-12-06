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
