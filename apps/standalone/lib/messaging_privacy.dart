/// Messaging preferences for the currently signed-in MineCord account.
///
/// The server uses `allowSharedServerDMs` as the wire name for historical
/// compatibility. It now controls DMs from anyone who knows the exact
/// username, not only people on a shared server.
final class MessagingPrivacy {
  const MessagingPrivacy({
    required this.disableNonFriendDMs,
    required this.disableIncomingFriendRequests,
    this.blockedUsers = const [],
    this.mutedUsers,
  });

  factory MessagingPrivacy.fromJson(Map<String, dynamic> json) {
    final allowNonFriendDMs = json['allowSharedServerDMs'];
    final disableFriendRequests = json['disableIncomingFriendRequests'];
    if (allowNonFriendDMs is! bool || disableFriendRequests is! bool) {
      throw const FormatException('Invalid messaging privacy response.');
    }
    return MessagingPrivacy(
      disableNonFriendDMs: !allowNonFriendDMs,
      disableIncomingFriendRequests: disableFriendRequests,
      blockedUsers: _usernames(json['blockedUsers']),
      mutedUsers: json['mutedUsers'] == null
          ? null
          : _usernames(json['mutedUsers']),
    );
  }

  static List<String> _usernames(Object? raw) {
    if (raw == null) return const [];
    if (raw is! List ||
        raw.length > 500 ||
        raw.any(
          (user) => user is! String || user.isEmpty || user.length > 32,
        )) {
      throw const FormatException('Invalid account privacy list.');
    }
    return List.unmodifiable(raw.cast<String>());
  }

  final List<String> blockedUsers;
  final List<String>? mutedUsers;
  bool blocks(String username) => blockedUsers.any(
    (candidate) => candidate.toLowerCase() == username.toLowerCase(),
  );
  bool mutes(String username) =>
      mutedUsers?.any(
        (candidate) => candidate.toLowerCase() == username.toLowerCase(),
      ) ==
      true;

  final bool disableNonFriendDMs;
  final bool disableIncomingFriendRequests;
}

/// Sends exactly one preference, so a stale screen cannot overwrite the
/// other preference changed from a different MineCord client.
final class MessagingPrivacyPatch {
  const MessagingPrivacyPatch.disableNonFriendDMs(bool value)
    : _field = 'allowSharedServerDMs',
      _value = !value;

  const MessagingPrivacyPatch.disableIncomingFriendRequests(bool value)
    : _field = 'disableIncomingFriendRequests',
      _value = value;

  final String _field;
  final bool _value;

  Map<String, dynamic> toJson() => {_field: _value};
}

/// Implement using the native API's existing signed-in HTTP transport.
///
/// Fetch and update map to GET and POST /api/direct-messages/privacy. The
/// successful response from either method contains both current preferences.
abstract interface class MessagingPrivacyApi {
  Future<MessagingPrivacy> fetchMessagingPrivacy();
  Future<MessagingPrivacy> updateMessagingPrivacy(MessagingPrivacyPatch patch);
}

/// Optional synchronized contacts controls from the current signed-in session.
abstract interface class MessagingContactPrivacyApi {
  MessagingPrivacy? get contactPrivacy;
  Stream<MessagingPrivacy> get contactPrivacyChanges;
  Future<MessagingPrivacy> setContactBlocked(String username, bool blocked);
  Future<MessagingPrivacy> setContactMuted(String username, bool muted);
}
