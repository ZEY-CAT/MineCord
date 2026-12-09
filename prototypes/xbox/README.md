# MineCord for Xbox: native development source

This is the first Xbox UWP slice, not the Windows Flutter binary, a web wrapper,
a retail-ready app, or a tested console package. It uses native XAML controls with
directional focus, system text input, plain-text chat, and the existing MineCord
HTTPS/WebSocket protocols. Supported source paths are MineCord username/password
sign-in, accepted friends and existing DM conversations, existing group chats, server text channels,
history on selection or refresh, confirmed sends, and sign-out. Suspend clears
the local session and chat rather than leaving private content on a shared display.
It does not persist credentials or claim remote revocation on suspend.

Select a conversation, use **Type** to focus the native message editor and
request the [system input pane](https://learn.microsoft.com/en-us/uwp/api/windows.ui.viewmanagement.inputpane),
then use **Send** separately. Pane dismissal is not a send. If the system keeps
a hardware keyboard active, the focused editor still accepts typing. Focus
returns to Type only while the same conversation and its draft still have focus.
On an authorized Xbox, also verify that opening/closing the pane without a
hardware keyboard preserves the draft, and that switching rooms or suspending
while the pane is open does not restore obsolete focus or text.

No Xbox/social APIs, calling, background microphone, push notifications, OAuth,
friend management, creating or managing groups, activity sharing, or retail update path is wired
here yet. There are no Eaglercraft controls or game code. An Xbox-compatible
Microsoft sign-in for MineCord is separate from permission to access Xbox activity.

## Build and verify

Use current Visual Studio for Windows with the Universal Windows Platform
development workload, UWP C# tools and Windows SDK 10.0.22621.0. From a Visual
Studio Developer Command Prompt, compile the local x64 project without signing or
producing a Store upload:

```powershell
msbuild prototypes\xbox\MineCord.Xbox.csproj /restore /t:Build /p:Configuration=Debug /p:Platform=x64 /p:GenerateAppxPackageOnBuild=false /p:AppxPackageSigningEnabled=false
```

Before device testing, review the [official development environment setup](https://learn.microsoft.com/en-us/windows/uwp/xbox-apps/development-environment-setup)
and use an already authorized Xbox in Developer Mode. Test on Xbox One-family and
Series S/X separately. On hardware, check D-pad navigation, focus after keyboard
dismissal, Narrator announcements, TV-safe text, successful and rejected sends,
cross-network reconnect, and that suspend/resume never exposes the former
session. Treat protocol tests on a workstation as separate evidence from XAML
compilation, AppX/MSIX packaging, console installation, and certification.

Microsoft documents [non-game UWP app submissions for Xbox](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/upload-app-packages).
The project has an Xbox-only package/device-family declaration, a temporary
unsigned identity, and only the Internet-client capability. A retail submission
needs an eligible publisher, assigned Partner Center identity, device testing and
certification. Do not submit, agree to terms, enroll/pay, or publish through this
source tree. Prefer store-managed updates if approved. Store signing cannot sign
arbitrary GitHub downloads.

To run the transport smoke test on Linux or Windows with Node 24+, .NET 8 SDK and
the base repository dependencies installed:

```text
node prototypes/xbox/tests/run-loopback.mjs
```

It starts the checked-in MineCord server on a random loopback port with a temporary
SQLite database with four fixture accounts. It checks server-enforced access,
confirms that another account can read acknowledged DM, group and channel sends,
and checks that a non-member cannot see or write to a private group. Existing accounts and server
configuration are not used.
