# MineCord for Windows: Store submission draft

**Not submitted.** Audited against preview source `d3e5593`. This is a Windows desktop listing, not an Xbox listing. Use the exact Store candidate before confirming any claims; preview source, automated tests, and an unsigned fixture are not an installed certification test.

## Copy for the listing (English, United States)

**Product name:** MineCord

**Short description:** Keep your Minecraft friend group in touch with direct and group messages in a standalone Windows app.

**Description:**

MineCord gives Minecraft friend groups a place to keep in touch from Windows. Add friends, start a direct or group conversation, and use conversation search to find a message again. Manage whether people outside your friends list can message you and whether others can send you friend requests.

A MineCord account and an internet connection are required. Minecraft is not included. MineCord is independent and is not affiliated with or endorsed by Mojang or Microsoft.

**Feature bullets:** Friend requests and friends list; direct and group text conversations; conversation search; controls for incoming DMs and friend requests.

Do not add calls, screen sharing, Minecraft linking, world joining, multiplayer games, pets, or third-party launcher integrations to this copy until each advertised feature passes on the exact packaged Windows candidate. Do not claim end-to-end encryption, guaranteed delivery, cross-network reliability, a partnership, or a child-safety certification. Verify final app category, pricing, minimum Windows version, architecture and required services in Partner Center rather than inventing them.

**Provenance:** `apps/standalone/test/group_chat_test.dart` exercises group navigation and delivery confirmation; `conversation_search_test.dart` exercises the chat search path; `messaging_privacy_screen_test.dart` tests privacy toggles, independent writes and retry. Sign-in, first-run and provider callbacks in an installed Store candidate are still runtime gates.

## Privacy disclosures and owner review

**Draft public disclosure for approval:** MineCord sends account and session information to its service to sign you in. It processes profiles, friend requests and messages to deliver them to the people and spaces you choose. If you use calls, camera and microphone access depends on your device permissions and call choices. Starting screen sharing shares the selected display or window with call participants. Only describe these media features if enabled in the submitted build. If Google or Microsoft sign-in is offered, the selected provider handles its own sign-in and returns authorization information to MineCord. The optional analytics described on MineCord’s public homepage and download page do not cover signed-in conversations.

