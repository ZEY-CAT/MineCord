import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/windows_desktop_settings.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('net.minecord/desktop-companion');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  final fixture = <String, bool>{};
  setUp(() {
    fixture
      ..clear()
      ..addAll({
        'closeToTray': false,
        'visible': false,
        'clickThrough': false,
        'animationPaused': false,
        'pauseInFullScreen': false,
      });
  });
  tearDown(() => messenger.setMockMethodCallHandler(channel, null));

  SwitchListTile control(WidgetTester tester, String title) =>
      tester.widget(find.widgetWithText(SwitchListTile, title));

  testWidgets('reports saved state only after the Windows runner confirms', (
    tester,
  ) async {
    final save = Completer<void>();
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'setCloseToTray') {
        expect(call.arguments, true);
        await save.future;
        fixture['closeToTray'] = true;
      } else {
        expect(call.method, 'getState');
      }
      return fixture;
    });
    await tester.pumpWidget(const MaterialApp(home: WindowsDesktopSettings()));
    await tester.pumpAndSettle();
    const tray = 'Close window to tray';
    expect(control(tester, tray).value, false);
    expect(control(tester, 'Click through the floating pet').onChanged, isNull);
    await tester.tap(find.text(tray));
    await tester.pump();
    expect(control(tester, tray).value, false);
    expect(control(tester, tray).onChanged, isNull);
    save.complete();
    await tester.pumpAndSettle();
    expect(control(tester, tray).value, true);
  });

  testWidgets('uses live tray state and preserves valid state on a failure', (
    tester,
  ) async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      switch (call.method) {
        case 'getState':
          return fixture;
        case 'setVisible':
          fixture['visible'] = call.arguments as bool;
          return fixture;
        case 'setClickThrough':
          throw PlatformException(code: 'pet_unavailable');
        case 'setAnimationPaused':
          fixture['animationPaused'] = call.arguments as bool;
          return fixture;
        default:
          throw MissingPluginException();
      }
    });
    await tester.pumpWidget(const MaterialApp(home: WindowsDesktopSettings()));
    await tester.pumpAndSettle();
    const pet = 'Show floating desktop pet';
    await tester.tap(find.text(pet));
    await tester.pumpAndSettle();
    expect(control(tester, pet).value, true);
    const click = 'Click through the floating pet';
    await tester.ensureVisible(find.text(click));
    await tester.tap(find.text(click));
    await tester.pumpAndSettle();
    expect(control(tester, click).value, false);
    expect(
      find.text('Windows could not apply the desktop setting.'),
      findsOneWidget,
    );

    fixture['visible'] = false;
    await tester.tap(find.byTooltip('Refresh desktop settings'));
    await tester.pumpAndSettle();
    expect(control(tester, pet).value, false);
    expect(control(tester, click).onChanged, isNull);
  });

  testWidgets('full-screen pause reflects native and tray state', (
    tester,
  ) async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'setPauseInFullScreen') {
        expect(call.arguments, true);
        fixture['pauseInFullScreen'] = true;
      } else {
        expect(call.method, 'getState');
      }
      return fixture;
    });
    await tester.pumpWidget(const MaterialApp(home: WindowsDesktopSettings()));
    await tester.pumpAndSettle();
    const fullScreen = 'Pause floating pet in full screen';
    expect(control(tester, fullScreen).value, false);
    await tester.ensureVisible(find.text(fullScreen));
    await tester.tap(find.text(fullScreen));
    await tester.pumpAndSettle();
    expect(control(tester, fullScreen).value, true);
    expect(control(tester, 'Pause floating pet animation').value, false);

    fixture['pauseInFullScreen'] = false;
    await tester.tap(find.byTooltip('Refresh desktop settings'));
    await tester.pumpAndSettle();
    expect(control(tester, fullScreen).value, false);
  });

  testWidgets('resume during a save refreshes newer native tray state', (
    tester,
  ) async {
    final save = Completer<Map<String, bool>>();
    var reads = 0;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'setCloseToTray') return save.future;
      expect(call.method, 'getState');
      reads++;
      return Map<String, bool>.of(fixture);
    });
    await tester.pumpWidget(const MaterialApp(home: WindowsDesktopSettings()));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Close window to tray'));
    await tester.pump();
    // Changing the native tray while the earlier save response is in flight
    // must not allow a stale snapshot to overwrite the newer state.
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    fixture['visible'] = true;
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    save.complete({...fixture, 'visible': false, 'closeToTray': true});
    fixture['closeToTray'] = true;
    await tester.pumpAndSettle();
    expect(reads, 2);
    expect(control(tester, 'Close window to tray').value, true);
    expect(control(tester, 'Show floating desktop pet').value, true);
  });

  testWidgets('an older runner keeps the independent desktop controls', (
    tester,
  ) async {
    fixture.remove('pauseInFullScreen');
    messenger.setMockMethodCallHandler(channel, (_) async => fixture);
    await tester.pumpWidget(const MaterialApp(home: WindowsDesktopSettings()));
    await tester.pumpAndSettle();
    expect(find.text('Pause floating pet in full screen'), findsNothing);
    expect(find.text('Close window to tray'), findsOneWidget);
  });

  testWidgets('old runners cannot appear to change the operating system', (
    tester,
  ) async {
    messenger.setMockMethodCallHandler(
      channel,
      (_) async => throw MissingPluginException(),
    );
    await tester.pumpWidget(const MaterialApp(home: WindowsDesktopSettings()));
    await tester.pumpAndSettle();
    expect(find.text('Close window to tray'), findsNothing);
    expect(
      find.text('Desktop controls are unavailable in this Windows build.'),
      findsOneWidget,
    );
  });
}
