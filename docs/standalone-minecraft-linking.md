# Standalone Minecraft account linking

Android and Windows can start verified Java or Bedrock linking from the
Minecraft hub after an explicit confirmation. The system browser must
already be signed into the **same MineCord account**. If not, sign in to
MineCord in that browser, then return to the app and start again. Complete
Microsoft verification in the browser and refresh the Minecraft hub.

The app does not share its session cookie or receive Microsoft credentials.
The server issues a two-minute, single-use handoff ticket that is not valid
without a separately authenticated same-account browser. The browser and
original native sessions must both remain valid through the callback. The
existing Java Minecraft Services and Bedrock Xbox profile verification are
still required. The app offers web-only instructions if the server or the
platform browser integration does not support the handoff.

The HTTP tests use two synthetic logged-in sessions and a fixture Microsoft
provider, not production accounts. On installed Android and Windows builds,
recheck cancel, wrong browser account, successful verification for both
editions and refreshed native status against the approved server. macOS,
Linux, iPhone and iPad retain web linking.
