# Nintendo native acceptance matrix

The SDK-independent MineCord work can be tested on a workstation now. The public
`prototypes/switch` harness exercises browser controller/navigation behavior and
makes no statement about hardware support. The native port must supply its own
official Nintendo platform adapters; do not bundle the website or label the web
prototype as a build.

1. Run `node --test tests/switch-prototype.test.js` before porting. Preserve
   directional movement, select/back semantics, focus after sign-out or disconnect,
   and no unsupported Eaglercraft launch/pair/install/configuration surface.
2. Use MineCord's existing auth, privacy and chat contracts. The portable
   cross-account loopback fixture can be run via
   `node prototypes/xbox/tests/run-loopback.mjs`; it verifies auth, account
   boundaries and server-confirmed messages, not a Nintendo SDK bridge.
3. For an approved Switch test build, record separate passes for a docked unit,
   a handheld unit including Lite controls, and a detachable/controller
   reconnection case on eligible hardware. Test TV-safe margins, text scale,
   official keyboard compose/cancel and focus restoration, suspend/resume,
   network transitions and chat delivery with dedicated test accounts.
4. Validate Switch 2 as a separate native target. Do not turn results from Switch
   hardware or desktop browsers into Switch 2 compatibility claims.
5. Keep Nintendo Account, game activity, invites, calling, notifications,
   and store updates unavailable until Nintendo supplies and authorizes relevant
   interfaces. Do not assume Nintendo's own account, friends, or GameChat features
   are third-party SDK APIs. Friends-only presence may be displayed only from
   authorized, consented, server-filtered data. No Eaglercraft integration on
   either family; no proprietary SDK code, samples, secrets, or headers in Git.

**Gates:** An eligible authorized person must establish the [separate Switch
development-access approval](https://developer.nintendo.com/register) and review
the [developer/publishing process](https://developer.nintendo.com/the-process)
before SDK access, development hardware procurement, store preparation or
submission. The [Switch 2 access notice](https://developer.nintendo.com/home/developing-for-switch2)
currently says new access requests are not accepted. Do not make purchases or
accept agreements. Review app eligibility and GPLv3 redistribution obligations
with the authorized owner/guardian before any console publication.
