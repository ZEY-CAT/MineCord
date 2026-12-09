# Nintendo Switch family handoff

This directory is a **local browser layout and controller rehearsal**, not a
native build or a Nintendo hardware compatibility claim. It uses example
content and does not sign into a console or MineCord. The handheld preset
uses horizontal section navigation and the TV preset uses vertical tabs with
larger text/buttons. Changing layouts keeps focus, and the OS/browser's own
keyboard behavior remains available on the preview setting.

## Test now

Run `node --test tests/switch-prototype.test.js` at the repository root. To view
the work, start a local-only static server from the checkout and navigate to
`/prototypes/switch/`. Review keyboard and standard-browser Gamepad navigation,
controller disconnect and neutral re-entry, handheld/TV layouts and focus when
the page backgrounds. Sample channel messages use up/down to read and Back to return to the exact channel row; confirm this after changing display modes and controller reconnect. These checks don't run code on Nintendo hardware.

## Official follow-on

1. Have an authorized owner confirm the current development and agreement
   status in the [Nintendo Developer Portal](https://developer.nintendo.com/register).
   Nintendo's public signup page requires legal age of majority for an applicant.
   Do not create a duplicate project. Ask Nintendo to confirm eligibility of a
   communication app with user-generated content; signup language describing
   “games and applications” is not confirmation of this product.
2. Track Nintendo Switch separately from Nintendo Switch 2. Nintendo describes
   a [separate Switch access request](https://developer.nintendo.com/the-process);
   its [public Switch 2 page](https://developer.nintendo.com/home/developing-for-switch2)
   currently says it is not accepting requests for the development environment
   (checked 2026-12-09). Do not treat that public notice as the state of an existing
   approved account. No SDK or development hardware is needed for this browser work.
3. Once authorized, map the same logical navigation actions to the officially
   supported APIs and verify them on the approved hardware and configurations.
   The acceptance matrix is handheld, docked/TV where supported, input reconnect,
   focus and UI state recovery, suspension/resume, and no actions queued while
   it is inactive. Verify sign-in, moderation and platform-allowed network and
   notification behavior separately. Use only capabilities the platform confirms;
   no claims about account-linking or console activity are made by this preview.
4. Keep restricted SDKs/documentation and credentials outside this repository.
   Do not submit or agree to anything without the required authorization.
