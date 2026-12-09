# Standalone native calling recovery

`MINECORD_PREVIEW_NATIVE_CALLS=true` opts a tester build into one-to-one
voice and video on Android, iOS, macOS, Windows and Linux. Preview builds
request microphone and, for video, camera access only when the caller starts
or the recipient accepts. Desktop and iOS hardware, permissions and
browser interoperability must be checked before release.
Desktop and Android CI preview artifacts include this flag, so testers can
exercise calls directly after sign-in. Stable workflow defaults are unchanged.

The native group-call chooser only appears if the authenticated socket's
`ready` frame advertises `callLeaveSupported`. It starts with accepted friends
selected by the user, obtains camera/microphone permission once, and shares
that capture across one peer connection per admitted participant. Hang-up
releases the local capture and uses socket-scoped `call_leave`; other group
members remain in the call. Existing clients retain legacy `call_end`
compatibility. Older servers suppress group calling. This source has not been
tested on physical devices or against production.

## macOS native screen-sharing preview

The native call panel no longer sends users to a browser. Windows, Linux,
and mobile do not offer screen sharing yet.

On macOS 14 or later, opt a dedicated tester build in with both
`--dart-define=MINECORD_PREVIEW_NATIVE_CALLS=true` and
`--dart-define=MINECORD_PREVIEW_NATIVE_MACOS_SHARE=true`. The opt-in remains
off in ordinary native packages until an Xcode build and device checks pass.
A connected private video call, or a video group with no peer admission in
progress, can start sharing. Group membership changes stop a share rather than
sending a desktop to someone who was not present at selection. The
native [ScreenCaptureKit picker](https://developer.apple.com/documentation/screencapturekit/sccontentsharingpicker)
returns the exact display or window as an `SCContentFilter`. The bridge does
not enumerate sources or use `getDisplayMedia`. It starts a 720p-or-lower,
15 FPS video-only stream with the selected filter in the same WebRTC factory.
It does not send system audio. The controller attaches the display track only
after native startup and the first complete frame. The bridge keeps at most
one such frame locally and withholds all screen frames from WebRTC until every
intended sender has confirmed its replacement track. Any replacement failure
stops capture without publishing; the controller restores the previous camera.
The call control can cancel a pending picker or startup. Native start times
out after ten seconds; even an acknowledgement arriving after hang-up is
stopped. Cancellation, hang-up, and OS stop are independent of camera mute. No version is represented as device-verified.

Check a packaged macOS 14+ build on a window and a separate display: reject
and retry the chooser, stop in the macOS menu bar, hang up during selection
and capture, and test camera muted/unmuted on restoration. Use a remote peer
on a different client to verify which content is actually visible.

The pinned `flutter_webrtc` 1.7.0 macOS `FlutterRTCDesktopCapturer.m` and
`FlutterScreenCaptureKitCapturer.m` do not meet those requirements. The
[stream_webrtc_flutter 4.1.0 release archive](https://pub.dev/packages/stream_webrtc_flutter/versions/4.1.0)
(SHA-256 `0550ac06a93eb14d1578b3bb753cc9cf9ced3a76d687056de5e25545bf44c7fb`)
is a separate implementation reference, not an app dependency. Its
`system-picker` route uses the selected OS filter and acknowledges startup
success. It posts a native `screenSharingStopped(trackId)` event, but this
release's Dart library does not expose a consumer for that event. A port into
the existing plugin must add a track-correlated lifecycle event and prevent
a late selection from starting capture after call teardown. Do not swap
the WebRTC package globally solely to acquire the picker: its native WebRTC
binary and Android Maven requirements differ. Earlier macOS versions remain
browser-only.

Windows must use the
[Windows Graphics Capture picker](https://learn.microsoft.com/en-us/windows/apps/develop/media-authoring-processing/screen-capture)
and subscribe to [the chosen item's Closed event](https://learn.microsoft.com/en-us/uwp/api/windows.graphics.capture.graphicscaptureitem.closed).
Do not substitute an enumerated WebRTC desktop device, default monitor, or
programmatic capture without a picker. Keep Windows/Linux and mobile disabled
until their platform-specific providers and packaged builds pass equivalent
tests independently.

Require a signed-device acceptance test with visibly distinct chosen and
unchosen sources, remote proof of no frames before consent, cancellation and
source-loss, ending the call while the picker is open, OS stop versus app stop,
and a disabled camera staying disabled on restoration. Verify that no
display frame reaches another participant after cleanup.
