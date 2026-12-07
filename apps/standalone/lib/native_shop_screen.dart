import 'package:flutter/material.dart';

import 'native_shop.dart';

/// Native Shop. Equipment never spends credits; purchases require a server
/// quote and explicit MineCreds confirmation. Opening the route does not load.
final class NativeShopScreen extends StatefulWidget {
  const NativeShopScreen({super.key, required this.shop});
  final NativeShop shop;

  @override
  State<NativeShopScreen> createState() => _NativeShopScreenState();
}

final class _NativeShopScreenState extends State<NativeShopScreen> {
  Future<NativeShopSnapshot>? _result;
  bool _inventory = false;
  bool _changing = false;
  final _purchaseAttempts = <String>{};
  String? _feedback;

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
      _changing = false;
      _purchaseAttempts.clear();
      _feedback = null;
    }
  }

  Future<void> _confirmPurchase(
    NativeShopSnapshot snapshot,
    NativeShopQuote quote,
  ) async {
    final shop = widget.shop;
    final item = quote.item;
    if (_changing || _purchaseAttempts.contains(item.id)) return;
    setState(() {
      _changing = true;
    });
    try {
      final approved = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text(
            item.freeClaim
                ? 'Claim ${item.name} for free?'
                : 'Confirm ${item.name}',
          ),
          content: Text(
            [
              'Debit: ${_credits(quote.debit)} MineCreds',
              'One-time rebate: ${_credits(quote.rebate)} MineCreds',
              'No real money will be charged.',
            ].join('\n'),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: Text(
                item.freeClaim ? 'Confirm claim' : 'Confirm purchase',
              ),
            ),
          ],
        ),
      );
      if (approved != true || !mounted || !identical(widget.shop, shop)) return;
      String feedback;
      var allowNewQuote = false;
      try {
        final receipt = await shop.purchase(snapshot, quote);
        feedback = receipt.replayed
            ? '${item.name} was already confirmed.'
            : '${item.name} is now owned.';
      } catch (error) {
        feedback = error is NativeShopError
            ? error.message
            : 'Purchase was not confirmed. Check your refreshed inventory.';
        allowNewQuote = error is NativeShopError && error.quoteChanged;
      }
      if (!mounted || !identical(widget.shop, shop)) return;
      final refreshed = shop.fetch();
      setState(() {
        if (!allowNewQuote) _purchaseAttempts.add(item.id);
        _feedback = feedback;
        _result = refreshed;
      });
    } finally {
      if (mounted && identical(widget.shop, shop)) {
        setState(() {
          _changing = false;
        });
      }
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
                if (_feedback case final feedback?) Text(feedback),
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

  Future<void> _confirmEquipment(
    NativeShopSnapshot snapshot,
    NativeShopInventoryItem entry,
  ) async {
    if (_changing) return;
    final shop = widget.shop;
    final item = entry.item;
    if (item?.slot == null) return;
    final name = item!.name;
    final enable = !entry.equipped;
    final action = enable ? 'Equip' : 'Unequip';
    setState(() {
      _changing = true;
    });
    try {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text('$action $name?'),
          content: Text(
            enable
                ? 'This can replace a cosmetic in the same slot. No MineCreds will be spent.'
                : 'This only removes the cosmetic from its slot. It stays in your inventory.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: Text(action),
            ),
          ],
        ),
      );
      if (confirmed != true || !mounted || !identical(widget.shop, shop))
        return;
      String feedback;
      try {
        await shop.changeEquipment(snapshot, entry, equipped: enable);
        feedback = enable ? '$name equipped.' : '$name unequipped.';
      } catch (error) {
        feedback = error is NativeShopError
            ? error.message
            : 'Equipment change was not confirmed. Check your refreshed inventory.';
      }
      if (!mounted || !identical(widget.shop, shop)) return;
      final refreshed = shop.fetch();
      setState(() {
        _feedback = feedback;
        // Never assume a failed acknowledgement means the mutation failed.
        // Disable controls via the pending FutureBuilder until a fresh GET.
        _result = refreshed;
      });
    } finally {
      if (mounted && identical(widget.shop, shop)) {
        setState(() {
          _changing = false;
        });
      }
    }
  }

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
        Text(
          widget.shop.submitPurchase != null && data.exactPurchaseQuotes
              ? 'MineCreds are in-game credits. Purchases do not charge real money.'
              : widget.shop.canChangeEquipment
              ? 'You can equip owned cosmetics. Buying and claiming are not available here.'
              : 'Browse only. This preview can’t buy, claim, or equip items.',
        ),
        if (_feedback case final feedback?)
          Semantics(liveRegion: true, child: Text(feedback)),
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
            TextButton(
              onPressed: _changing ? null : _open,
              child: const Text('Refresh Shop'),
            ),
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
                  trailing:
                      widget.shop.canChangeEquipment &&
                          !entry.isNitro &&
                          entry.item?.slot != null
                      ? TextButton(
                          onPressed: _changing || !data.canPurchase
                              ? null
                              : () => _confirmEquipment(data, entry),
                          child: Text(entry.equipped ? 'Unequip' : 'Equip'),
                        )
                      : null,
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
                    if (!owned.contains(item.id) &&
                        _purchaseAttempts.contains(item.id))
                      const Text(
                        'A purchase was already attempted. No retry was sent.',
                      )
                    else if (widget.shop.purchaseQuote(data, item)
                        case final quote?)
                      TextButton(
                        onPressed: _changing
                            ? null
                            : () => _confirmPurchase(data, quote),
                        child: Text(
                          item.freeClaim
                              ? 'Review free Nitro claim'
                              : 'Review purchase',
                        ),
                      ),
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
