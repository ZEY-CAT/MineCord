# Standalone Windows desktop pet preview

From the standalone client's notification-area icon, choose **Show desktop
pet** to display a local animated tabby. Choose the same item again to hide
it. With click-through off, drag the cat itself to move it. **Desktop pet
click-through** lets pointer input reach the app below; use the tray to turn
click-through back off. Use **Pause desktop pet animation** to stop the idle
animation without turning off dragging or click-through. It applies for the
current app session and can be set before showing the pet. The optional
**Pause desktop pet in full screen** control, also available in Windows Desktop
Settings, pauses idle animation when a different foreground window is
borderless and covers its monitor. A full-screen video can pause it too;
ordinary maximized windows do not count. It does not identify games, read
window titles, or publish activity. The pet does not activate a window or use
a browser.

This is a session-only native preview. The in-app pet's account, species,
name, accessories, notifications, and settings are not shared with this
overlay. It does not roam, sit on window edges, publish game detection, start with
Windows, or persist its position. It draws only while visible, with infrequent
idle animation and a brief drag timer only while explicitly moving it. The
pet window is independent of the main window, so minimizing or hiding the
app does not hide or recreate the pet. Explicitly hiding the pet releases
its native window and compositor surface and retains position, click-through,
and pause choices for the current session. Quitting closes both windows.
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
   without moving away from the original grab point, and stays within the
   selected monitor's work area. Remove
   a secondary virtual display or change its work area and confirm recovery.
5. Minimize the main window and test close-to-tray with the pet shown.
   Confirm the menu can hide/show the cat while the main window is absent,
   and **Quit MineCord** or a normal app exit closes the cat and its timers.
   If Explorer loses the tray icon and the icon cannot be restored, the app
   should not leave a stranded click-through overlay on the desktop.
6. Observe CPU and GDI object counts with the overlay hidden, shown, dragged,
   paused, and repeatedly toggled. The idle animation should not run when
   hidden or paused; the drag timer should not run after releasing the mouse. Test once on an
   older low-power Windows PC before making any performance claim. Pause the
   animation using the tray; drag or enable click-through while it is paused.
   Toggle pause off and confirm idle animation resumes.
7. With full-screen pause enabled, put a borderless game or video in the
   foreground. The visible pet should settle to its rest pose within about two
   seconds, including on a secondary display. Leave full screen and verify
   animation returns without catch-up. Normal maximized windows, the shell and
   the MineCord window should not cause a pause. Repeat with manual pause or
   OS reduced motion; leaving full screen must not override either. Hiding
   the pet, disabling the option, or using those persistent pauses should
   remove both its idle work and the optional full-screen detection where
   applicable. Check the tray and Settings show the same option on refresh.


## Portable geometry test

From the repository root:

    c++ -std=c++17 -Wall -Wextra -Werror apps/standalone/windows/tests/desktop_pet_placement_test.cpp -o /tmp/minecord-pet-placement
    /tmp/minecord-pet-placement

This exercises negative monitor coordinates, restored work-area clamping,
DPI scaling, and stable physical grab offsets. It does not replace the
Explorer, cross-monitor, or background-window checks above.

## Deterministic idle and render work fixture

    c++ -std=c++17 -Wall -Wextra -Werror apps/standalone/windows/tests/desktop_pet_idle_work_test.cpp -o /tmp/minecord-pet-idle
    /tmp/minecord-pet-idle

Over 40.5 seconds of the same nominal animation, the old timer fires 90
times and the new scheduler fires 40 times, at the same 40 pose changes.
The raster test compares every frame pixel-for-pixel at integer scales 3–10.
At 100% DPI its nine-frame fixture counts 329,280 pixel writes before and
173,796 after, including the 4,256-byte temporary logical canvas per draw.
The fixture is not a whole-process CPU, RAM, GPU, or battery measurement.

On an older real Windows device, compare private working set, idle CPU,
window/GDI object count, and visible responsiveness for: app open/no pet,
app hidden to tray/no pet, pet visible, pet paused, then pet hidden again.
Confirm that chat delivery, tray restore, mixed-DPI drag, and quit work under
each mode; in particular, showing the pet again should preserve its settings.

## Portable full-screen fixture

    c++ -std=c++17 -Wall -Wextra -Werror apps/standalone/windows/tests/desktop_pet_fullscreen_test.cpp -o /tmp/minecord-pet-fullscreen
    /tmp/minecord-pet-fullscreen

This verifies monitor coverage including negative coordinates, a work area
reduced by a taskbar, and the zero-work gates for hidden pets, opt-out,
manual pause, and OS reduced motion. When allowed, the runtime watcher checks
once every two seconds; full-screen pause stops idle rendering but must keep
that low-frequency check to detect exit. The fixture does not establish
exclusive-mode game detection or a physical Windows driver result.
