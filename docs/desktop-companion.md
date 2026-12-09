# Floating MineCord pet on Windows

The web app can show an in-app companion. The separate, click-through floating pet requires the installed MineCord desktop app.

1. Open **Companion** in the Windows app and turn on **Show a floating desktop pet**. **Show pet in MineCord** is separate.
2. On an older preview, minimize the window to leave the app running. On builds with Windows tray support, closing the main window with a floating pet active keeps MineCord running in the notification area. Use its icon to reopen MineCord; use **Quit MineCord** to exit and remove the pet.
3. Use **React to MineCord activity** for message and call bubbles. Turn on sender names for the floating pet only if you want them visible over other windows. The pet does not show message bodies.

## Real-device acceptance check

Test with two authorized test accounts that are accepted friends. Keep personal notifications private while testing.

- Turn on the floating pet. Check the pet appears outside the app, does not block clicks, and fits at both 100% and 150% display scaling.
- Minimize, then close the main window. The tray icon and pet should remain. Reopen MineCord and confirm settings stayed on.
- With the main window hidden and reactions enabled, send a DM and place a call from the second account. Check generic cues first, then enable sender names and repeat. Never display DM contents. Cancel the incoming call and check that its bubble clears.
- Disable the floating pet and confirm the overlay disappears. Close MineCord again; verify the main window does not stay in the tray when the pet is disabled.
- Enable the pet again and choose **Quit MineCord** from the tray. Confirm both windows exit and no background alerts continue.

### Windows tray message alerts

Choose **Turn on message alerts for this sign-in** in the standalone app.
The app can show a generic Windows notification for a new unread direct or
group message while its window is minimized or hidden in the tray. It must
stay running and connected. The notification never carries the sender, group,
message text or an account ID. It opens the app, not a private conversation.
Alerts start off for each sign-in; viewing the window, turning off alerts,
or signing out dismisses any current alert. Windows may suppress alerts.
This is not a push service and does not start the app after it quits.

Windows device smoke test: sign in with two test accounts and opt in on one.
Send an unread direct and group message while that account's window is
minimized or hidden (space attempts at least ten seconds apart). Check that
the generic alert appears and clicking it restores MineCord. Repeat with the
window visible, after signing out, and after using Quit in the tray; no
notification should appear. Also check that you can restore the existing
window after restarting Explorer. Review both portable and packaged builds
on Windows; Flutter tests only verify the Dart opt-in, privacy and session
guards, not OS delivery.

### Apple local message alerts

On macOS and in the iPhone/iPad tester, the same session-only switch asks
the system for permission before posting a generic alert. On Mac it can
post while MineCord is inactive or its window is minimized. On iPhone/iPad
it only posts while the OS allows the running app to receive a message
while backgrounded. It cannot notify after iOS suspends or terminates the
app. No APNs enrollment, paid service, or background wake is used.

Repeat the two-account check above with each Apple build, allowing and then
denying notifications. Verify that the notification contains no account or
chat information, clears when MineCord becomes active, and never appears
after signing out. On iOS/iPadOS, repeat with the tester suspended; no
notification is expected. Native build and device checks remain separate.
