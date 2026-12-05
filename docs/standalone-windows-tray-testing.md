# Test the standalone MineCord Windows tray

This is the Flutter Windows runner's native notification-area icon. It is
independent of the old WebView desktop client and does not install anything.
Open its context menu from the tray or hidden-icons overflow to use **Show
MineCord**, **Close window to tray**, and **Quit MineCord**. Closing exits by
default. Turning on close-to-tray explicitly keeps the process running; it does
not start the app when Windows starts.

Only the close-to-tray preference is stored in the current Windows account,
separately from MineCord credentials and app data. If the icon cannot be
confirmed or re-created, the close button behaves normally. If Explorer
recreates the taskbar while MineCord is hidden, MineCord re-registers the icon
or restores the window.

## Windows acceptance checklist

Use a disposable Windows profile or VM and a standalone Windows build, with
Explorer running. No production sign-in or changes to an existing install are
needed. CI compilation does not replace this interactive test.

1. From a fresh profile, open the app. Find the MineCord icon, including in
   the overflow. The close-to-tray menu item should be unchecked. Click **X**;
   both the process and the tray icon should disappear.
2. Relaunch, check **Close window to tray**, then press **Alt+F4**. The main
   window should hide, the process should stay up, and the tray icon should
   remain accessible. Click the icon (in the legacy Shell fallback, double
   click if needed) or choose **Show MineCord**. Verify the same window returns.
3. Hide the window again and choose **Quit MineCord**. Verify the process and
   icon both go away and that the next launch still has the preference checked.
   Uncheck it, relaunch again, and confirm **X** exits.
4. With close-to-tray checked, use a disposable VM to restart Windows Explorer
   while MineCord is hidden. Verify an icon reappears or MineCord opens instead
   of becoming stuck hidden. After the taskbar is back, test **Show MineCord**
   and **Quit MineCord** again.
5. In the disposable VM, repeat a close with Explorer unavailable: the app
   should not hide without a working tray icon. Do not stop Explorer on
   anyone's everyday PC for this test.
6. Keyboard check: use **Win+B** to focus the notification area, select
   MineCord with arrow keys (open the overflow first if needed), open the
   context menu, and confirm Show, the checked preference, and Quit are
   reachable. A regular Windows sign-out/shutdown should not be blocked.
