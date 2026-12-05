import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/minecord_api.dart';
import 'package:minecord_standalone/pet_screen.dart';

class PetFixture {
  PetFixture([this.preferences]);

  MineCordRecord? preferences;
  final writes = <MineCordRecord>[];
  bool fail = false;

  Future<MineCordRecord> load() async {
    if (fail) throw StateError('fixture connection failure');
    return {
      'preferences': preferences,
      'cosmetics': {
        'accessory': 'pet-accessory-crown',
        'ownedAccessories': ['pet-accessory-crown'],
      },
    };
  }

  Future<MineCordRecord> save(MineCordRecord changes) async {
    writes.add(changes);
    if (!fail) preferences = {...?preferences, ...changes};
    return load();
  }
}

Widget screen(PetFixture fixture, {bool reduce = false}) => MaterialApp(
  builder: (context, child) => MediaQuery(
    data: MediaQuery.of(context).copyWith(disableAnimations: reduce),
    child: child!,
  ),
  home: PetScreen(load: fixture.load, save: fixture.save),
);

void main() {
  testWidgets('new account starts hidden; show, play, sleep, and wake', (
    tester,
  ) async {
    final fixture = PetFixture();
    await tester.pumpWidget(screen(fixture, reduce: true));
    await tester.pumpAndSettle();
    expect(
      find.text('Your companion is hidden. You can still customize it below.'),
      findsOneWidget,
    );
    expect(fixture.writes, isEmpty);
    await tester.tap(find.text('Show companion'));
    await tester.pumpAndSettle();
    expect(fixture.writes, [
      {'enabled': true},
    ]);
    expect(find.text('Sprout', findRichText: false), findsWidgets);
    await tester.tap(find.text('Play with ball'));
    await tester.pumpAndSettle();
    expect(find.text('Chasing the ball!'), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 1400));
    expect(find.text('Chasing the ball!'), findsNothing);
    await tester.tap(find.text('Nap'));
    await tester.pumpAndSettle();
    expect(find.text('Sleeping'), findsOneWidget);
    expect(
      tester
          .widget<FilledButton>(
            find.widgetWithText(FilledButton, 'Play with ball'),
          )
          .onPressed,
      isNull,
    );
    await tester.tap(find.text('Wake'));
    await tester.pumpAndSettle();
    expect(fixture.writes, [
      {'enabled': true},
      {'resting': true},
      {'resting': false},
    ]);
  });

  testWidgets('name changes patch only the name and appear after reopening', (
    tester,
  ) async {
    final fixture = PetFixture({
      'enabled': true,
      'skin': 'misty',
      'toy': 'feather',
    });
    await tester.pumpWidget(screen(fixture, reduce: true));
    await tester.pumpAndSettle();
    final field = find.byType(TextField);
    await tester.ensureVisible(field);
    await tester.enterText(field, '  Moss  ');
    final button = find.text('Save name');
    await tester.ensureVisible(button);
    await tester.tap(button);
    await tester.pumpAndSettle();
    expect(fixture.writes, [
      {'name': 'Moss'},
    ]);
    expect(fixture.preferences!['skin'], 'misty');
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(screen(fixture, reduce: true));
    await tester.pumpAndSettle();
    expect(find.text('Moss'), findsWidgets);
    expect(find.text('Play with feather'), findsOneWidget);
  });

  testWidgets(
    'connection failure retries; loaded pet works on a narrow screen',
    (tester) async {
      tester.view.physicalSize = const Size(320, 640);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final fixture = PetFixture({'enabled': true})..fail = true;
      await tester.pumpWidget(screen(fixture));
      await tester.pumpAndSettle();
      expect(
        find.text('Could not sync companion settings. Try again.'),
        findsOneWidget,
      );
      fixture.fail = false;
      await tester.tap(find.text('Try again'));
      await tester.pumpAndSettle();
      expect(find.text('Sprout', findRichText: false), findsWidgets);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'running movement ticks; reduced-motion stops continuous paint work',
    (tester) async {
      final fixture = PetFixture({
        'enabled': true,
        'skin': 'misty',
        'animation': 'running',
      });
      await tester.pumpWidget(screen(fixture));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 48));
      expect(tester.binding.hasScheduledFrame, isTrue);
      await tester.pumpWidget(screen(fixture, reduce: true));
      await tester.pumpAndSettle();
      expect(tester.binding.hasScheduledFrame, isFalse);
    },
  );
}
