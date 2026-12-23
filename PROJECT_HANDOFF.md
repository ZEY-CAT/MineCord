# MineCord project handoff

Original snapshot: December 21, 2026; review reference update: December 23, 2026. Repository: [ZEY-CAT/MineCord](https://github.com/ZEY-CAT/MineCord). Live web client: [MineCord /app](https://minecord-8vg2.onrender.com/app). This document is for authorized maintainers and contains no credentials or production records. Branch heads can move; check before acting.

## Winter 2026 and updater checkpoint (December 23)

Two integrated, locally tested review candidates follow the December 23 baseline. Do not confuse these with the earlier pre-Winter preview packages or the live deployment.

| Review branch | Exact commit | Tests and scope |
| --- | --- | --- |
| `feature/minecord-winter-2026-web` | `b89625bfa3a023bf35613e077fe63641db627e47` | 447/447 web tests passed, no failures or skips; Chromium exercised real `/app` interactions; 82-file build passed. Winter event, theme/snowfall options, free scarf/charm private preferences for all nine web pets, seasonal quest activity windows and durable receipt recovery. No real seasonal reward configuration or moderation activation. |
| `feature/minecord-winter-2026-native` | `fe3a692d49e0278879f183c101706c111906df40` | 202/202 Flutter tests, analyzer clean, 14/14 Windows update gate tests. Device-local Classic/Frost/Evergreen themes plus optional snowfall respecting motion/performance/background. Stricter Windows App Installer checks and iOS notice withdrawal/recheck. No signed production feed or physical upgrade claims. |

The native candidate descends from `c5a685703f2733dfee585ce0e42f9f382da64aba`; if it is the selected `feature/minecord-client-next` head, inspect the Actions results for exact SHA and artifact expiry, not older builds. The hosted candidate descends from `3f4a75e92cc34d6757e612caf44795965f36666f`. Preserve `minecord-supabase` on its independently verified authorized deployment until a separately authorized deployment passes relevant checks. Keep user data protected. All partner, store, SDK, signing and budget restrictions still apply.

## December 23 preservation checkpoint

The following ordinary feature-branch pushes were verified against GitHub today. These are review heads, not a merged release. The production deployment branch is still `c5dafa9c080324dcc4d92e66bf5a93adad26b8f3`. No production database, release, store submission, or partner configuration changed. Render health confirmed the original live commit.

| Remote review branch | Exact commit | Verified scope |
| --- | --- | --- |
| `feature/minecord-order006-web` | `0e26fb17924a465b64ac4e153fcb83fa7c2d8d52` | Keyboard timeline and official provider links, not provider playback. |
| `feature/minecord-order007-call-recovery` | `06719bc90f1e900bd468c65ffa7f5da4971b815a` | Web call-state recovery. |
| `feature/minecord-order007-winter-web` | `d4fb78d234ecad7671cccf7a2bfd0d9b2731063a` | Local Winter Welcome and snowfall. |
| `feature/minecord-client-next` | `c5a685703f2733dfee585ce0e42f9f382da64aba` | Native preview head; 197/197 Flutter tests and analyzer passed. CI runs 51424648374 and 51424648280 started; earlier 087a20e artifacts are separate. |
| `feature/minecord-dec23-communication` | `6a00b53a9dc372654200a9ca3acf06d0825845e3` | Group/server departure propagation, voice peer eviction, late microphone capture cleanup; 441/441 tests across the full suite and separate Chrome runs passed. |
| `feature/minecord-dec23-games` | `89cbbd7931f1f72ea077e0325a791479d237ebb4` | Actual browser Games tab layout and missed multiplayer snapshots on reconnect; keeps optional game refresh separate from chat-ready. Real HTTP/WS, chat and Chrome interaction tests passed. |
| `feature/minecord-dec23-moderation` | `6684258bccff7d280e493d6873c79646fcff0487` | Prevents delegated moderators adjudicating their own reports. Based on Order 004, not the hosted Player baseline. 447 passed, four optional tests skipped; three Chromium tests passed separately. Isolated PostgreSQL remains unverified for this change. Keep disabled in production. |
| `feature/minecord-dec23-native` | `c5a685703f2733dfee585ce0e42f9f382da64aba` | Windows tray settings refresh after overlapping resume; 197/197 Flutter tests and analyzer passed; physical runtime unverified. |
| `feature/minecord-dec23-player` | `1397358661bfff0fa573ee55f758784845fc332a` | System media seek/position and stale callbacks for local playback. 438/438 including Chromium and web build passed; no provider streaming. |
| `feature/minecord-dec23-winter` | `a255815caccd10f6709bfa484ec637577af66cbd` | Winter event page via Welcome and Settings, local preferences and accessibility; 437/437 including actual Chrome interaction and build passed. No account rewards. |
| `feature/minecord-dec23-hosted-integrated` | `3f4a75e92cc34d6757e612caf44795965f36666f` | Combined Player, timeline, call, Winter and Games fixes; 444/444 full regression tests passed, zero skips/failures, including Chromium; web build passed (82 files). Moderation and separate quest fix excluded. |
| `feature/minecord-dec23-quests` | `1aa31cf5de141671fe139bd5a11be321266e373e` | Web Quests reconciles missing credit receipts against server state, prevents repeat attempts and clears private quest data on logout. 16 focused HTTP/WS and actual Chrome tests passed. Rewards policy unchanged. |

The integrated web candidate and latest native candidate have complete local regression results; moderation and quest review branches remain separate. The older 087a20e preview matrix passed for Windows, universal macOS, Linux and Android (including APK install/first-launch check in CI); downloads expire December 30, 2026, and do not include the c5a6857 tray fix. Check Actions for newer packages and their expiry; do not claim fresh downloads until the associated jobs and artifacts are verified. Console prototypes remain safely recoverable from the recovery ZIP; GitHub refused the three archival pushes because their historical workflows require additional workflow authorization. Do not bypass that restriction. Keep Xbox and Nintendo prototypes separate from live app; no official console SDK or device approval claimed.

The reference table below is the **December 21 historical snapshot**; supersede its branch and push-status statements with the December 23 checkpoint above. Keep the ZIP for any branches not yet on GitHub.

## Verified GitHub reference points

| Branch | Commit | Meaning |
| --- | --- | --- |
| `minecord-supabase` | `c5dafa9c080324dcc4d92e66bf5a93adad26b8f3` | Hosted baseline with local-file Player. |
| `feature/minecord-hosted-order005` | `ff98918d650c2b29d747e76e17f9ce1264e19dab` | Earlier hosted feature work; not a bulk production merge candidate. |
| `feature/minecord-client-next` | `195e6a4d67bc57d2e17804aa457470e015e29111` | Remote standalone preview baseline. |
| `feature/winter-update-2026` | `195e6a4d67bc57d2e17804aa457470e015e29111` | Same native baseline, not a winter-only web change. Leave intact. |
| `minecord-cloud-migration` | `80db0eadd00ebf146829635e8653c06970e3046e` | Existing development branch; not the hosted deployment target. |

**Unpushed work:** Order 006 web candidate `0e26fb17924a465b64ac4e153fcb83fa7c2d8d52` is preserved as a thin Git bundle based on hosted `c5dafa9`. It adds official music-site shortcuts (not streaming), keyboard timeline navigation and Jump to latest. Its recorded integrated result is 438 passing tests. The last authorized push did not complete because GitHub device approval expired; do not assume that candidate is live. Native Order 005 candidate `087a20ea2cb741d72efc6fa10a63fc0bed79579e` and moderation candidates are separate; their bundles are included in the project-only recovery pack. Never reconstruct unpublished work by assuming branches match. Obtain each candidate's full SHA from its bundle with `git bundle list-heads`; verify prerequisites with `git bundle verify` before importing a branch. Use ordinary non-force pushes.

## Order 007 review candidates

| Candidate | Exact commit | Notes |
| --- | --- | --- |
| Winter web | `d4fb78d234ecad7671cccf7a2bfd0d9b2731063a` | Suggested ref `feature/minecord-order007-winter-web`; safe browser-local welcome themes and opt-in snowfall, not live. |
| Call recovery web | `06719bc90f1e900bd468c65ffa7f5da4971b815a` | Suggested ref `feature/minecord-order007-call-recovery`; recovered transport clears stale failure, no actual media/TURN claim. |
| Handoff and adapter foundation | `01d3bdf700b326207d4c846a7305c62b1cbbbb37` | Parent of this documentation update; suggested ref `feature/minecord-order007-handoff`. |
| Moderation Order 004 hosted | `4518b25925319bccaf69e3e104e6032f26bae1fe` | Archived only; do not deploy wholesale or enable moderation without targeted verification. |
| Moderation Order 004 native | `7b1a72a9851cfcb0d6a58b10253b8195b8de59ac` | Archived only; earlier native package does not include it. |

These are separate reviews. Web Winter and call work share app shell/cache version surfaces with Order 006; don't merge their cache revisions blindly. If integrating, assign one new cache version and test the final shell/update, Player, calls and Winter behavior together before asking for production authorization. Source pack files `SOURCE-REFS.txt` and `SOURCE-SHA256SUMS.txt` identify exact heads and bytes.

## Architecture and development

- `public/`: hosted web UI, Player, service worker, pairing, pets and WebRTC client. `/app` uses `public/index.html`; the landing and download pages are separate.
- `server/server.js`: Express HTTP, WebSocket signaling and authenticated APIs. `server/database.js` owns relational persistence with Node SQLite for local/fresh test data and a PostgreSQL adapter for Supabase. Schema includes users, OAuth identities and sessions, friendship, server/channel membership, conversations/messages, activity, game accounts and shop records. WebRTC media/signaling validation are separate; connecting does not prove media arrived.
- `desktop/`, `src-tauri/`: legacy Electron/Tauri packaging and bridges. Genuine Flutter standalone work is on the native preview branch; do not substitute a primary WebView. Inspect that branch's pinned Flutter SDK, workflow inputs and platform tooling rather than building Flutter from the hosted branch.
- `browser-extension/`: Eaglercraft connector source. Eaglercraft controls only on allowed desktop web/Windows/macOS/Linux; no assets or client distribution without license clearance. Java Client remains deferred. Keep official logo, analytics consent and approved platform boundaries.

Use Node 24+, npm and a lockfile checkout. Use the following in a new Bash checkout with no production `.env`; dependencies may need host native build tools for canvas if no prebuilt binary is available.

```sh
git clone --branch minecord-supabase https://github.com/ZEY-CAT/MineCord.git
cd MineCord
git switch -c feature/short-name
npm ci
npm test
npm run build
scratch="$(mktemp -d)"
MINECORD_DATA_DIR="$scratch" DATABASE_URL="$scratch/local.sqlite" HOST=127.0.0.1 PORT=3000 APP_URL=http://127.0.0.1:3000 npm start
```

Open `http://127.0.0.1:3000/app`. Use synthetic accounts only; never copy a production DB into a workspace. Check HTTP, browser and WebSocket behavior in addition to isolated tests. Run Chromium UI tests with Chromium installed and check output for explicit skips. PostgreSQL compatibility uses a separate throwaway PostgreSQL service, not Supabase production. Hosted build output is ignored `dist/web`.

### Configuration names only

See `.env.example` for checked-in definitions. Core names: `PORT`, `HOST`, `APP_URL`, `DATABASE_URL`, `MINECORD_DATA_DIR`, `MINECORD_POSTGRES_CA_FILE`, `MINECORD_LEGACY_DATA_FILE`, `APP_OWNER_USER_ID`. OAuth: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`, `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_CALLBACK_URL`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_CALLBACK_URL`, `OAUTH_ALLOWED_ORIGINS`. Calls: `STUN_URL`, `TURN_URL`, `TURN_SHARED_SECRET`, `METERED_APP_NAME`, `METERED_SECRET_KEY`, `MAX_CALL_PARTICIPANTS`, `CALL_RING_TIMEOUT_MS`. Features/private files: `MINECORD_QUESTS_FILE`, `MINECORD_QUEST_REWARDS_MODE`, `MINECORD_TRUSTED_CONTACTS_FILE`, `MINECORD_NITRO_FREE_FILE`, `MINECORD_DEV_LOGINS_PATH`. Do not assume optional services are configured or purchase any. Never include values, keys, .env files, runtime databases, data dumps, signing files or `server/data.json` in changes or artifacts. Do not inspect or restore the protected legacy data. See `AGENTS.md`.

## Preview, deploy and recovery

- Use repository GitHub Issues for scoped work, without personal data. One branch/PR per feature. GitHub.dev can edit/commit without downloads but cannot run builds; use local tools or standard public-repo Actions runners. Do not use paid runners, expose secrets to PRs, or give a contributor deployments or production access just for editing.
- Select the exact native ref in the relevant preview workflow; review release/signing inputs and keep them off unless separately authorized. Windows needs the official host toolchain; macOS Intel/Apple Silicon and iOS require macOS/Xcode; Linux needs its build tools and desktop libs; Android needs SDK/NDK/JDK. Confirm each job's actual architecture and exact artifact pair. Do not call unsigned personal-test builds released or verified on real devices. The native Dec 10 preview artifacts expired; never reuse those links. The [Dec 6 historical prerelease](https://github.com/ZEY-CAT/MineCord/releases/tag/standalone-preview-20261206.3) has checksum-verified Windows, macOS universal, Linux and Android fallback downloads, with no posted expiry; it is not the latest source or an Order 007 build. Copy useful, verified files offline because GitHub Actions artifacts expire; record SHA-256, UTC expiry and platform. Use the free web/PWA route for ordinary iPhone/iPad access; personal signing is manual for tester IPAs.
- Preserve existing Render + Supabase. Before a separately authorized production change, verify Render's linked branch, deploy trigger, command and last good SHA in the dashboard. A push to the linked branch may deploy automatically. Use approved feature branch pushes for review; compare before merging; verify `/health` commit plus `/app` and the changed interaction after deployment. Keep Render secrets and Supabase credentials in their existing protected services. Never rely on Render's ephemeral disk as the production data store. Only an authorized operator may make a private backup or restore rehearsal; restore into an isolated DB, not production.
- Keep the repo public; no force-push, stable release, signing changes, app-store or console submission without approval. Xbox/Switch work is prototype/source until tested with official access; no PlayStation. Never claim certifications that weren't run.

## Status and next work

- **Web Player:** live local files, queue, seek/volume and optional call pause/duck. Real authorized provider playback remains open; shortcuts in Order 006 are not playback. Do not bypass DRM, ads, subscriptions or provider terms.
- **Messaging and moderation:** hosted messaging is present; re-test delivery/reconnect, protected scopes, group calls and moderation with synthetic accounts. Order 003/004 report, timeout, message removal and session-revocation candidates are not permission to enable production moderation. Leave incomplete moderation off.
- **Calls and native parity:** re-test connected state against actual media, mic/camera, screen picker, TURN and cross-network call matrix. OAuth handoff, notifications, tray/background, pets and updaters require platform-specific device tests/signing. Preserve low-end performance and reduced motion.
- **Games/economy:** test games from the actual menu and verify multiplayer sync/reconnect/finish on two clients. Quests need automatic detection/claim and duplicate-reward protection; Nitro, inventory and cosmetics need end-to-end checks.
- **Winter:** the former contributor’s remote branch has no distinct Winter commit at this snapshot; unsaved browser edits may exist. Preserve them if received and import only the Winter diff from the correct hosted base. Review access for the confirmed former contributor in GitHub Collaborators, Render and Supabase; no removal or rotation was assumed. Any winter cosmetics, badges and rewards need tested entitlement/provenance before release.
- **Partners:** FastClient awaiting response, deprioritized; Dawn and Flarial are research only. No approved integration, client changes, public branding or outreach. The modular activity-reader foundation does not register a live provider, collect third-party credentials or publish presence. Any real adapter needs written authorization, a supported interface, opt-in controls and privacy review.
- **Developer Portal and distribution:** continue OAuth, bots, signed update verification and standalone parity. Microsoft Store readiness is not submission; native Xbox/Nintendo SDK requirements remain with their platform owners.

## Continue at $0 without this chat

[OpenAI's Dot guide](https://help.openai.com/en/articles/20001530-getting-started-with-your-dot) does not list Free as eligible. The exact fate of Dot schedules, connected apps and cloud files after Plus is not guaranteed. Save this file and the source bundles offline now; do not rely on unattended Dot work. [Codex on Free](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan) can be used locally where available with usage limits; Codex Cloud is not included on Free. GitHub.dev, local tools, standard public-repo Actions and the existing Render/Supabase free setup are the fallback. Track next work in GitHub Issues/PRs with exact commits and evidence, not in personal chat exports. [GitHub.dev guide](https://docs.github.com/en/codespaces/the-githubdev-web-based-editor) · [GitHub-hosted runners](https://docs.github.com/en/actions/reference/runners/github-hosted-runners).
