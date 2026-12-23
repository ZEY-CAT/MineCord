# Edit the MineCord quest list

Set `MINECORD_QUESTS_FILE` to an absolute path to a private UTF-8 JSON file
outside the repository and public directories. For example, on Windows use
`D:\MinecordPrivateData\quests.json`. The server reads but never edits the
file. A hosted server needs its own private copy; the PC copy does not change
the public site.

The deployed server keeps the previous quest behavior unless you explicitly set
`MINECORD_QUEST_REWARDS_MODE=automatic`. Before switching, audit the actual
hosted definitions with the read-only command below and add verified completion
rules to the objectives that can be detected. Keep the same quest IDs so nobody
is paid twice. In automatic mode nobody needs a key. If an objective cannot be
verified, it can remain visible but will not pay until a detector is added.
To pause automatic rewards, leave this setting unset at the next restart;
already-earned credits and receipts remain preserved.

```json
{
  "quests": [
    {
      "id": "link-java",
      "title": "Link Minecraft Java",
      "description": "Verify your Java profile through Microsoft in MineCord.",
      "rewardCredits": 100,
      "completion": {
        "type": "minecraft-java-linked",
        "startsAt": "2026-12-08T00:00:00Z"
      }
    },
    {
      "id": "first-build",
      "title": "Show off a build",
      "description": "Build something you like and show it to a friend.",
      "imageUrl": "https://images.example.com/first-build.png",
      "rewardCredits": 0
    }
  ]
}
```

- Valid quests are public to signed-in players by default. Set
  `"published": false` to keep a draft hidden. Unique IDs use up to 48
  lowercase letters, digits or hyphens and start with a letter or digit.
  Titles support 80 characters, descriptions 500, rewards 0–10,000 MineCreds;
  the maximum is 50 entries and 64 KiB. Optional images must be public HTTPS
  URLs without credentials. Avoid private information in display fields.
- Set `completion.type` to `minecraft-java-linked`,
  `minecraft-bedrock-linked`, `friend-accepted`, or
  `official-server-greeting`. The first two use verified Microsoft profile
  links, and the third uses a MineCord friendship accepted on the server.
  The greeting detector checks only the verified official server's
  `#general` channel for a saved, unedited greeting by that player.
  For example, “Hi”, “Hello everyone!”, or “Hey MineCord!” qualifies.
  DMs, other servers, and edited messages do not count. No extra message
  copy is retained or exposed in the quest response.
- For tracked quests, set `startsAt` to the UTC publication time in the exact
  format shown above (milliseconds are optional). Older actions do not
  count. An intentionally earlier timestamp can include eligible dated
  actions, so do not choose a past date unless that is what you intend.
  Existing friendships without a trusted acceptance timestamp never count.
  If the rule or date is missing or unsupported, the entry stays visible
  but cannot automatically complete or award credits.
- MineCord records completion once per quest ID and account. It credits the
  configured amount automatically and shows a notification for new positive
  rewards. Zero-credit quests still record completion without a reward
  notification. Don't reuse a quest ID for a different objective. No account
  IDs, individual approval keys, player claims or private chat are needed.
  Historic rewards already paid stay in player wallets; obsolete
  `approvedClaims` are ignored.

If the file path is unset, the list is empty. If JSON or published display
fields are invalid, the list is temporarily unavailable. Never upload
credentials or commit the actual private list to source control.

Use `node scripts/inspect-quest-json.js "D:\MinecordPrivateData\quests.json"`
to audit the file locally. It lists draft, tracked, and published-but-unverified
quest IDs and may suggest a detector for a narrowly matching title. It never
changes the file, declares activities completed, or prints private approval IDs.

## Seasonal quests (optional)

Set the optional UTC `completion.endsAt` after `startsAt`. A verified action
counts from the start timestamp (inclusive) until the end timestamp
(exclusive). The web quest list shows the end in the player's local time and
marks an incomplete ended quest as closed. An eligible action already recorded
inside the window can still be credited once after the end, if the player
reconnects or opens Quests late. No later action qualifies, and existing
receipts remain valid. Do not reuse IDs for future seasons.

This example is a synthetic, zero-credit definition for local testing only. It
does not edit the private hosted quest catalog or enable automatic rewards:

```json
{
  "id": "winter-fixture-2026",
  "title": "Winter hello",
  "description": "Say hello in the official MineCord general channel during winter.",
  "rewardCredits": 0,
  "completion": {
    "type": "official-server-greeting",
    "startsAt": "2026-12-21T00:00:00Z",
    "endsAt": "2027-01-07T00:00:00Z"
  }
}
```

Only the owner may choose actual reward amounts, dates, IDs and publication.
Invalid timestamps, reversed windows or extra rule keys fail closed.
