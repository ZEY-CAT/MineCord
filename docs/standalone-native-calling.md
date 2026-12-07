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
