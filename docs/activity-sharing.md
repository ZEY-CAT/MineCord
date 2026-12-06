# MineCord activity sharing

**Settings → Activity → Enable MineCord Rich Presence** controls sharing. It is off by default. Only accepted friends can see your activity, and appearing Offline hides it. MineCord does not keep a history of Registered Games.

| Source | What is shared |
| --- | --- |
| Minecraft on supported Windows desktop builds | Minecraft Java or Bedrock while the game is detected. |
| Registered Games on supported Windows desktop builds | The title of the first running game you selected from the catalog. Choices are saved per MineCord account on that device. The detector sends no paths, process names, other app names, or window titles. |
| Paired Eaglercraft extension | Whether a supported game tab is running. No player name or server address is shared. |
| MineCord multiplayer | The game and whether you are in a match. Opponent, room, join link, and match data are not shared. |
| Manual activity | The selected platform for one hour or until you clear it. This is not automatic detection. |

Minecraft Java and Bedrock account linking verifies ownership; it does not grant MineCord permission to read what you are playing from Xbox, PlayStation, or Nintendo. Those services are not supported as automatic activity sources. The [Xbox services configuration guide](https://learn.microsoft.com/en-us/gaming/game-publishing/concepts/xbox-services) describes title configuration and identifiers; [PlayStation's Discord linking guide](https://www.playstation.com/en-ca/support/subscriptions/link-status-discord/) describes the connection specifically provided to Discord.

### Test a Windows build

Install a build that includes Registered Games. Open Settings → Activity, enable Rich Presence, and select one title under Registered Games. Open that game and check with an accepted friend; the title should appear within a few checks and clear after closing the game. Verify that an unselected title remains private, and check that turning off Rich Presence clears the shared title immediately. An older Windows build shows an update notice rather than a working-looking control for unsupported detection.

## Standalone Windows Minecraft detection preview

In the standalone Windows app, enable account-wide **Share game activity** in
Rich Presence, then choose **Detect Minecraft on this PC** and confirm. This
second opt-in is for the current sign-in and does not enable detection on other
devices. The desktop bridge returns only a recognized Minecraft edition (or
nothing); paths, process lists, window titles, and player names are never sent.
If registration is unclear or both editions appear to be open, it reports
nothing. Only accepted friends can see activity, and Offline status hides it.
Opt-out clears just this device session. If it loses contact with the server,
the last report expires after 35 seconds.

Verify real Windows detection with the official launcher and Bedrock app,
a non-Minecraft Java process, the launcher alone, and unsigned/disguised
windows before a stable release. Test with synthetic accounts: consent off and
on, session independence, opt-out, logout, and automatic expiry. Passing a
local classifier test is not a Windows hardware check.
