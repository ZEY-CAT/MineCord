import 'package:flutter/material.dart';

import 'native_shop.dart';

/// Native catalog and owned inventory. There is no purchase, claim or equip
/// operation in this preview, and no load is started by opening the route.
final class NativeShopScreen extends StatefulWidget {
  const NativeShopScreen({super.key, required this.shop});
  final NativeShop shop;

  @override
  State<NativeShopScreen> createState() => _NativeShopScreenState();
}

final class _NativeShopScreenState extends State<NativeShopScreen> {
  Future<NativeShopSnapshot>? _result;
  bool _inventory = false;

  void _open() {
    final next = widget.shop.fetch();
    setState(() {
      _result = next;
    });
  }

  @override
  void didUpdateWidget(covariant NativeShopScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.shop, widget.shop)) {
      _result = null;
      _inventory = false;
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('MineCord Shop')),
    body: SafeArea(
      child: FutureBuilder<NativeShopSnapshot>(
        future: _result,
        builder: (context, snapshot) {
          if (_result == null) {
            return ListView(
              padding: const EdgeInsets.all(24),
              children: [
                const Text(
                  'Opening the Shop can add the one-time starter MineCreds '
                  'to your account if you’re eligible. MineCreds aren’t real money.',
                ),
                const SizedBox(height: 12),
                FilledButton(onPressed: _open, child: const Text('Open Shop')),
              ],
            );
          }
          if (snapshot.connectionState != ConnectionState.done) {
            return const Center(
              child: CircularProgressIndicator(semanticsLabel: 'Loading Shop'),
            );
          }
          if (snapshot.hasError) {
            final error = snapshot.error;
            return ListView(
              padding: const EdgeInsets.all(24),
              children: [
                Text(
                  error is NativeShopError
                      ? error.message
                      : 'Could not open the Shop.',
                ),
                const SizedBox(height: 12),
                OutlinedButton(
                  onPressed: _open,
                  child: const Text('Try again'),
                ),
              ],
            );
          }
          return _contents(snapshot.requireData);
        },
      ),
    ),
  );

  Widget _contents(NativeShopSnapshot data) {
    final owned = {for (final entry in data.inventory) entry.id};
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(
          data.unlimitedCredits
              ? 'Balance: Unlimited MineCreds'
              : 'Balance: ${_credits(data.balance)} MineCreds',
          style: Theme.of(context).textTheme.titleMedium,
        ),
        if (data.hasNitro) const Text('MineCord Nitro is active permanently.'),
        const Text(
          'Browse only. This preview can’t buy, claim, or equip items.',
        ),
        if (!data.canPurchase)
          const Text('Finish onboarding before buying or equipping cosmetics.'),
        const SizedBox(height: 12),
        Wrap(
          spacing: 8,
          children: [
            ChoiceChip(
              label: const Text('Catalog'),
              selected: !_inventory,
              onSelected: (_) => setState(() => _inventory = false),
            ),
            ChoiceChip(
              label: const Text('Inventory'),
              selected: _inventory,
              onSelected: (_) => setState(() => _inventory = true),
            ),
            TextButton(onPressed: _open, child: const Text('Refresh Shop')),
          ],
        ),
        const SizedBox(height: 8),
        if (_inventory) ...[
          if (data.inventory.isEmpty)
            const Text('Your inventory is empty.')
          else
            for (final entry in data.inventory)
              Card(
                child: ListTile(
                  title: Text(entry.item?.name ?? entry.id),
                  subtitle: Text(
                    entry.isNitro
                        ? 'Permanent membership'
                        : entry.equipped
                        ? 'Equipped'
                        : 'Not equipped',
                  ),
                ),
              ),
        ] else if (data.catalog.isEmpty)
          const Text('No catalog items are available.')
        else
          for (final item in data.catalog)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      item.name,
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    Text(item.category),
                    const SizedBox(height: 8),
                    Text(item.description),
                    const SizedBox(height: 8),
                    if (owned.contains(item.id))
                      Text(item.isNitro ? 'Active permanently' : 'Owned')
                    else if (item.freeClaim)
                      const Text('Free for your account')
                    else ...[
                      Text('${_credits(item.price)} MineCreds'),
                      if (item.rebate > 0)
                        Text(
                          'One-time rebate: ${_credits(item.rebate)} MineCreds',
                        ),
                    ],
                  ],
                ),
              ),
            ),
      ],
    );
  }
}

String _credits(int value) {
  final digits = value.toString();
  final out = StringBuffer();
  for (var i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 == 0) out.write(',');
    out.write(digits[i]);
  }
  return out.toString();
}
