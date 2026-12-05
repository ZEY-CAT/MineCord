# MineCord standalone preview

This client renders MineCord with Flutter widgets, not a website or WebView.
It reuses the existing MineCord HTTPS and authenticated WebSocket service, so
the web application and its Supabase data remain independent of the migration.

## First working slice

- Local account sign-in and sign-out against the existing backend.
- Friend and direct conversation navigation, server text channels, history,
  and message sending with server confirmation. Failed sends keep the draft;
  check history before retrying an unconfirmed send.
- Desktop split view and compact phone/tablet navigation, white cube branding,
  and light/dark mode.
- The authentication cookie is kept in process memory only for now. This
  preview does not have OAuth, persistent secure session storage, or offline
  chat. It has no native media, pets, tray, overlays, or updater yet.

The Flutter version is pinned in the non-publishing preview workflow. See
[Flutter's platform documentation](https://docs.flutter.dev/platform-integration)
for local toolchains. Nintendo is **not** a Flutter target here; the separate
controller-first prototype remains the only Nintendo implementation, pending
authorized SDK access.

```sh
flutter pub get --enforce-lockfile
flutter analyze --no-pub
flutter test --no-pub
```

The Windows, macOS, Linux, Android, and iPhone/iPad jobs only upload test
artifacts. Android is a debug APK and iOS is unsigned; neither is a production
installer. Keep Apple distribution at zero cost and use personal device signing
and iLoader only after a suitable IPA exists. Do not replace or uninstall a
working MineCord app with this preview. Nothing here activates the public
update feed or creates a release.

## Test scope

Flutter widget tests cover sign-in, split and compact navigation, loading
history, and confirmed vs. unconfirmed sends. Transport tests use temporary
loopback-only fixture servers and no real credentials. The production build
does not let the user select a different login origin. The real Node backend
can be started with an isolated test database to test end-to-end flows.
