import 'dart:io';

enum MinecraftEdition {
  java('Java Edition'),
  bedrock('Bedrock Edition'),
  eaglercraft('Eaglercraft');

  const MinecraftEdition(this.label);
  final String label;

  static MinecraftEdition? parse(Object? value) {
    for (final edition in values) {
      if (value == edition.name) return edition;
    }
    return null;
  }
}

String? _label(Object? value, int length) {
  if (value is! String ||
      value.trim().isEmpty ||
      value.length > length ||
      RegExp(
        r'[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]',
      ).hasMatch(value)) {
    return null;
  }
  return value.trim();
}

String? _serverHost(Object? value) {
  if (value is! String || value.length > 253) return null;
  final unwrapped = value.startsWith('[') && value.endsWith(']')
      ? value.substring(1, value.length - 1)
      : value;
  if (!unwrapped.contains('%') && InternetAddress.tryParse(unwrapped) != null) {
    return unwrapped;
  }
  final dns = value.endsWith('.')
      ? value.substring(0, value.length - 1)
      : value;
  final label = RegExp(r'^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$');
  return dns.split('.').every(label.hasMatch) ? value : null;
}

final class MinecraftWorld {
  const MinecraftWorld._(
    this.edition,
    this.name,
    this.address,
    this.port,
    this.sharedBy,
    this.bookmarkId,
  );

  final MinecraftEdition edition;
  final String name;
  final String? address;
  final int? port;
  final String? sharedBy;
  final String? bookmarkId;
  bool get isShared => sharedBy != null;

  int? get bedrockPort =>
      edition == MinecraftEdition.bedrock ? port ?? 19132 : null;

  static MinecraftWorld? parse(Map<String, dynamic> record) {
    final edition = MinecraftEdition.parse(record['edition']);
    final name = _label(record['name'], 128);
    if (edition == null || name == null) return null;
    // Shared copies use the recipient as owner, so ownership alone cannot
    // identify entries sent by friends. Trust only both server markers.
    final source = _label(record['sharedFrom'], 128);
    final sender = record['sharedBy'];
    final sharedBy =
        source != null &&
            sender is String &&
            RegExp(r'^[A-Za-z0-9_-]{3,24}$').hasMatch(sender)
        ? sender
        : null;
    // A shared Eaglercraft URL can contain query secrets or point anywhere.
    // The native client intentionally does not display, copy or open it.
    if (edition == MinecraftEdition.eaglercraft) {
      return MinecraftWorld._(edition, name, null, null, sharedBy, null);
    }
    final address = record['address'];
    final explicit = record['port'];
    if (explicit != null &&
        (explicit is! int || explicit < 1 || explicit > 65535)) {
      return null;
    }
    int? port = explicit as int?;
    var host = _serverHost(address);
    // Older entries may store hostname:port directly. Reconcile it with the
    // separate port instead of copying a malformed or ambiguous endpoint.
    if (host == null && address is String) {
      final split = address.split(':');
      if (split.length == 2 && RegExp(r'^[0-9]{1,5}$').hasMatch(split[1])) {
        final legacyPort = int.parse(split[1]);
        if (legacyPort < 1 ||
            legacyPort > 65535 ||
            (port != null && port != legacyPort))
          return null;
        port = legacyPort;
        host = _serverHost(split[0]);
      }
    }
    final id = record['id'];
    final bookmarkId =
        source == null &&
            id is String &&
            RegExp(r'^gs-[a-z0-9]{1,20}-[a-f0-9]{8}$').hasMatch(id)
        ? id
        : null;
    return host == null
        ? null
        : MinecraftWorld._(edition, name, host, port, sharedBy, bookmarkId);
  }

  String? get javaDirectConnect {
    final host = address;
    if (edition != MinecraftEdition.java || host == null) return null;
    final formatted = host.contains(':') ? '[$host]' : host;
    return port == null ? formatted : '$formatted:$port';
  }
}

final class MinecraftLinkedAccount {
  const MinecraftLinkedAccount._(this.edition, this.username, this.verified);

  final MinecraftEdition edition;
  final String username;
  final bool verified;

  static MinecraftLinkedAccount? parse(Map<String, dynamic> record) {
    final edition = MinecraftEdition.parse(record['edition']);
    final username = _label(record['username'], 64);
    if (edition == null || username == null) return null;
    // Trust only the explicit server-provided result, never raw metadata.
    return MinecraftLinkedAccount._(
      edition,
      username,
      edition != MinecraftEdition.eaglercraft && record['verified'] == true,
    );
  }
}

abstract interface class MinecraftHubApi {
  Future<List<MinecraftWorld>> fetchMinecraftWorlds();
  Future<List<MinecraftLinkedAccount>> fetchMinecraftAccounts();
}

/// A private server bookmark. This does not run Minecraft or share the entry.
final class MinecraftWorldDraft {
  const MinecraftWorldDraft._(this.edition, this.name, this.host, this.port);
  final MinecraftEdition edition;
  final String name;
  final String host;
  final int? port;

  static MinecraftWorldDraft? parse(
    MinecraftEdition edition,
    String name,
    String address,
    String portText,
  ) {
    final title = _label(name, 64);
    final host = _serverHost(address.trim());
    final portInput = portText.trim();
    final port = RegExp(r'^\d{1,5}$').hasMatch(portInput)
        ? int.tryParse(portInput)
        : null;
    if (title == null ||
        edition == MinecraftEdition.eaglercraft ||
        host == null ||
        host.contains(':') ||
        (portInput.isNotEmpty && (port == null || port < 1 || port > 65535))) {
      return null;
    }
    return MinecraftWorldDraft._(edition, title, host, port);
  }

  bool matches(MinecraftWorld world) =>
      world.edition == edition &&
      world.name == name &&
      world.address == host &&
      world.port == port &&
      !world.isShared;
}

abstract interface class MinecraftWorldSaveApi {
  Future<MinecraftWorld> saveMinecraftWorld(MinecraftWorldDraft draft);
}

abstract interface class MinecraftWorldShareApi {
  Future<List<String>> fetchMinecraftShareFriends();
  Future<bool> shareMinecraftBookmark(MinecraftWorld world, String username);
}

abstract interface class MinecraftLinkApi {
  Future<bool> supportsMinecraftLink();
  Future<Uri> prepareMinecraftLink(MinecraftEdition edition);
}
