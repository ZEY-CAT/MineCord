# Standalone native calling recovery

`MINECORD_PREVIEW_NATIVE_CALLS=true` opts a tester build into one-to-one
voice and video on Android, iOS, macOS, Windows and Linux. Preview builds
request microphone and, for video, camera access only when the caller starts
or the recipient accepts. Desktop and iOS hardware, permissions and
browser interoperability must be checked before release.

The native group-call chooser only appears if the authenticated socket's
`ready` frame advertises `callLeaveSupported`. It starts with accepted friends
selected by the user, obtains camera/microphone permission once, and shares
that capture across one peer connection per admitted participant. Hang-up
releases the local capture and uses socket-scoped `call_leave`; other group
members remain in the call. Existing clients retain legacy `call_end`
compatibility. Older servers suppress group calling. This source has not been
tested on physical devices or against production.

Native screen capture stays disabled. Windows' pinned flutter_webrtc 1.7.0
desktop capturer has no Windows Graphics Capture consent picker. macOS can
capture the default or main display instead of an unavailable requested
source, and its asynchronous startup failure is only logged. A returned
stream alone does not establish that capture started or honors the selected
source. Linux capture requires separate Wayland/X11 consent and capture
termination verification. For screen sharing use MineCord's `/app` in a
supported desktop browser, where a video call has a Share screen control
that opens the browser's source picker.

During an admitted desktop native video call, **Screen sharing options**
explains how to leave the installed call and start a new video call in a
desktop browser. Windows and macOS offer **Open web app** and **Copy link**;
Linux offers **Copy link**. Both actions target the canonical
`https://minecord-8vg2.onrender.com/app` URL with no auth token, query, or
call identifier. Opening or copying the link does not hang up, transfer,
or rejoin the native call. Screen capture is initiated separately using
**Share screen** in the browser, and the browser asks what to share.

## Native screen-sharing implementation gate

The app's tested `NativeScreenShareController` is a sender-lifecycle seam, not
a native capture implementation. No platform provider is registered. Its
default capability is false; nothing calls the pinned WebRTC display
capture APIs. A future provider must return an opaque receipt from an explicit
OS picker, then separately acknowledge that the exact selection started.
The track is not attached before both conditions are met. Cancellation,
wrong selection, or a stopped source never attaches a display track; stop
releases display frames before restoring the previous camera (or dropping
outbound video if restoration fails).

**First target: macOS 14 or newer.** Use Apple's
[SCContentSharingPicker](https://developer.apple.com/documentation/screencapturekit/sccontentsharingpicker)
and its [selection observer](https://developer.apple.com/documentation/screencapturekit/sccontentsharingpickerobserver).
Feed the selected `SCContentFilter` directly into the stream; do not translate it
back into a name/display number, re-enumerate a replacement, or fall back to
the main monitor. Acknowledge startup only on successful completion and
forward [SCStreamDelegate stop/error](https://developer.apple.com/documentation/screencapturekit/scstreamdelegate)
to the specific active track. Disable system audio in the capture session.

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
