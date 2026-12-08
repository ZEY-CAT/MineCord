import 'package:flutter/material.dart';

import 'minecord_api.dart';

enum NativeInboxKind { directMessage, groupMessage, missedCall, profilePing }

/// Inbox projections deliberately hold no private message text or media.
@immutable
class NativeInboxEntry {
  const NativeInboxEntry({
    required this.kind,
    required this.id,
    required this.person,
    this.unread = 1,
    this.at,
  });

  final NativeInboxKind kind;
  final String id;
  final String person;
  final int unread;
  final DateTime? at;
}

/// Consumes the existing authenticated socket frames. The native API retains
/// ownership of the socket and credentials. Call [startSession] when accepting
/// a login and when signing out, before accepting frames for the new account.
class NativeInboxController extends ChangeNotifier {
  NativeInboxController({
    Future<List<MineCordRecord>> Function()? loadMissedCalls,
    DateTime Function()? clock,
  }) : _loadMissedCalls = loadMissedCalls,
       _clock = clock ?? DateTime.now;

  static final _username = RegExp(r'^[a-zA-Z0-9_-]{3,24}$');
  static final _identifier = RegExp(r'^[a-zA-Z0-9_-]{1,96}$');
  static const _maxCalls = 25; // Server missed-call retention.
  static const _maxPings = 20;

  final Future<List<MineCordRecord>> Function()? _loadMissedCalls;
  final DateTime Function() _clock;
  final _direct = <String, NativeInboxEntry>{};
  final _groups = <String, NativeInboxEntry>{};
  final _pings = <String, NativeInboxEntry>{};
  final _pingSeen = <String, DateTime>{};
  final _dismissedCallIds = <String>{};
  List<NativeInboxEntry> _calls = [];
  String? _account;
  int _generation = 0;
  bool _disposed = false;
  bool _loading = false;
  bool _missedCallsUnavailable = false;

  bool get supportsMissedCalls => _loadMissedCalls != null;
  bool get loadingMissedCalls => _loading;
  bool get missedCallsUnavailable => _missedCallsUnavailable;
  int get unreadCount =>
      _direct.values.fold<int>(0, (total, item) => total + item.unread) +
      _groups.values.fold<int>(0, (total, item) => total + item.unread) +
      _pings.length +
      _calls.length;

  List<NativeInboxEntry> get entries {
    final rows = [
      ..._direct.values,
      ..._groups.values,
      ..._pings.values,
      ..._calls,
    ];
    rows.sort((a, b) {
      final order = (b.at?.millisecondsSinceEpoch ?? 0).compareTo(
        a.at?.millisecondsSinceEpoch ?? 0,
      );
      return order == 0 ? a.person.compareTo(b.person) : order;
    });
    return List.unmodifiable(rows);
  }

  int unreadFor(String peer) => _direct[peer.toLowerCase()]?.unread ?? 0;

  void startSession(String? username) {
    if (_disposed) return;
    _generation++;
    _account = _name(username);
    _direct.clear();
    _groups.clear();
    _pings.clear();
    _pingSeen.clear();
    _dismissedCallIds.clear();
    _calls = [];
    _loading = false;
    _missedCallsUnavailable = false;
    notifyListeners();
  }

  static String? _name(Object? value) =>
      value is String && _username.hasMatch(value) ? value : null;

  static int? _count(Object? value) =>
      value is int && value >= 0 ? value : null;

  static DateTime? _time(Object? value) =>
      value is int && value > 0 && value <= 8640000000000000
      ? DateTime.fromMillisecondsSinceEpoch(value)
      : null;

  bool _isSelf(String name) => name.toLowerCase() == _account?.toLowerCase();

  bool _setUnread(String peer, int count, [DateTime? at]) => _setUnreadEntry(
    _direct,
    NativeInboxKind.directMessage,
    peer.toLowerCase(),
    peer,
    count,
    at,
  );

