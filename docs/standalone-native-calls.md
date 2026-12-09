# Standalone native calling preview

One-to-one audio and video calls in the Flutter client are **experimental and
Android-only**. They are disabled in ordinary preview packages. Build an opt-in
test APK from `apps/standalone`:

```sh
flutter pub get --enforce-lockfile
flutter build apk --debug --dart-define=MINECORD_PREVIEW_NATIVE_CALLS=true
```

Use an accepted friend's DM to start a voice or video call. Incoming calls
require explicit acceptance. Microphone and camera capture are requested only
after Start or Accept, and tracks are stopped when the call ends, on sign-out,
or if the connection is lost. The UI shows Connecting media until WebRTC
reports a connected transport and a remote audio track. Ringing or exchanging
SDP alone does not count as connected. Voice calls do not request a camera.

The app uses MineCord's authenticated ICE configuration and its existing
private-call WebSocket messages. It does not add another relay, embed a website,
or upload credentials to a third-party provisioning endpoint. This preview
does not provide group voice/video, screen sharing, lock-screen calling,
audio-route controls, ICE restart on network change, or call support on another
standalone OS. The native dependency is registered on package targets supported
by the plugin; their CI packages must pass even while calling UI is disabled.

## Verification gates

1. Run `flutter analyze --no-pub` and `flutter test --no-pub`. The loopback
   fixture exercises two signed-in WebSockets, request/acknowledgment matching,
   early ICE, browser-compatible offerer ordering, connection-state gating,
   mute/camera signaling, and teardown using simulated hardware. This is not
   proof of media playback.
2. Install the opt-in APK on two physical Android devices with synthetic test
   accounts on an isolated deployment first. Verify permission denial does not
   leave a ringing call or active capture. Check both voice directions, both
   video directions, mute/unmute, camera off/on, cancel, decline, remote hangup,
   sign-out, competing rings, and loss of Wi-Fi. Confirm Android privacy
   indicators turn off on end.
3. Test a supported browser peer in both caller roles and verify two-way audio
   and video on separate networks; require working TURN in a relay-only test
   environment. Do not use a real account's messages or credentials as test data.
4. Keep the flag disabled until on-device verification and package CI pass.

After a previously connected native media link drops, the native endpoint
restarts ICE only if it is that link's deterministic SDP offerer. It waits
briefly for transient outages to clear, uses fresh authenticated relay
credentials when available, and preserves the existing microphone and camera
tracks and their mute state. A recovery is scoped to one group peer; a member
who is still connected is not torn down. Recovery is best-effort and bounded
to two attempts per link lifetime. The answering endpoint waits for the
same offerer as normal. Physical network handover and TURN relay validation
are still required before treating recovery as release-verified.

Native peers isolate invalid, duplicate or late trickle candidates from SDP
failures. If a candidate includes an ICE username fragment, it is matched
against the accepted remote SDP; a bounded queue holds early candidates until
their generation is negotiated. A rejected candidate does not stop other
candidates, including TURN relays, from trying the same link. Credentials and
candidate data are not logged. This is routing robustness, not confirmation
that a real relay or cross-network call connected.
