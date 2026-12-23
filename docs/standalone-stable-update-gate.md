# Standalone stable update gate

Run this fail-closed preflight from the reviewed release tooling before
promoting **any** standalone stable update feed. It reads but does not publish
files, change installed apps, take control of signing keys, or test devices.
It authenticates independent platform reviewers' statements about native
signatures and installed updates; it does not independently execute those
native verifications. Do not give preview CI access to stable reviewer keys,
the protected pin configuration, or stable publishing permissions.

```sh
node scripts/verify-standalone-stable-release.js \
  "$APPROVED_SOURCE_COMMIT" "$APPROVED_STABLE_VERSION" \
  /private/staged-stable /private/evidence /protected/reviewer-spki-pins.json
```

Inputs must come from a protected release coordinator, not from the staged
candidate or a prerelease. The command requires the commit's exact stable
Flutter version (minimum 1.0.0, tag `v<VERSION>`), rejects unexpected staged
files, and compares the exact required paths to attested SHA-256 digests.
See `requirements(version)` in the script for the precise paths and check
names. The stage is a fresh publication subset, **not** an entire GitHub
Release, website, or an APT repository mirror: copy only the checked files
into the relevant release channel, preserving historical immutable packages
and APT by-hash objects. Coordinate the full website deployment separately;
this gate covers the staged PWA update entry points, not its entire app.
Serve package files and content-addressed indexes before exposing pointers.
The Windows descriptor must also match the canonical generator byte-for-byte, including the version-specific MSIX URL, stable feed URL, and nonblocking on-launch update policy; even matching signed reviewer receipts cannot override this check. This does not authenticate the package publisher independently of Windows native verification.
Recheck exact staging digests at the point of promotion; do not overwrite
verified files or reuse approvals after changing a byte.

Use one `<platform>.pub.pem`, `<platform>.json` and raw 64-byte
`<platform>.sig` per Windows, Android, macOS, Linux and web reviewer. The pin
file contains exactly those five lowercase names and their approved Ed25519
public-key SPKI DER SHA-256 values in lowercase hex. Each platform must use a
distinct reviewer key; the gate rejects a shared key even if all receipts
otherwise verify. Distinct keys do not replace separate control. Keep the pin
file outside staging;
the local public keys in evidence are trustworthy only when pinned. Review
each signer through the protected release procedure. A receipt is compact JSON
(with a single final LF) with exactly the following keys:

- `schema`: 1; `repository`: `ZEY-CAT/MineCord`; `channel`: `standalone-stable`
- `platform`: the matching lowercase platform; `commit`: exact full source
  commit; `tag`: exact `v<VERSION>`
- `checks`: the exact required check IDs with each value `"pass"`, supplied
  only after reviewing actual evidence for those bytes
- `artifacts`: the exact platform-relative paths mapped to lowercase SHA-256
  hex of each file. APT additionally checks that both current by-hash index
  URLs exist and match the signed-receipt index bytes.

Sign the exact receipt bytes using the separately controlled pre-provisioned
reviewer key. Reviewer keys are **not** APK, Catalog, MSIX, Sparkle, Apple code
or APT signing keys. Protect the underlying platform reports separately. Never
substitute synthetic signatures or a preview-device report for stable proof.

## What still needs real proof

| Channel | Before stable activation |
| --- | --- |
| Windows | Trust-chain and timestamp on the stable x64 MSIX, exact established identity/publisher, immutable versioned payload, and genuine installed App Installer upgrade and tamper rejection. No ZIP or legacy Tauri substitution. |
| Android | Protected stable APK signer and independent pinned catalog signer, the version/code/hash verifier, and a same-signer real-device update with OS consent plus tamper rejection. |
| macOS | Developer ID, notarization and approved Sparkle signatures, plus successful installed Intel and Apple Silicon upgrades and tamper rejection. |
| Linux | Approved APT key and authenticated index coverage, active APT host and a real Ubuntu 24.04 amd64 timer upgrade restricted to MineCord, plus tamper rejection. |
| Web / iPhone / iPad | Installed PWA restarts safely into new assets after update, and real iPhone/iPad Safari review. Public Apple mobile remains web only; the tester IPA is never staged here. |

A positive result does not publish, attest that the public origin is reachable,
or bypass separate authorization and the post-promotion availability check.
The existing preview workflows and portable downloads are unaffected.
