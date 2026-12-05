import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/minecord_presence.dart';

class Fixture {
  bool enabled = false;
  bool offline = false;
  String? platform;
  Completer<void>? gate;
  Object? activityOverride;
  bool failManual = false;
  final calls = <(String, String, Map<String, dynamic>?)>[];

  Object? get activity =>
      activityOverride ??
      (platform == null
          ? null
          : {'manual': true, 'active': true, 'game': platform});

  Future<(int, Map<String, dynamic>)> request(
    String method,
    String path, {
    Map<String, dynamic>? body,
  }) async {
    calls.add((method, path, body));
    if (method == 'GET' && path == '/api/auth/me') {
      return (
        200,
        {
          'user': {
            'showGameActivity': enabled,
            'manualPresence': offline ? 'offline' : 'online',
            'activity': activity,
          },
        },
      );
    }
    if (method == 'POST' && path == '/api/activity/settings') {
      enabled = body!['enabled'] == true;
      if (!enabled) platform = null;
      return (200, {'enabled': enabled});
    }
    if (method == 'POST' && path == '/api/activity/manual') {
      await gate?.future;
      if (failManual || !enabled) return (403, {'error': 'Enable first'});
      platform = body!['platform'] as String?;
      return (200, {'activity': activity});
    }
    throw StateError('Unexpected request');
  }

  MineCordPresenceApi get api => MineCordPresenceApi(request);
}

void main() {
  test(
    'uses the signed-in self view and only canonical activity writes',
    () async {
      final fixture = Fixture()..offline = true;
      final api = fixture.api;
      final before = await api.load();
      expect(before.enabled, isFalse);
      expect(before.offline, isTrue);
      await expectLater(
        api.setManual(MineCordManualPlatform.ipad),
        throwsStateError,
      );
      await api.setEnabled(true);
      expect(
        await api.setManual(MineCordManualPlatform.ipad),
        MineCordManualPlatform.ipad,
      );
      expect((await api.load()).manual, MineCordManualPlatform.ipad);
      expect(await api.setManual(null), isNull);
      expect(fixture.calls.map((entry) => [entry.$1, entry.$2, entry.$3]), [
        ['GET', '/api/auth/me', null],
        [
          'POST',
          '/api/activity/manual',
          {'platform': 'ipad'},
        ],
        [
          'POST',
          '/api/activity/settings',
          {'enabled': true},
        ],
        [
          'POST',
          '/api/activity/manual',
          {'platform': 'ipad'},
        ],
        ['GET', '/api/auth/me', null],
        [
          'POST',
          '/api/activity/manual',
          {'platform': null},
        ],
      ]);
      fixture.activityOverride = {'active': true, 'game': 'java'};
      expect((await api.load()).manual, isNull);
      fixture.activityOverride = {
        'active': true,
        'manual': true,
        'game': 'ios',
      };
      expect((await api.load()).manual, isNull);
    },
  );

  testWidgets(
    'explicit opt-in and selection precede sharing; pending is not published',
    (tester) async {
      final fixture = Fixture()..offline = true;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(body: MineCordPresencePanel(api: fixture.api)),
        ),
      );
      await tester.pumpAndSettle();
      expect(fixture.calls.length, 1);
      expect(find.text('Share for one hour'), findsNothing);
      await tester.tap(find.byType(Switch));
      await tester.pumpAndSettle();
      expect(
        find.text('Your activity is hidden from friends while Offline.'),
        findsOneWidget,
      );
      final share = find.widgetWithText(FilledButton, 'Share for one hour');
      expect(tester.widget<FilledButton>(share).onPressed, isNull);
      expect(fixture.platform, isNull);

      await tester.tap(find.byType(DropdownButton<MineCordManualPlatform>));
      await tester.pumpAndSettle();
      await tester.tap(find.text('iPad').last);
      await tester.pumpAndSettle();
      expect(fixture.platform, isNull);
      fixture.gate = Completer<void>();
      await tester.tap(share);
      await tester.pump();
      expect(find.text('Manual activity: iPad'), findsNothing);
      expect(tester.widget<FilledButton>(share).onPressed, isNull);
      fixture.gate!.complete();
      await tester.pumpAndSettle();
      expect(find.text('Manual activity: iPad'), findsOneWidget);
      await tester.tap(find.text('Clear manual activity'));
      await tester.pumpAndSettle();
      expect(find.text('No manual activity is set.'), findsOneWidget);
    },
  );

  testWidgets(
    'account-wide disable warns about revoking the pairing and needs confirmation',
    (tester) async {
      final fixture = Fixture()..enabled = true;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(body: MineCordPresencePanel(api: fixture.api)),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byType(Switch));
      await tester.pumpAndSettle();
      expect(find.textContaining('Eaglercraft pairing'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(fixture.enabled, isTrue);
      expect(fixture.calls.length, 1);
      await tester.tap(find.byType(Switch));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Turn off'));
      await tester.pumpAndSettle();
      expect(fixture.enabled, isFalse);
      expect(find.text('Share for one hour'), findsNothing);
    },
  );
}
