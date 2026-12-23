import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/main.dart';
import 'package:minecord_standalone/performance_policy.dart';
import 'package:minecord_standalone/performance_settings.dart';
import 'package:minecord_standalone/winter_appearance.dart';
import 'widget_test.dart' show FixtureApi, signIn;

class MemoryAppearanceStore extends WinterAppearanceStore {
  WinterAppearance saved = classicAppearance;
  final writes = <WinterAppearance>[];

  @override
  Future<WinterAppearance> read() async => saved;

  @override
  Future<void> write(WinterAppearance appearance) async {
    writes.add(appearance);
    saved = appearance;
  }
}

void main() {
  test(
    'device preference round trips and malformed values reset to Classic',
    () async {
      final directory = await Directory.systemTemp.createTemp(
        'minecord-winter-',
      );
      addTearDown(() => directory.delete(recursive: true));
      final store = WinterAppearanceStore(directory: () async => directory);
      expect(await store.read(), classicAppearance);
      const frost = (theme: MineCordAppearance.frost, snowfall: true);
      await store.write(frost);
      expect(await store.read(), frost);
      await File(
        '${directory.path}/winter-appearance.txt',
      ).writeAsString('invalid:on');
      expect(await store.read(), classicAppearance);
    },
  );

  testWidgets(
    'sign-in appearance choices reach the app and persist on reopening',
    (tester) async {
      final store = MemoryAppearanceStore();
      final api = FixtureApi();
      await tester.pumpWidget(MineCordApp(api: api, appearanceStore: store));
      await tester.pumpAndSettle();
      final button = find.text('Winter appearance');
      await tester.ensureVisible(button);
      await tester.tap(button);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Frost'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Apply appearance'));
      await tester.tap(find.text('Apply appearance'));
      await tester.pumpAndSettle();
      expect(store.writes, [
        (theme: MineCordAppearance.frost, snowfall: false),
      ]);
      final app = tester.widget<MaterialApp>(find.byType(MaterialApp));
      expect(
        app.theme!.colorScheme,
        MineCordAppearance.frost.theme(Brightness.light).colorScheme,
      );
      expect(find.text('Winter in MineCord'), findsOneWidget);
      await signIn(tester, api);
      expect(find.text('Winter in MineCord'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pumpWidget(
        MineCordApp(api: FixtureApi(), appearanceStore: store),
      );
      await tester.pumpAndSettle();
      expect(find.text('Winter in MineCord'), findsOneWidget);
      await tester.ensureVisible(button);
      await tester.tap(button);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Classic'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Apply appearance'));
      await tester.tap(find.text('Apply appearance'));
      await tester.pumpAndSettle();
      expect(store.saved, classicAppearance);
      expect(find.text('Winter in MineCord'), findsNothing);
    },
  );

  testWidgets(
    'snowfall stops for reduced motion, Performance, and background',
    (tester) async {
      Widget screen({
        bool reduced = false,
        bool foreground = true,
        MineCordPerformanceMode mode = MineCordPerformanceMode.balanced,
        bool enabled = true,
      }) => MaterialApp(
        home: MineCordPerformance(
          mode: mode,
          foreground: foreground,
          child: MediaQuery(
            data: MediaQueryData(disableAnimations: reduced),
            child: Scaffold(body: WinterWelcome(snowfall: enabled)),
          ),
        ),
      );
      await tester.pumpWidget(screen());
      final paint = find.byKey(const ValueKey('winter-snow-paint'));
      final painter = tester.widget<CustomPaint>(paint).painter!;
      var updates = 0;
      void tick() => updates++;
      painter.addListener(tick);
      await tester.pump(const Duration(milliseconds: 300));
      expect(updates, greaterThan(0));
      await tester.pumpWidget(screen(reduced: true));
      var previous = updates;
      await tester.pump(const Duration(milliseconds: 500));
      expect(updates, previous);
      await tester.pumpWidget(
        screen(mode: MineCordPerformanceMode.performance),
      );
      previous = updates;
      await tester.pump(const Duration(milliseconds: 500));
      expect(updates, previous);
      await tester.pumpWidget(screen(foreground: false));
      previous = updates;
      await tester.pump(const Duration(milliseconds: 500));
      expect(updates, previous);
      await tester.pumpWidget(screen());
      await tester.pump(const Duration(milliseconds: 300));
      expect(updates, greaterThan(previous));
      await tester.pumpWidget(screen(enabled: false));
      previous = updates;
      await tester.pump(const Duration(milliseconds: 500));
      expect(updates, previous);
      painter.removeListener(tick);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
}
