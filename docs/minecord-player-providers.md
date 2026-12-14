# MineCord Player: provider launch gates

Checked December 12, 2026. This inventory documents feasibility, not enabled
integrations. No provider credentials, SDKs, embeds, catalog data, or paid
services are required for the private local-file player.

| Provider | Supported surface and release gate |
| --- | --- |
| Local media | OS or browser decodes a file picked by the user. Codec support is a property of that platform, not the file extension. Never upload bytes, file names, or paths; no persistent history by default. |
| Internet radio | A separate, explicit network action for an authorized HTTPS stream. Verify provider permission before bundling stations. Do not proxy, record, share signed stream URLs, or add a station directory by scraping. No autoplay on app startup. |
| Spotify | [Web Playback SDK](https://developer.spotify.com/documentation/web-playback-sdk) requires Premium playback. The [December developer announcement](https://developer.spotify.com/personal/blog/2026-12-08-updates-to-spotify-for-developers) describes limited personal access and verified business access. The linked [policy effective January 7, 2027](https://developer.spotify.com/business/documentation/policy) restricts integration with content from other services and single-source webcasting. Do not build this multi-service integration around Spotify without written clearance and a verified production path. |
| YouTube Music | No dedicated public playback integration was verified. The standard [YouTube IFrame API](https://developers.google.com/youtube/iframe_api_reference) is for visible video, not a generic music renderer or hidden background audio. Follow the [YouTube developer policies](https://developers.google.com/youtube/terms/developer-policies) and preserve provider controls, ads and content restrictions. |
| Apple Music | [MusicKit](https://developer.apple.com/musickit/) provides authorized playback on supported Apple, Android and web surfaces. Verify user authorization, subscriber capabilities and developer entitlement/token provisioning. Do not assume the project's free Personal Team can provision this. |
| SoundCloud | Isolated [official widget](https://developers.soundcloud.com/docs/api/html5-widget/) is a web candidate after permission and runtime review. [Custom API registration](https://developers.soundcloud.com/docs/api/register-app) requires Artist Pro; it is outside the budget. |
| Amazon Music | The [official web playback API](https://developer.amazon.com/docs/music/API_web_playback_v2.html) is closed beta. Hold until supported access is granted. |
| Deezer | A [public embed widget](https://newsroom-deezer.com/2021/04/deezers-new-embeddable-widget-player-adds-instant-audio-to-any-website/) was announced. That does not verify current full playback or account connection; [Deezer staff confirmed new API access is closed](https://en.deezercommunity.com/features-feedback-44/request-for-permission-to-use-the-deezer-api-for-a-commercial-web-application-83619?postid=269448). |
| TIDAL | [Official SDK quick start](https://developer.tidal.com/documentation/api-sdk/api-sdk-quick-start) documents previews. Full playback is restricted under the [developer terms](https://developer.tidal.com/documentation/guidelines/guidelines-developer-terms-3_0); no SDK or embed activation without approved terms and verified eligibility. |

Do not display a connected provider or a playback control that does not work.
On future provider integrations, require explicit connection, minimum scopes,
revocation/disconnect, and a deliberate opt-in before sharing current activity.
Media file paths, tokens, and local play history must not be exposed in presence,
logs, telemetry, call signaling, or browser storage accessible to other accounts.
Call ducking/pause must never route player sound into outgoing call audio.

## Order 006 follow-up (December 14, 2026)

- [Opera GX's Player](https://www.opera.com/gx/features/music-player) is a browser
  feature with playback in its sidebar and controls outside the browser window.
  A web link picker does not reproduce either capability.
- [Spotify's official embeds](https://developer.spotify.com/business/documentation/embeds)
  are distinct from full account playback. Spotify says using its embeds accepts
  its developer terms; neither those terms nor playback eligibility have been
  approved for an integration here. Apple's [MusicKit](https://developer.apple.com/musickit/)
  is also a real playback path, not a public anonymous streaming API.
- [Radio 47's public embed instructions](https://radio47.com/player) explicitly
  permit its branded iframe, but the supplied frame fetched on December 14
  includes Google Analytics. It is not enabled in the authenticated app. Do not
  strip the station's code or use its direct stream as an unapproved workaround.
  [Anti Radio's embed terms](https://antiradio.net/terms-of-use/) require agreement
  with separate terms and privacy policy; no acceptance or integration occurred.
- An external playback controller would need the provider's supported controls
  or a separately permissioned browser feature. MineCord does not poke at
  third-party tabs, read their cookies or scrape media metadata.

## Music services picker

**Player → Music services** opens the official web player in a new tab:
YouTube Music, Spotify, Apple Music, Deezer, TIDAL, SoundCloud, and Amazon Music.
These are direct HTTPS links without MineCord referrers, embeds, API calls, or
provider credentials. Selecting the picker does not start external playback,
load third-party resources, or disrupt the separate local queue. Browser media
keys and background playback follow the service and browser, not MineCord.
This is not authenticated streaming inside MineCord or an Opera GX partnership.

## Local queue

Use **Add local audio or video** to append files while the current track keeps
playing. **Edit queue** moves or removes tracks without opening them. Removing
the current track stops playback and selects a replacement without starting it.
The queue holds up to 50 files; **Clear queue**, closing the Player, signing out,
or leaving the page releases all file references. Nothing in the queue is saved,
uploaded, synced to other devices, or included in presence.

## Shared playback acceptance

Start with original or expressly licensed fixtures and separate playback rights
for each participant. Private invitation and session authorization precede any
synchronization. The server may carry an authorized opaque catalog ID, a host
clock sample and playback state, not audio/video, tokens, or direct local paths.
Each participant fetches or selects their own copy. Verify rejection of an
uninvited user and stale host commands, reuse of the approved playback source on
reconnect, intentional leave, clock drift, permission revocation, and a host
disconnect. A provider allowing embedded playback is not permission to sync it.

## Product reference

Use the server rail, channel and DM lists, message timeline, and call controls
in [Discord's public overview](https://support.discord.com/hc/en-us/articles/360045138571-Beginner-s-Guide-to-Discord)
as a usability reference. Keep original MineCord assets, styles and source; no
Discord account access or data import is part of this work.
