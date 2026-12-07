import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/native_shop.dart';
import 'package:minecord_standalone/native_shop_screen.dart';

const nitro = <String, dynamic>{
  'id': 'minecord-nitro',
  'name': 'MineCord Nitro',
  'category': 'Memberships',
  'description': 'Permanent Nitro name tag.',
  'price': 10000,
  'rebate': 5000,
  'preview': 'http://third-party.invalid/',
};

const badge = <String, dynamic>{
  'id': 'demo-badge-builder',
  'name': 'Builder Badge',
  'category': 'Badges',
  'description': 'Profile flair.',
  'price': 90,
  'slot': 'badge',
};

Map<String, dynamic> ownedBadge(bool equipped) => {
  'itemId': badge['id'],
  'item': badge,
  'equipped': equipped,
};

Map<String, dynamic> catalog({
  List<Map<String, dynamic>> items = const [nitro],
  List<Map<String, dynamic>> owned = const [],
}) => {
  'currency': {'id': 'demo_credits', 'name': 'MineCreds'},
  'balance': 1000,
  'unlimitedCredits': false,
  'canPurchase': true,
  'catalog': items,
  'inventory': owned,
};

void main() {
  test(
    'equipment action sends only owned supported cosmetic and desired state',
    () async {
      final sent = <(String, bool)>[];
      final shop = NativeShop(
        load: () async =>
            (200, catalog(items: [badge], owned: [ownedBadge(false)])),
        setEquipped: (id, enabled) async {
          sent.add((id, enabled));
          return (
            200,
            {
              'inventory': [ownedBadge(enabled)],
            },
          );
        },
      );
      final snapshot = await shop.fetch();
      final entry = snapshot.inventory.single;
      await expectLater(
        shop.changeEquipment(snapshot, entry, equipped: false),
        throwsA(isA<NativeShopError>()),
      );
      expect(sent, isEmpty);
      await shop.changeEquipment(snapshot, entry, equipped: true);
      expect(sent, [(badge['id'], true)]);
    },
  );

  testWidgets('cancel sends nothing; ambiguous response only refreshes once', (
    tester,
  ) async {
    var loads = 0;
    var writes = 0;
    final shop = NativeShop(
      load: () async {
        loads++;
        return (200, catalog(items: [badge], owned: [ownedBadge(writes > 0)]));
      },
      setEquipped: (id, enabled) async {
        writes++;
        return (503, {'error': 'private provider message'});
      },
    );
    await tester.pumpWidget(MaterialApp(home: NativeShopScreen(shop: shop)));
    await tester.tap(find.text('Open Shop'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Inventory'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Equip'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(writes, 0);
    expect(loads, 1);
    await tester.tap(find.text('Equip'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Equip'));
    await tester.pumpAndSettle();
    expect(writes, 1);
    expect(loads, 2);
    expect(
      find.text(
        'Equipment change was not confirmed. Check your refreshed inventory.',
      ),
      findsOneWidget,
    );
    expect(find.text('private provider message'), findsNothing);
    expect(find.text('Unequip'), findsOneWidget);
  });

  test(
    'keeps server authoritative in-game prices and Nitro membership',
    () async {
      final offer = await NativeShop(
        load: () async => (200, catalog()),
      ).fetch();
      expect(offer.catalog.single.price, 10000);
      expect(offer.catalog.single.rebate, 5000);
      expect(offer.hasNitro, isFalse);
      final free = await NativeShop(
        load: () async => (
          200,
          catalog(
            items: [
              {...nitro, 'freeClaim': true, 'price': 0, 'rebate': 0},
            ],
          ),
        ),
      ).fetch();
      expect(free.catalog.single.freeClaim, isTrue);
      expect(free.hasNitro, isFalse);
      final owned = await NativeShop(
        load: () async => (
          200,
          catalog(
            owned: [
              {'itemId': 'minecord-nitro', 'equipped': false, 'item': nitro},
            ],
          ),
        ),
      ).fetch();
      expect(owned.hasNitro, isTrue);
    },
  );

  test(
    'refuses other currencies, forged offers and mismatched inventory',
    () async {
      for (final data in [
        {
          ...catalog(),
          'currency': {'id': 'money', 'name': 'USD'},
        },
        catalog(items: [nitro, nitro]),
        catalog(
          items: [
            {...nitro, 'freeClaim': true},
          ],
        ),
        catalog(
          owned: [
            {'itemId': 'other', 'equipped': false, 'item': nitro},
          ],
        ),
      ]) {
        await expectLater(
          NativeShop(load: () async => (200, data)).fetch(),
          throwsA(isA<NativeShopError>()),
        );
      }
    },
  );

  testWidgets('opening the route never requests starter credits', (
    tester,
  ) async {
    var loads = 0;
    final shop = NativeShop(
      load: () async {
        loads++;
        return (200, catalog());
      },
    );
    await tester.pumpWidget(MaterialApp(home: NativeShopScreen(shop: shop)));
    await tester.pumpAndSettle();
    expect(loads, 0);
    expect(find.textContaining('one-time starter MineCreds'), findsOneWidget);
    await tester.tap(find.text('Open Shop'));
    await tester.pumpAndSettle();
    expect(loads, 1);
    expect(find.text('10,000 MineCreds'), findsOneWidget);
    expect(find.text('One-time rebate: 5,000 MineCreds'), findsOneWidget);
    expect(find.byType(Image), findsNothing);
    await tester.tap(find.text('Inventory'));
    await tester.pumpAndSettle();
    expect(find.text('Your inventory is empty.'), findsOneWidget);
    expect(loads, 1);
  });
}
