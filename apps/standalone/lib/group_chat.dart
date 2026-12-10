import 'minecord_api.dart';

/// Connect to the existing session-bound, serialized socket; never start a
/// second connection or store another copy of the account's credentials.
typedef GroupExchange =
    Future<MineCordRecord> Function(
      MineCordRecord command,
      bool Function(MineCordRecord) matches, {
      required String timeoutMessage,
      required bool acceptUntaggedErrors,
    });

final class GroupConversation {
  GroupConversation._(this.id, this.name, this.owner, this.members);

  final String id;
  final String name;
  final String owner;
  final List<String> members;

  factory GroupConversation.fromRecord(Object? value) {
    if (value case {
      'id': final String id,
      'name': final String name,
      'owner': final String owner,
      'members': final List<dynamic> members,
    } when id.isNotEmpty && members.every((value) => value is String)) {
      return GroupConversation._(id, name, owner, List.unmodifiable(members));
    }
    throw const MineCordException('MineCord returned an invalid group.');
  }
}

final class GroupFriend {
  const GroupFriend(this.username, this.displayName);
  final String username;
  final String displayName;
}

final class GroupDirectory {
  GroupDirectory._(this.username, this.groups, this.friends, this.unread);
  final String username;
  final List<GroupConversation> groups;
  final List<GroupFriend> friends;
  final Map<String, int> unread;
}

/// Supply a wrapper around the existing authenticated exchange (including its
/// request queue), and allocate send IDs from the same sequence as DMs.
final class GroupChat {
  const GroupChat({
    required GroupExchange exchange,
    required String Function() nextMessageId,
    this.events = const Stream.empty(),
    this.reporting,
  }) : _exchange = exchange,
       _nextMessageId = nextMessageId;

  /// Optional broadcasts from the same authenticated connection. The
  /// adapter should not forward events from closed or previous sessions.
  final Stream<MineCordRecord> events;
  final ExtendedReportingApi? reporting;

  final GroupExchange _exchange;
  final String Function() _nextMessageId;

  Future<GroupDirectory> directory() async {
    final ready = await _exchange(
      {'type': 'hello'},
      (event) => event['type'] == 'ready',
      timeoutMessage: 'Could not load group chats. Try again.',
      acceptUntaggedErrors: true,
    );
    final me = ready['me'];
    final groups = ready['groupDms'];
    final accepted = ready['friends'];
    final profiles = ready['members'];
    final counts = ready['groupUnread'];
    if (me is! MineCordRecord ||
        me['username'] is! String ||
        groups is! List ||
        accepted is! List ||
        profiles is! MineCordRecord) {
      throw const MineCordException('MineCord returned an invalid directory.');
    }
    final usernames = accepted.whereType<String>().toSet()
      ..remove(me['username']);
    return GroupDirectory._(
      me['username'] as String,
      List.unmodifiable(groups.map(GroupConversation.fromRecord)),
      List.unmodifiable(
        usernames.map((username) {
          final profile = profiles[username];
          final label = profile is MineCordRecord
              ? profile['displayName']
              : null;
          return GroupFriend(username, label is String ? label : username);
        }),
      ),
      Map.unmodifiable({
        if (counts is MineCordRecord)
          for (final entry in counts.entries)
            if (entry.value is int && (entry.value as int) > 0)
              entry.key: entry.value as int,
      }),
    );
  }

  Future<GroupConversation> create(
    GroupDirectory directory,
    Iterable<String> selected, {
    String name = '',
  }) async {
    final members = selected.toSet();
    final allowed = directory.friends.map((friend) => friend.username).toSet();
    if (members.length < 2 ||
        members.length > 9 ||
        !allowed.containsAll(members)) {
      throw const MineCordException('Choose 2 to 9 accepted friends.');
    }
    final title = name.trim();
    if (title.length > 40) {
      throw const MineCordException('Use up to 40 characters for the name.');
    }
    final existing = directory.groups.map((group) => group.id).toSet();
    final event = await _exchange(
      {'type': 'group_dm_create', 'members': members.toList(), 'name': title},
      (event) {
        if (event['type'] == 'error' &&
            event['code'] == 'guidelines_required') {
          return true;
        }
        if (event['type'] != 'group_dm_created') return false;
        final group = event['group'];
        if (group is! MineCordRecord || group['members'] is! List) return false;
        final received = (group['members'] as List).toSet();
        return group['owner'] == directory.username &&
            !existing.contains(group['id']) &&
            received.contains(directory.username) &&
            received.length == members.length + 1 &&
            received.containsAll(members) &&
            (title.isEmpty || group['name'] == title);
      },
      timeoutMessage: 'Creation is unconfirmed. Refresh before trying again.',
      acceptUntaggedErrors: true,
    );
    return GroupConversation.fromRecord(event['group']);
  }

  Future<List<MineCordRecord>> history(String id) async {
    final event = await _exchange(
      {'type': 'group_dm_history', 'groupId': id},
      (event) =>
          event['type'] == 'group_dm_history' &&
          event['group'] is MineCordRecord &&
          (event['group'] as MineCordRecord)['id'] == id,
      timeoutMessage: 'Could not load this group chat. Try again.',
      acceptUntaggedErrors: true,
    );
    final messages = event['messages'];
    if (messages is! List ||
        messages.any(
          (item) =>
              item is! MineCordRecord ||
              item['from'] is! String ||
              item['text'] is! String,
        )) {
      throw const MineCordException('MineCord returned invalid group history.');
    }
    return List.unmodifiable(messages.cast<MineCordRecord>());
  }

  Future<void> markRead(String id) async {
    await _exchange(
      {'type': 'group_dm_read', 'groupId': id},
      (event) =>
          event['type'] == 'group_dm_unread' &&
          event['groupId'] == id &&
          event['count'] == 0,
      timeoutMessage: 'MineCord did not confirm the read status.',
      acceptUntaggedErrors: false,
    );
  }

  /// Broadcasts are not confirmations: only accept the matching ack emitted
  /// after server persistence succeeds. Never automatically resend.
  Future<void> send(String id, String text) async {
    if (text.trim().isEmpty || text.length > 2000) {
      throw const MineCordException(
        'Enter a message of up to 2,000 characters.',
      );
    }
    final clientId = _nextMessageId();
    final ack = await _exchange(
      {
        'type': 'group_dm_message',
        'groupId': id,
        'text': text,
        'clientMessageId': clientId,
      },
      (event) =>
          event['type'] == 'message_send_result' &&
          event['clientMessageId'] == clientId,
      timeoutMessage: 'Delivery is unconfirmed. Refresh before retrying.',
      acceptUntaggedErrors: false,
    );
    if (ack['ok'] != true) {
      final error = ack['error'];
      throw MineCordException(
        error is String ? error : 'MineCord could not save this message.',
      );
    }
  }
}
