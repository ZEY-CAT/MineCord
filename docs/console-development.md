# Console development boundaries

MineCord does not currently ship a native Xbox, PlayStation or Nintendo build. The
controller-friendly Switch demo is a browser prototype. No SDK, application,
legal terms, platform approval, fees, or retail availability are implied.

| Target | Work possible without restricted access | Gate before shipping |
| --- | --- | --- |
| Xbox One, One S/X and Series S/X | Controller-first XAML/UWP shell and shared MineCord API prototyping. | Review the [non-game UWP submission route](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/upload-app-packages), confirm hardware and app eligibility, then test, certify and publish through Partner Center. Windows Flutter installers are not Xbox builds. |
| PlayStation 4, 5 and 5 Pro | Reuse API contracts, accessibility patterns, controller focus and mock adapters. | Confirm third-party communication-app eligibility through [PlayStation Partners](https://sonyinteractive.com/en/news/blog/showing-your-game-to-playstation/) and obtain approved access with authorized adult/legal review. |
| Nintendo Switch, Lite and OLED | Continue controller and handheld/TV prototype work without the SDK. | Confirm [developer registration, Switch access and distribution](https://developer.nintendo.com/the-process); legal majority and agreements are separate gates. |
| Nintendo Switch 2 | Reuse layouts, not unverified hardware or SDK assumptions. | Verify separately with the [Switch 2 developer access page](https://developer.nintendo.com/home/developing-for-switch2). |

Start with navigation, text input and signed-in MineCord chat, then verify foreground
calls, notifications, connectivity and suspend/resume on real hardware. Background
playback support does not establish permission for two-way microphone use while in
another game. Use store-managed updates when a native store app is approved.

Do not use platform passwords, scrape accounts, or infer entitlement from Discord.
Normal Microsoft sign-in does not grant [Xbox social API](https://learn.microsoft.com/en-us/xbox/gdk/docs/services/community/social-manager/live-social-manager-overview)
access. Only authorized adapters may produce platform activity. Activity publishing
requires user consent and revocation; friends see only audience-filtered activity.
Eaglercraft is web/desktop only: no integration or controls on mobile or consoles,
though privacy-filtered read-only activity can appear there. No Eaglercraft client
code or assets may be distributed without rights verification.

Keep platform SDK materials outside public source unless their terms explicitly
allow redistribution. Before signing any platform agreement, obtain owner and
required guardian authorization and assess compatibility with the proposed
[GPLv3](https://www.gnu.org/licenses/gpl-3.0.en.html), including corresponding
source, applicable installation information, and additional distribution restrictions.
Budget stays at zero; no application or agreement submission is authorized by this document.