  bool _setUnreadEntry(
    Map<String, NativeInboxEntry> inbox,
    NativeInboxKind kind,
    String key,
    String label,
    int count, [
    DateTime? at,
  ]) {
    final previous = inbox[key];
    if (count == 0) return inbox.remove(key) != null;
    final latest = at ?? previous?.at;
    if (previous?.unread == count &&
        previous?.at == latest &&
        previous?.person == label)
      return false;
    inbox[key] = NativeInboxEntry(
      kind: kind,
      id: key,
      person: label,
      unread: count,
      at: latest,
    );
    return true;
  }

  ({String id, String label})? _eligibleGroup(Object? value, {String? sender}) {
    if (value
        case {
          'id': final String id,
          'name': final String label,
          'members': final List<dynamic> members,
        }
        when _identifier.hasMatch(id) &&
            label.trim().isNotEmpty &&
            // Three 32-character display names can form the server's default.
            label.length <= 128 &&
            !label.runes.any(
              (rune) => rune < 32 || (rune >= 127 && rune <= 159),
            ) &&
            members.any((member) => member is String && _isSelf(member)) &&
            (sender == null || members.contains(sender))) {
      return (id: id, label: label);
    }
    return null;
  }

  bool _groupSnapshot(Object? groups, Object? unread) {
    // Older supported servers may not advertise group notifications.
    if (groups is! List || unread is! MineCordRecord) return false;
    var changed = false;
    final present = <String>{};
    for (final value in groups) {
      final group = _eligibleGroup(value);
      if (group == null) continue;
      final count = _count(unread[group.id]);
      if (count == null || count == 0) continue;
      present.add(group.id);
      changed =
          _setUnreadEntry(
            _groups,
            NativeInboxKind.groupMessage,
            group.id,
            group.label,
            count,
          ) ||
          changed;
    }
    for (final key in _groups.keys.toList()) {
      if (!present.contains(key))
        changed = _groups.remove(key) != null || changed;
    }
    return changed;
  }

  /// Ready is authoritative after reconnect. Live message and read frames
  /// carry absolute unread totals; retries cannot double-count a message.
  void acceptFrame(MineCordRecord frame) {
    if (_disposed || _account == null) return;
    var changed = false;
    switch (frame['type']) {
      case 'ready':
        final own = frame['me'];
        final name = own is MineCordRecord ? _name(own['username']) : null;
        final snapshot = frame['dmUnread'];
        if (name == null || !_isSelf(name) || snapshot is! MineCordRecord)
          return;
        final peers = <String>{};
        for (final row in snapshot.entries) {
          final peer = _name(row.key);
          final count = _count(row.value);
          if (peer == null || _isSelf(peer) || count == null || count == 0)
            continue;
          peers.add(peer.toLowerCase());
          changed = _setUnread(peer, count) || changed;
        }
        for (final key in _direct.keys.toList()) {
          if (!peers.contains(key))
            changed = _direct.remove(key) != null || changed;
        }
        changed =
            _groupSnapshot(frame['groupDms'], frame['groupUnread']) || changed;
        break;
      case 'dm_unread':
        final peer = _name(frame['username']);
        final count = _count(frame['count']);
        if (peer == null || _isSelf(peer) || count == null) return;
        changed = _setUnread(peer, count);
        break;
      case 'dm':
        final item = frame['message'];
        final count = _count(frame['unread']);
        if (item is! MineCordRecord || count == null) return;
        final from = _name(item['from']);
        final to = _name(item['to']);
        if (from == null || _isSelf(from) || to == null || !_isSelf(to)) return;
        changed = _setUnread(from, count, _time(item['at']));
        break;
      case 'group_dm_message':
        final item = frame['message'];
        final count = _count(frame['unread']);
        final from = item is MineCordRecord ? _name(item['from']) : null;
        final group = _eligibleGroup(frame['group'], sender: from);
        // The sender's own broadcast has unread=0; it cannot mark older
        // messages read. Only the explicit read response or snapshot can.
        if (group == null ||
            frame['groupId'] != group.id ||
            item is! MineCordRecord ||
            from == null ||
            _isSelf(from) ||
            count == null ||
            count == 0)
          return;
        changed = _setUnreadEntry(
          _groups,
          NativeInboxKind.groupMessage,
          group.id,
          group.label,
          count,
          _time(item['at']),
        );
        break;
      case 'group_dm_updated':
        final group = _eligibleGroup(frame['group']);
        if (group == null) return;
        final previous = _groups[group.id];
        if (previous == null) return;
        changed = _setUnreadEntry(
          _groups,
          NativeInboxKind.groupMessage,
          group.id,
          group.label,
          previous.unread,
        );
        break;
      case 'group_dm_left':
        final id = frame['groupId'];
        if (id is! String) return;
        changed = _groups.remove(id) != null;
        break;
      case 'group_dm_unread':
        final id = frame['groupId'];
        final count = _count(frame['count']);
        if (id is! String || count == null) return;
        final group = _groups[id];
        if (group == null) return;
        changed = _setUnreadEntry(
          _groups,
          NativeInboxKind.groupMessage,
          id,
          group.person,
          count,
        );
        break;
      case 'profile_ping':
        final from = _name(frame['from']);
        if (from == null || _isSelf(from)) return;
        final key = from.toLowerCase();
        final received = _clock();
        const cooldown = Duration(seconds: 30);
        _pingSeen.removeWhere((_, at) => received.difference(at) >= cooldown);
        if (_pingSeen.containsKey(key)) return;
        if (_pingSeen.length >= _maxPings) return;
        _pingSeen[key] = received;
        _pings.remove(key);
        if (_pings.length >= _maxPings) _pings.remove(_pings.keys.first);
        _pings[key] = NativeInboxEntry(
          kind: NativeInboxKind.profilePing,
          id: key,
          person: from,
          at: received,
        );
        changed = true;
        break;
    }
    if (changed) notifyListeners();
  }

