# Edit the MineCord quest list

The MineCord owner edits a private JSON file outside the project. For example, on Windows, save it as `D:\MinecordPrivateData\quests.json` (UTF-8). Set `MINECORD_QUESTS_FILE` to that full path in the environment used to start the local server. The server does not change the file. It reads the file each time a signed-in player opens Quests, so edits require no restart once the path is set.

Copy this generic example and replace its fields:

```json
{
  "quests": [
    {
      "id": "first-build",
      "title": "Show off a build",
      "description": "Build something you like and share it with your friends.",
      "imageUrl": "https://images.example.com/first-build.png",
      "rewardCredits": 100,
      "published": false
    }
  ]
}
```

- Each ID is unique, at most 48 characters, and uses lowercase letters, digits, or hyphens. IDs start with a letter or digit.
- Titles are limited to 80 characters and descriptions to 500. Rewards are whole numbers from 0 to 10,000 MineCreds. At most 50 entries and 64 KiB total are accepted.
- Images are optional. Use a public HTTPS URL from a host you trust, without embedded credentials or expiring access tokens. Players' browsers load the image from its host without sending a referrer. Choose an image you have permission to share.
- Set `published` to `true` to show the quest, or `false` to keep it private. Omitting `published` publishes it. Signed-in players receive only the approved display fields of published entries, not the JSON file or extra owner notes.
- Rewards are descriptive by default. MineCord never verifies completion or awards them automatically. To approve a player after you verify their completion, look up their exact MineCord username using the owner-only **Find an account ID** box in Quests and add an entry like this at the top level of your private file alongside `quests`:

  ```json
  "approvedClaims": [
    { "questId": "first-build", "accountId": "usr-example-1234abcd" }
  ]
  ```

  Use the exact account ID returned by MineCord, not a display name, username, or GitHub account. The matching signed-in player can then choose **Claim reward** once after onboarding. The server credits the quest's current configured amount and records the claim under the account ID and quest ID. Draft and zero-reward quests cannot be claimed. No other player receives the approval list or sees who is approved. Remove an unclaimed approval to withdraw it, but this does not roll back a reward already claimed. Do not recycle quest IDs for new quests because receipts are retained.

**Hosting:** A file on your PC does not change a hosted MineCord instance. Review the finished list, then explicitly copy it through your hosting dashboard's private configuration or private file mechanism so the running service can read a persistent/private path. Set `MINECORD_QUESTS_FILE` on the service to that path. Do not commit the actual list or put it in publicly served files. An unset path gives an empty list. Invalid JSON or an invalid published entry returns a temporary error; save valid JSON first. No file is uploaded by the application.
