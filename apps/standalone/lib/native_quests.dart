/// Authenticated, read-only view of MineCord's available quests.
///
/// The binding supplies a session-bound GET /api/quests. This interface
/// accepts no URL, credentials, user ID, or request body.
final class NativeQuests {
  const NativeQuests({required this.load});
  final Future<(int, Map<String, dynamic>)> Function() load;

  Future<List<NativeQuest>> fetch() async {
    final (status, response) = await load();
    if (status == 401 || status == 403) {
      throw const NativeQuestError('Sign in again to view your quests.');
    }
    if (status == 404 || status == 501 || status == 503) {
      throw const NativeQuestError('Quests are unavailable on this server.');
    }
    if (status != 200) {
      throw const NativeQuestError('Could not load your quests.');
    }
    final rows = response['quests'];
    if (rows is! List || rows.length > 50) throw _invalid;
    final ids = <String>{};
    return List.unmodifiable(
      rows.map((row) {
        final quest = NativeQuest._parse(row);
        if (!ids.add(quest.id)) throw _invalid;
        return quest;
      }),
    );
  }
}

const _invalid = NativeQuestError('MineCord returned an invalid quest list.');

final class NativeQuestError implements Exception {
  const NativeQuestError(this.message);
  final String message;
}

final class NativeQuest {
  const NativeQuest._({
    required this.id,
    required this.title,
    required this.description,
    required this.reward,
    required this.available,
    required this.claimedReward,
  });

  final String id;
  final String title;
  final String description;
  final int reward;
  final bool available;
  final int? claimedReward;

  static final _id = RegExp(r'^[a-z0-9][a-z0-9-]{0,47}$');

  static NativeQuest _parse(Object? row) {
    if (row is! Map<String, dynamic>) throw _invalid;
    final id = row['id'];
    final title = _text(row['title'], 80);
    final description = _text(row['description'], 500);
    final reward = _credits(row['rewardCredits']);
    final claimed = row['claimedReward'] == null
        ? null
        : _credits(row['claimedReward']);
    final available = row['canClaim'];
    if (id is! String ||
        !_id.hasMatch(id) ||
        (available != null && available is! bool) ||
        (available == true && (reward == 0 || claimed != null))) {
      throw _invalid;
    }

    // Do not fetch configurable third-party artwork or consume owner-only
    // fields; the native client only needs quest text and reward status.
    return NativeQuest._(
      id: id,
      title: title,
      description: description,
      reward: reward,
      available: available == true,
      claimedReward: claimed,
    );
  }

  static String _text(Object? input, int maxLength) {
    if (input is! String || input.length > maxLength || input.trim().isEmpty) {
      throw _invalid;
    }
    return input.trim();
  }

  static int _credits(Object? input) {
    if (input is! int || input < 0 || input > 10000) throw _invalid;
    return input;
  }
}
