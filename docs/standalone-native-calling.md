# Standalone native calling recovery

`MINECORD_PREVIEW_NATIVE_CALLS=true` opts a tester build into one-to-one
voice and video on Android, iOS, macOS, Windows and Linux. Preview builds
request microphone and, for video, camera access only when the caller starts
or the recipient accepts. Desktop and iOS hardware, permissions and
browser interoperability must be checked before release.

This recovery does not enable the earlier native group chooser or per-user
mesh. The server advertises socket-scoped `call_leave` for group calls only;
the requesting socket must itself be a call member. Existing clients retain
legacy `call_end` compatibility.

Native screen capture stays disabled. Windows' pinned flutter_webrtc 1.7.0
desktop capturer has no Windows Graphics Capture consent picker. macOS can
capture the default or main display instead of an unavailable requested
source, and its asynchronous startup failure is only logged. A returned
stream alone does not establish that capture started or honors the selected
source. Linux capture requires separate Wayland/X11 consent and capture
termination verification. For screen sharing use MineCord's `/app` in a
supported desktop browser, where a video call has a Share screen control
that opens the browser's source picker.