  /// Inject an authenticated, same-origin GET /api/calls/missed loader.
  /// Delayed responses are discarded after sign-out or account changes.
  Future<void> refreshMissedCalls() async {
    if (_disposed || _account == null || !supportsMissedCalls || _loading)
      return;
    final generation = _generation;
    _loading = true;
    _missedCallsUnavailable = false;
    notifyListeners();
    try {
      final records = await _loadMissedCalls!();
      if (_disposed || _generation != generation) return;
      final found = <String, NativeInboxEntry>{};
      for (final record in records.take(_maxCalls)) {
        final id = record['callId'];
        final from = _name(record['from']);
        if (id is! String ||
            !_identifier.hasMatch(id) ||
            from == null ||
            _isSelf(from))
          continue;
        found.putIfAbsent(
          id,
          () => NativeInboxEntry(
            kind: NativeInboxKind.missedCall,
            id: id,
            person: from,
            at: _time(record['at']),
          ),
        );
      }
      _dismissedCallIds.removeWhere((id) => !found.containsKey(id));
      _calls = found.values
          .where((item) => !_dismissedCallIds.contains(item.id))
          .toList();
    } catch (_) {
      if (!_disposed && _generation == generation)
        _missedCallsUnavailable = true;
    } finally {
      if (!_disposed && _generation == generation) {
        _loading = false;
        notifyListeners();
      }
    }
  }

  /// Dismissing a ping/call only clears it from this session's Inbox. DMs
  /// are cleared solely by the server's read-cursor response.
  void dismiss(NativeInboxEntry entry) {
    if (_disposed) return;
    var changed = false;
    switch (entry.kind) {
      case NativeInboxKind.directMessage:
      case NativeInboxKind.groupMessage:
        return;
      case NativeInboxKind.missedCall:
        if (_calls.any((item) => identical(item, entry))) {
          _dismissedCallIds.add(entry.id);
          _calls.remove(entry);
          changed = true;
        }
        break;
      case NativeInboxKind.profilePing:
        if (identical(_pings[entry.id], entry)) {
          _pings.remove(entry.id);
          changed = true;
        }
        break;
    }
    if (changed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _generation++;
    _account = null;
    _direct.clear();
    _groups.clear();
    _pings.clear();
    _pingSeen.clear();
    _calls = [];
    _dismissedCallIds.clear();
    super.dispose();
  }
}

/// An in-app inbox, not an OS notification service. [openDirect] must open an
/// eligible conversation and issue dm_read only once it is actually visible.
class NativeInboxButton extends StatelessWidget {
  const NativeInboxButton({
    super.key,
    required this.controller,
    required this.openDirect,
    this.openGroup,
  });

