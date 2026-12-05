# Standalone Windows desktop pet preview

From the standalone client's notification-area icon, choose **Show desktop
pet** to display a local animated tabby. Choose the same item again to hide
it. With click-through off, drag the cat itself to move it. **Desktop pet
click-through** lets pointer input reach the app below; use the tray to turn
click-through back off. The pet does not activate a window or use a browser.

This is a session-only native preview. The in-app pet's account, species,
name, accessories, notifications, and settings are not shared with this
overlay. It does not roam, sit on window edges, track games, start with
Windows, or persist its position. It draws only while visible, with infrequent
idle animation and a brief drag timer only while explicitly moving it.
Multi-monitor sizing and placement must be tested on a real Windows desktop
before promoting the feature beyond preview.

## Interactive acceptance test

Use a disposable Windows profile or VM and a standalone Windows build. No
sign-in or existing install is needed.

1. Launch the app: the pet should not appear until you opt in. Select **Show
   desktop pet** in the tray. Check that only the painted cat/shadow covers
   the desktop, its tail and eyes animate, and it has no taskbar button.
2. Leave a text field selected in another app, then drag the cat. Release
   over the field and type: verify the pet did not steal focus or consume
   keyboard input. Check that dragging stops immediately after release.
3. Enable **Desktop pet click-through**. Use a button and a text field
   immediately behind the painted cat, not only behind transparent pixels.
   Confirm both accept input and the cat stays put. Disable click-through
   via the tray and confirm dragging works again.
4. Drag between two monitors at different scales, including a monitor to
   the left of the primary monitor. Check the cat remains sharp, changes size
   appropriately, and stays inside the selected monitor's work area. Remove
   a secondary virtual display or change its work area and confirm recovery.
5. Minimize the main window and test close-to-tray with the pet shown.
   Confirm the menu can hide/show the cat while the main window is absent,
   and **Quit MineCord** or a normal app exit closes the cat and its timers.
   If Explorer loses the tray icon and the icon cannot be restored, the app
   should not leave a stranded click-through overlay on the desktop.
6. Observe CPU and GDI object counts with the overlay hidden, shown, dragged,
   and repeatedly toggled. The idle animation should not run when hidden;
   the drag timer should not run after releasing the mouse. Test once on an
   older low-power Windows PC before making any performance claim.
