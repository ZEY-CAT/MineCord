# Message reports and private review

This first slice reports one already visible incoming message at a time, from a
direct chat or a server text channel. It is off unless the hosted service is
explicitly started with `MINECORD_MODERATION_ENABLED=true`. Do not enable the
production flag until the private reviewer and privacy notice are ready and the
deployment's database migration has been verified in isolation.

A member chooses a reason and can add up to 500 characters. The client sends
only the chat/message identifiers and those choices. The server checks current
visibility and takes its own copy of the selected message. It does not copy
other messages, expose the DM peer identifier in the queue, or return evidence
in the reporter's receipt. A per-account duplicate guard, a rolling hourly
intake cap, and a separate per-process attempt cap limit abuse.

The configured platform owner can open **Account settings → Review reports**
in the web app. No server role alone grants access to this queue. It is not a
conversation search tool. Pending evidence is restricted to the review queue,
marked no-store, and scrubbed when the case is resolved or after 30 days. The
minimal audit retains the action, internal account and report identifiers,
and time; it does not retain the evidence copy. Source messages still exist
under their normal retention rules.

**Mark reviewed** and **Dismiss report** close an intake case. Neither button
removes the source message. User/profile reports, group chat reports, scoped
server moderation, content removal, native review UI, and mute/block
persistence verification are not supplied by this change.

## Test without real accounts

Use a temporary SQLite database, test-only accounts and an explicit local test
owner. In the normal app, send a single incoming DM or channel message, report
it and visit the owner-only review queue. Verify an outsider cannot file a
report using the same identifiers, a regular member cannot read the queue,
and button success waits for the correct receipt. Restart the test server to
check the review state and intake rate limit. Use only synthetic data.
