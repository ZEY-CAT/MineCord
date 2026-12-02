# Verify the production TURN relay

Open the existing MineCord service in Render, then open **Logs** and search for `Metered TURN` after a test account signs in. Record only the stage, reason and HTTP status. In Metered’s **Developers** page, compare the app subdomain and account secret with the matching Render environment entries. Keep their values in the dashboards.

| Render result | Check |
| --- | --- |
| Credential creation returns 401 or 403 | Confirm the app subdomain and account secret belong together and that the account permits TURN REST credential creation. |
| Credential creation returns 404 | Confirm the Render app subdomain against the full Metered domain. |
| Request returns 429 | Check the provider’s limits and quota before retrying. |
| ICE lookup fails after credential creation | Check the new credential in the provider dashboard. Allow up to two minutes for propagation, then retry with the same test account. |
| Credential storage or internal failure | Check adjacent Render database errors and the app’s database health. |

## Prove relay traffic

1. On two devices, sign into MineCord using two accepted-friend test accounts. Use Wi-Fi on one device and cellular or a separate network on the other.
2. Wait two minutes after the first sign-in, then refresh each app. Start and accept a video call. Confirm speech and moving video both ways.
3. In a Chromium browser, open `chrome://webrtc-internals` before placing the call. Identify the active peer connection and its selected candidate pair. Require at least one candidate with type `relay` and increasing byte counts in both directions. A direct candidate pair or an ICE configuration containing a TURN URL does not prove relay traffic.
4. If the normal call chooses a direct route, end it. After signing in and before starting another call, run `void (rtcConfig.iceTransportPolicy = 'relay')` in the developer console of each test browser's MineCord tab. Repeat the call and verify the same selected-pair and media checks. Reload both tabs afterward to restore normal ICE policy. Keep candidate addresses, credentials, SDP, and diagnostic dumps private.
5. Repeat with video disabled, start and stop screen sharing in a video call, then briefly change one device’s network and check whether media recovers. Record the platform, media outcome and candidate type.
