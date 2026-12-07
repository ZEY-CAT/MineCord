/// Read-only Shop adapter. Its sole operation is the signed-in GET /api/shop;
/// the server can record an eligible account's one-time starter credit grant
/// when first opened. Call only after the user chooses to open the Shop.
final class NativeShop {
  const NativeShop({required this.load});
  final Future<(int, Map<String, dynamic>)> Function() load;

  Future<NativeShopSnapshot> fetch() async {
    final (status, data) = await load();
    if (status == 401 || status == 403) {
      throw const NativeShopError('Sign in again to open the Shop.');
    }
    if (status == 404 || status == 503) {
      throw const NativeShopError('The Shop is unavailable on this server.');
    }
    if (status != 200) {
      throw const NativeShopError('Could not open the Shop.');
    }
    return NativeShopSnapshot._parse(data);
  }
}

final class NativeShopError implements Exception {
  const NativeShopError(this.message);
  final String message;
}

const _invalid = NativeShopError('MineCord returned invalid Shop information.');
const _nitro = 'minecord-nitro';
final _itemId = RegExp(r'^[a-z0-9][a-z0-9-]{0,79}$');

final class NativeShopSnapshot {
  NativeShopSnapshot._({
    required this.balance,
    required this.unlimitedCredits,
    required this.canPurchase,
    required this.catalog,
    required this.inventory,
  });

  final int balance;
  final bool unlimitedCredits;
  final bool canPurchase;
  final List<NativeShopItem> catalog;
  final List<NativeShopInventoryItem> inventory;

  bool get hasNitro => inventory.any((entry) => entry.id == _nitro);

  factory NativeShopSnapshot._parse(Map<String, dynamic> data) {
    final currency = _map(data['currency']);
    // Do not display an unrecognized currency as MineCreds.
    if (currency['id'] != 'demo_credits' || currency['name'] != 'MineCreds') {
      throw _invalid;
    }
    final catalog = _unique(
      data['catalog'],
      NativeShopItem._parse,
      (item) => item.id,
    );
    final inventory = _unique(
      data['inventory'],
      NativeShopInventoryItem._parse,
      (item) => item.id,
    );
    return NativeShopSnapshot._(
      balance: _credits(data['balance']),
      unlimitedCredits: _boolean(data['unlimitedCredits']),
      canPurchase: _boolean(data['canPurchase']),
      catalog: catalog,
      inventory: inventory,
    );
  }
}

final class NativeShopItem {
  const NativeShopItem._({
    required this.id,
    required this.category,
    required this.name,
    required this.description,
    required this.price,
    required this.rebate,
    required this.freeClaim,
  });

  final String id;
  final String category;
  final String name;
  final String description;
  final int price;
  final int rebate;
  final bool freeClaim;
  bool get isNitro => id == _nitro;

  factory NativeShopItem._parse(Object? row) {
    final record = _map(row);
    final id = _id(record['id']);
    final price = _credits(record['price']);
    final rebate = _credits(record['rebate'] ?? 0);
    final freeClaim = _boolean(record['freeClaim'] ?? false);
    if ((freeClaim && (id != _nitro || price != 0 || rebate != 0)) ||
        rebate > price) {
      throw _invalid;
    }
    return NativeShopItem._(
      id: id,
      category: _text(record['category'], 80),
      name: _text(record['name'], 100),
      description: _text(record['description'], 600),
      price: price,
      rebate: rebate,
      freeClaim: freeClaim,
    );
  }
}

final class NativeShopInventoryItem {
  const NativeShopInventoryItem._(this.id, this.item, this.equipped);
  final String id;
  final NativeShopItem? item;
  final bool equipped;
  bool get isNitro => id == _nitro;

  factory NativeShopInventoryItem._parse(Object? row) {
    final record = _map(row);
    final id = _id(record['itemId']);
    final item = record['item'] == null
        ? null
        : NativeShopItem._parse(record['item']);
    if (item != null && item.id != id) throw _invalid;
    return NativeShopInventoryItem._(id, item, _boolean(record['equipped']));
  }
}

List<T> _unique<T>(
  Object? value,
  T Function(Object?) parse,
  String Function(T) id,
) {
  if (value is! List || value.length > 200) throw _invalid;
  final used = <String>{};
  return List.unmodifiable(
    value.map((row) {
      final item = parse(row);
      if (!used.add(id(item))) throw _invalid;
      return item;
    }),
  );
}

Map<String, dynamic> _map(Object? value) {
  if (value is! Map<String, dynamic>) throw _invalid;
  return value;
}

String _text(Object? value, int max) {
  if (value is! String || value.length > max || value.trim().isEmpty) {
    throw _invalid;
  }
  return value.trim();
}

String _id(Object? value) {
  if (value is! String || !_itemId.hasMatch(value)) throw _invalid;
  return value;
}

bool _boolean(Object? value) {
  if (value is! bool) throw _invalid;
  return value;
}

int _credits(Object? value) {
  if (value is! int || value < 0 || value > 9007199254740991) throw _invalid;
  return value;
}
