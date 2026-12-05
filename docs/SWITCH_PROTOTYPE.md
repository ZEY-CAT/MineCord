# MineCord console web prototype

A browser prototype for testing a controller-first layout while MineCord waits for official Nintendo SDK access. This is not a Switch or Switch 2 binary, an emulator, or a supported installation path. It does not implement or simulate Nintendo identities, system services or signing.

## Run and test

Use Node.js 24. Install the existing dependencies with `npm ci`. Use `npm start` in an isolated development checkout, with a dedicated local `MINECORD_DATA_DIR` and without any production credentials, then go to `http://localhost:3000/switch/` (or use the configured port). Build with `node scripts/build-web.js`. Run `node --test 'tests/switch-*.test.js'` for focused tests and `npm test` for regressions. The preview is kept on `dev/minecord-switch-prototype`. CI's artifact contains just the static preview, and requires a same-origin MineCord service. There is no eShop upload or native console build job.

Use the arrow keys or a standard-mapped browser gamepad; Activate and Back follow the browser's standard mapping. Handheld and docked modes are preview profiles, not automatic console hardware detection. Non-password prompts have a controller-accessible on-screen keyboard. Password fields use the browser's normal secure input; a future native implementation must use the official secure entry mechanism.

The browser preview uses the existing same-origin session cookies, API and authenticated chat transport, and does not store credentials, reuse production data locally, or introduce a new database. Sign in with a disposable local MineCord account to try friends, DMs, existing group conversations, joined text channels, unread/in-app notifications, pets, profile links, virtual Shop and inventory, and explicit manual Switch presence. When the browser restores the preview after leaving it or going offline, live chat reconnects only when the page is visible and online. You can also use the controller to activate **Reconnect** in the header. The open conversation refreshes after MineCord verifies that the same account is signed in; its unfinished draft remains in memory and is never sent automatically. A full reload or account change clears in-memory drafts. There is a local controller-compatible two-player board game. Existing networked mini-games and native console integrations are not yet supported here. OAuth runs through MineCord's web flow; return to /switch/ after completion. No Nintendo account linking is claimed and no Eaglercraft integration is included.

## Platform boundaries

- Switch (original): Nintendo describes a separate [Switch Access Request](https://developer.nintendo.com/register).
- Switch 2: Nintendo's [official development access notice](https://developer.nintendo.com/home/developing-for-switch2) said requests were not being accepted when checked on December 5, 2026. Recheck before applying.
- Nintendo describes [GameChat](https://en-americas-support.nintendo.com/app/answers/detail/a_id/68390/~/gamechat-guide-and-faq) as a Switch 2 system feature. That is not documentation of an app API. Do not ship or promise microphone/call access, automatic game activity, background notifications or system keyboards before Nintendo verifies the relevant interfaces and policies for this project.
- Ask Nintendo whether third-party social companion apps qualify and whether private download codes are allowed without a public listing for this application. No entitlement or distribution support is assumed.
- Production web, desktop and mobile artifacts use their existing routes. No native update or release is published by the console branch.