**Privacy policy URL is blocked:** The existing [privacy page](https://minecord-8vg2.onrender.com/privacy) in this source describes public-page Google Analytics only. Do not provide it as the complete Store privacy policy yet. Before submission the authorized publisher must approve and publish a policy that covers:

- Account data (including any provider identifiers), sessions, profile data, contacts, messages and attachments, presence, device/network information, and user-submitted reports if enabled.
- Which data each feature uses and shares, and with whom, including hosting/database providers, sign-in providers, call signaling and any media relay. Confirm the live providers and the logging, recording and forwarding behavior; don't assume that media is never relayed or stored.
- Actual retention, backups, deletion/export/access options and response process. Verify the controls users really have instead of promising deletion or export solely from this draft.
- A public support and privacy contact controlled by the publisher. Review minor-user safeguards, consent where applicable, account/report handling and the relationship between public website analytics and the app.

**Capabilities for reviewers:** The native Flutter Win32 runner uses full trust and network access. The Store manifest also declares microphone and webcam; justify those only for voice/video features in the candidate, verify denial handling, and remove unneeded declarations from a candidate that disables those features. Screen sharing may show account details or notifications; confirm the chooser/stop controls on an installed candidate. No system requirements or data collection claims should be inferred merely from manifest capabilities.

**User-generated content is a readiness gate:** Direct/group chats can carry user-generated text and shared content. Verify the candidate's block/mute, report, moderation/removal and publisher contact flows, and link applicable community rules inside the app and on the website. The native preferences for restricting DMs/requests are not proof that all reporting and moderation requirements are satisfied.

## Screenshots: capture plan, not generated images

Capture from the exact native Windows desktop MSIX candidate on a clean, authorized test machine. Use synthetic test fixtures and approved non-personal test accounts in an isolated environment; no production accounts, real messages, emails, handles, IPs, tokens, join links, notifications, camera feeds, desktop files or OS/browser chrome. Disable desktop notifications and inspect each PNG at 100%. If sensitive information is visible, recapture using safe fixtures instead of retouching it into a misleading screenshot. No mockups, browser substitutes or previews of unverified features.

| Order / proposed file | Capture and caption |
|---|---|
| 01-friends.png | Friends view with fake names; **Keep your friend group in view.** |
| 02-direct-messages.png | One real native DM view with harmless test messages; **Pick up a one-to-one conversation.** |
| 03-group-chat.png | Native group thread using synthetic participants; **Plan the next session in a group chat.** |
| 04-privacy.png | Native messaging privacy controls; **Choose who can message you and send friend requests.** |

Use desktop PNGs at 1920 × 1080 if possible; Microsoft specifies at least 1366 × 768, at most 50 MB per screenshot and optional captions up to 200 characters. The listing requires at least one real screenshot; aim for all four. Capture clean app frames with the existing MineCord artwork; no additional logos or marketing text over the UI. Record build commit, Windows version, package SHA-256, scene and reviewer; don't retain test credentials in the capture folder. **Actual Store screenshots are pending**; these are shot instructions, not files ready to upload.

## IARC age-rating preparation

Use the current questionnaire in Partner Center and answer for the **entire submitted app**, not just the features in the description. The publisher should confirm these facts against the exact candidate and reachable server features:

| Questionnaire area | Source-based preparation |
|---|---|
| Users interact and share content | Text DMs, group chats and friend requests are in the main app; user content and interactions must be disclosed. Confirm available voice/video, microphone/camera, screen sharing, attachments, profile media, externally hosted links, discovery and public/invite-only spaces. |
| Violence and games | Inventory every accessible game, including potentially stylized projectile play such as Paintball, and any link-out. Inspect actual depiction, effects, competitive context and content shared by users. Don't answer “no violence” based on the text-chat listing alone. |
| Purchases and rewards | Check actual Shop/Nitro, MineCreds, cosmetics, quests or rewards. Distinguish non-purchasable earned credits from real-money purchases, and deterministic rewards from buyable randomized rewards. Don't infer “no purchases” from a free download. |
| Location, web access and ads | Verify any location disclosure to other users, embedded or outbound browsing, ads and user-controlled links. Don't conflate device/network information or consent-based public-web analytics with native ads or precise location sharing. |
| Child audience and moderation | Verify audience declaration, filtering, block and report UX, moderation escalation and permissions; never select an audience bracket to bypass verification. IARC rating and the publisher's declared audience are separate. |

Preserve questionnaire answers and linked evidence in the publisher's private submission records. No IARC rating is assigned here and no questionnaire, privacy policy, screenshots, or listing has been uploaded.

**Official references:** [Listing fields](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/add-and-edit-store-listing-info) · [Desktop screenshot requirements](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/screenshots-and-images) · [Store readiness](https://learn.microsoft.com/en-us/windows/apps/publish/store-readiness-checklist) · [Store privacy and UGC policies](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies) · [IARC age ratings](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/age-ratings)

## Community safety and reviewer acceptance

[Microsoft Store policy 11.12](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies#1112-user-generated-content)
requires accessible content rules and a way to report or proactively detect
harmful content. Blocks and account bans alone do not demonstrate a content
reporting and removal flow.

- Community rules are available before onboarding consent, from Account
  settings, and from the public website. Verify these links on the exact
  package and deployed website. The public analytics notice is not the
  app-wide privacy notice; review the latter before submission.
- **Open:** In an isolated reviewer environment, use two ordinary synthetic
  accounts and a dedicated authorized moderator. Send synthetic channel and
  direct messages, report a single visible message, and verify that only the
  moderator can review the report and remove violating content. Confirm
  removal persists after reconnect and reinstall. Check that guesses of
  private messages return no evidence, repeats do not duplicate reports, and
  ordinary accounts cannot retrieve the review queue.
- **Open:** Record the SHA-256 of the exact MSIX installed in a disposable
  Windows VM. Prove clean install, launch, OAuth return, and message send and
  receive on that build, not a ZIP or an unsigned archive rehearsal. Keep the
  fixture identity separate from the eventual Store identity. Do not enable
  trust in a test signer on anyone's everyday machine.
- Follow [policy 10.3](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies#103-product-is-testable):
  document the minimum reviewer access through Partner Center certification
  notes only when submission is authorized. Never give reviewers real-user or
  administrator credentials or request production message access.
