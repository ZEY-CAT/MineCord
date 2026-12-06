# Installed MineCord browser sign-in

The Android, iPhone, iPad and Mac standalone apps use the default browser for
Google, Microsoft or GitHub sign-in. They only show the browser options when the
MineCord service reports compatibility. The existing hosted service is not changed by an app
build, and password sign-in remains available. The copy option copies the
authorization start link, not the app return link or the code verifier. Open
it on the same device while MineCord remains running. Do not share the link.

## End-to-end check

Use an isolated backend with a test identity provider and an Android test
device or emulator. The Node OAuth tests already use a fake provider.
Start the provider from **Sign in from browser**. On the return page tap
**Open MineCord** and confirm the existing app opens into the right account.
Repeat via **Copy sign-in link**, then check cancellation and an expired return.
Sign out and confirm the app no longer loads the account.

Also install the legacy client separately. Its browser login must keep returning
to `minecord://oauth` and modern Android returns must use only
`com.onrender.minecord-8vg2://oauth`. A return delivered to an app that did
not start that request, replayed after completion, or sent after the browser
attempt is cleared must not sign in. The handoff is bound to an in-memory PKCE
verifier; closing the app means starting again.

No real account is required by the automated transport tests. Physical/browser callback behavior, iOS/macOS packaging, and real provider
sign-in require separate verification before a stable release.
