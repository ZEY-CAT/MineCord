import 'package:flutter/foundation.dart' show mapEquals;
import 'package:flutter/material.dart';

import 'minecord_api.dart' show MineCordRecord;

/// Projects the authenticated server's recipient-filtered activity frames.
/// Nothing is persisted or taken from unfiltered profile/directory payloads.
class FriendActivityController extends ChangeNotifier {
  static final _username = RegExp(r'^[a-zA-Z0-9_-]{3,24}$');
  static const _titles = <String, String>{
    'java': 'Minecraft Java',
    'bedrock': 'Minecraft Bedrock',
    'eaglercraft': 'Eaglercraft',
    'roblox': 'Roblox',
    'fortnite': 'Fortnite',
    'rocket-league': 'Rocket League',
    'stardew-valley': 'Stardew Valley',
    'terraria': 'Terraria',
    'valorant': 'VALORANT',
    'among-us': 'Among Us',
    'minecord-chess': 'Chess',
    'minecord-snake': 'Snake',
    'minecord-flappy': 'Flappy',
    'minecord-paintball': 'Paintball',
  };

  String? _account;
  bool _ready = false;
  Set<String> _friends = {};
  Map<String, String> _titlesByFriend = {};

  static String? _name(Object? value) =>
      value is String && _username.hasMatch(value) ? value.toLowerCase() : null;

  static String? _title(Object? value) {
    if (value is! MineCordRecord ||
        value['active'] != true ||
        value['manual'] == true)
      return null;
    return _titles[value['game']];
  }

  String? titleFor(String username) => _titlesByFriend[_name(username)];

  void startSession(String? username) {
    _account = _name(username);
    _clear();
  }

  void _clear() {
    _ready = false;
    _friends = {};
    if (_titlesByFriend.isEmpty) return;
    _titlesByFriend = {};
    notifyListeners();
  }

  void acceptFrame(MineCordRecord frame) {
    if (_account == null) return;
    switch (frame['type']) {
      case 'call_transport_disconnected':
        // The reused authenticated chat socket also carries calling frames.
        _clear();
        return;
      case 'ready':
        final user = frame['me'];
        final friends = frame['friends'];
        if (user is! MineCordRecord ||
            _name(user['username']) != _account ||
            friends is! List) {
          _clear();
          return;
        }
        _ready = true;
        _friends = {
          for (final user in friends)
            if (_name(user) case final name? when name != _account) name,
        };
        final next = <String, String>{};
        final snapshot = frame['activities'];
        if (snapshot is MineCordRecord) {
          for (final entry in snapshot.entries) {
            final name = _name(entry.key);
            if (name != null && _friends.contains(name)) {
              if (_title(entry.value) case final title?) next[name] = title;
            }
          }
        }
        if (!mapEquals(next, _titlesByFriend)) {
          _titlesByFriend = next;
          notifyListeners();
        }
        return;
      case 'friend_status':
        if (!_ready) return;
        final name = _name(frame['user']);
        if (name == null || name == _account) return;
        if (frame['status'] == 'accepted') {
          _friends.add(name);
        } else if (frame['status'] == 'removed') {
          _friends.remove(name);
          if (_titlesByFriend.remove(name) != null) notifyListeners();
        }
        return;
      case 'activity_update':
        if (!_ready) return;
        final name = _name(frame['username']);
        if (name == null || !_friends.contains(name)) return;
        final title = _title(frame['activity']);
        if (title == _titlesByFriend[name]) return;
        if (title == null) {
          _titlesByFriend.remove(name);
        } else {
          _titlesByFriend[name] = title;
        }
        notifyListeners();
        return;
    }
  }
}

/// Native directory row. Activity is intentionally a text-only subtitle.
class FriendConversationTile extends StatelessWidget {
  const FriendConversationTile({
    super.key,
    required this.activity,
    required this.username,
    required this.name,
    required this.selected,
    required this.onTap,
  });

  final FriendActivityController activity;
  final String username, name;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: activity,
    builder: (context, child) {
      final title = activity.titleFor(username);
      return ListTile(
        selected: selected,
        leading: const Icon(Icons.chat_bubble_outline),
        title: child,
        subtitle: title == null
            ? null
            : Text(
                'Playing $title',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
        onTap: onTap,
      );
    },
    child: Text(name),
  );
}
