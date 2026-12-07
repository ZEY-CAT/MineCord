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
    'purchases require the verified quote and validate the exact receipt',
    () async {
      final requests = <NativeShopPurchaseRequest>[];
      var quoted = false;
      var badReceipt = false;
      final shop = NativeShop(
        load: () async => (
          200,
          {
            ...catalog(),
            'balance': 10000,
            if (quoted) 'purchaseQuoteVersion': 1,
          },
        ),
        submitPurchase: (request) async {
          requests.add(request);
          return (
            201,
            {
              'transaction': {
                'id': 'txn-purchase',
                'itemId': nitro['id'],
                'kind': 'purchase',
                'amount': badReceipt ? -9999 : -10000,
                'idempotencyKey': request.idempotencyKey,
              },
              'rebate': {
                'purchaseId': 'txn-purchase',
                'itemId': nitro['id'],
                'kind': 'nitro_rebate',
                'amount': 5000,
              },
              'inventory': [
                {'itemId': nitro['id'], 'item': nitro, 'equipped': false},
              ],
              'balance': 5000,
              'replayed': false,
            },
          );
        },
      );
      var snapshot = await shop.fetch();
      expect(shop.purchaseQuote(snapshot, snapshot.catalog.single), isNull);
      quoted = true;
      snapshot = await shop.fetch();
      final quote = shop.purchaseQuote(snapshot, snapshot.catalog.single)!;
      expect((quote.debit, quote.rebate), (10000, 5000));
      expect((await shop.purchase(snapshot, quote)).balance, 5000);
      final request = requests.single;
      expect(request.toJson()['quote'], {'price': 10000, 'rebate': 5000});
      expect(request.idempotencyKey, matches(RegExp(r'^[A-Za-z0-9_-]{32}$')));
      badReceipt = true;
      await expectLater(
        shop.purchase(snapshot, quote),
        throwsA(isA<NativeShopError>()),
      );
      expect(requests, hasLength(2));
      expect(requests.last.idempotencyKey, isNot(request.idempotencyKey));
    },
  );

  testWidgets(
    'confirmation shows exact debit and lost receipt only refreshes',
    (tester) async {
      var loads = 0;
      var writes = 0;
      final shop = NativeShop(
        load: () async {
          loads++;
          return (
            200,
            {...catalog(), 'balance': 10000, 'purchaseQuoteVersion': 1},
          );
        },
        submitPurchase: (request) async {
          writes++;
          throw StateError('Lost receipt');
        },
      );
      await tester.pumpWidget(MaterialApp(home: NativeShopScreen(shop: shop)));
      await tester.tap(find.text('Open Shop'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Review purchase'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Debit: 10,000 MineCreds'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(writes, 0);
      await tester.tap(find.text('Review purchase'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Confirm purchase'));
      await tester.pumpAndSettle();
      expect(writes, 1);
      expect(loads, 2);
      expect(find.text('Review purchase'), findsNothing);
      expect(
        find.text('A purchase was already attempted. No retry was sent.'),
        findsOneWidget,
      );
      expect(find.text('MineCord Nitro is now owned.'), findsNothing);
    },
  );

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
