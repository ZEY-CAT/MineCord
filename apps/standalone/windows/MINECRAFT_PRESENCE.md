# Windows Minecraft presence detector

The companion method channel is net.minecord/minecraft-presence. Calling
detect once without arguments returns java, bedrock, or null. No scan is
started by opening the app. There is no native timer, logging, registry write,
process list, network call, or window detail returned to Flutter. Callers must
request explicit opt-in before scanning or sharing an edition.

A visible top-level window is not enough on its own. For Java, the detector
also requires the expected game window class, a versioned unmodified-format
title, and javaw.exe in an official Minecraft Launcher runtime location. For
Bedrock it requires the gameplay caption, the expected executable, and the
Windows-assigned Minecraft retail package family. Neither the launcher nor
Minecraft Preview is accepted. If both editions run, details are unavailable,
or games use unsupported runtimes, titles, launchers, or packages, the detector
can return null rather than guessing. This is a convenience heuristic, not a
security or ownership check.

Before enabling shipping behavior, smoke-test the installed native runner on
Windows: no game, launcher alone, official Java, retail Bedrock, both, closing
the game, and revoking opt-in. Verify that paths, captions, process IDs, user
names, and accounts never appear in app logs, UI, or server messages.
