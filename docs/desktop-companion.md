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