  final NativeInboxController controller;
  final ValueChanged<String> openDirect;
  final ValueChanged<String>? openGroup;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: controller,
    builder: (context, child) {
      final count = controller.unreadCount;
      return IconButton(
        tooltip: count == 0 ? 'Inbox' : 'Inbox, $count unread',
        onPressed: () async {
          final generation = controller._generation;
          final entry = await showDialog<NativeInboxEntry>(
            context: context,
            builder: (_) => NativeInboxDialog(
              controller: controller,
              canOpenGroups: openGroup != null,
            ),
          );
          if (context.mounted &&
              entry != null &&
              controller._generation == generation) {
            if (entry.kind == NativeInboxKind.directMessage)
              openDirect(entry.person);
            if (entry.kind == NativeInboxKind.groupMessage)
              openGroup?.call(entry.id);
          }
        },
        icon: Badge(
          isLabelVisible: count > 0,
          label: Text(count > 99 ? '99+' : '$count'),
          child: const Icon(Icons.inbox_outlined),
        ),
      );
    },
  );
}

class NativeInboxDialog extends StatefulWidget {
  const NativeInboxDialog({
    super.key,
    required this.controller,
    this.canOpenGroups = false,
  });
  final NativeInboxController controller;
  final bool canOpenGroups;

  @override
  State<NativeInboxDialog> createState() => _NativeInboxDialogState();
}

class _NativeInboxDialogState extends State<NativeInboxDialog> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) widget.controller.refreshMissedCalls();
    });
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.controller,
    builder: (context, child) {
      final inbox = widget.controller;
      final items = inbox.entries;
      return AlertDialog(
        title: const Text('Inbox'),
        content: SizedBox(
          width: 380,
          height: 320,
          child: Column(
            children: [
              if (inbox.loadingMissedCalls) const LinearProgressIndicator(),
              if (inbox.missedCallsUnavailable)
                Row(
                  children: [
                    const Expanded(child: Text('Missed calls could not load.')),
                    TextButton(
                      onPressed: inbox.refreshMissedCalls,
                      child: const Text('Retry'),
                    ),
                  ],
                ),
              Expanded(
                child: items.isEmpty
                    ? const Center(child: Text('No notifications yet.'))
                    : ListView.builder(
                        itemCount: items.length,
                        itemBuilder: (context, index) {
                          final entry = items[index];
                          final isGroup =
                              entry.kind == NativeInboxKind.groupMessage;
                          final isMessage =
                              isGroup ||
                              entry.kind == NativeInboxKind.directMessage;
                          return ListTile(
                            leading: Icon(switch (entry.kind) {
                              NativeInboxKind.directMessage =>
                                Icons.chat_bubble_outline,
                              NativeInboxKind.groupMessage =>
                                Icons.groups_outlined,
                              NativeInboxKind.missedCall =>
                                Icons.phone_missed_outlined,
                              NativeInboxKind.profilePing =>
                                Icons.notifications_active_outlined,
                            }),
                            title: Text(
                              isGroup ? entry.person : '@${entry.person}',
                            ),
                            subtitle: Text(switch (entry.kind) {
                              NativeInboxKind.directMessage =>
                                entry.unread == 1
                                    ? '1 unread direct message'
                                    : '${entry.unread} unread direct messages',
                              NativeInboxKind.groupMessage =>
                                entry.unread == 1
                                    ? '1 unread group message'
                                    : '${entry.unread} unread group messages',
                              NativeInboxKind.missedCall => 'Missed call',
                              NativeInboxKind.profilePing => 'Pinged you',
                            }),
                            onTap:
                                isMessage && (!isGroup || widget.canOpenGroups)
                                ? () => Navigator.of(context).pop(entry)
                                : null,
                            trailing: isMessage
                                ? null
                                : IconButton(
                                    tooltip:
                                        'Dismiss ${entry.kind == NativeInboxKind.missedCall ? 'missed call' : 'ping'}',
                                    onPressed: () => inbox.dismiss(entry),
                                    icon: const Icon(Icons.close),
                                  ),
                          );
                        },
                      ),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(),
            child: const Text('Close inbox'),
          ),
        ],
      );
    },
  );
}
