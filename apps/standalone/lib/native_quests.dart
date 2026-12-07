/// Authenticated view of MineCord's available quests and optional claims.
///
/// The binding supplies a session-bound GET /api/quests and optional POST
/// /api/quests/claim. No client price, balance or account ID is passed.
final class NativeQuests {
  const NativeQuests({required this.load, this.submitClaim});
  final Future<(int, Map<String, dynamic>)> Function() load;
  final Future<(int, Map<String, dynamic>)> Function(String)? submitClaim;

  bool get canSubmitClaims => submitClaim != null;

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

  Future<NativeQuestReceipt> claim(NativeQuest quest) async {
    final send = submitClaim;
    if (send == null ||
        !quest.available ||
        quest.reward <= 0 ||
        quest.claimedReward != null) {
      throw const NativeQuestError('This reward is not available to claim.');
    }

    // Exactly one attempt for the confirmation. Never resubmit after a lost
    // or malformed response; the screen re-reads status independently.
    final (status, data) = await send(quest.id);
    final replayed = data['replayed'];
    final reward = data['claimedReward'];
    final balance = data['balance'];
    if (data['questId'] != quest.id ||
        !((status == 200 && replayed == true) ||
            (status == 201 && replayed == false)) ||
        reward is! int ||
        reward != quest.reward ||
        balance is! int ||
        balance < reward ||
        balance > 9007199254740991) {
      throw const NativeQuestError(
        'Claim was not confirmed. Check the refreshed quest status.',
      );
    }
    return NativeQuestReceipt._(quest.id, reward, balance, replayed as bool);
  }
}

final class NativeQuestReceipt {
  const NativeQuestReceipt._(
    this.questId,
    this.reward,
    this.balance,
    this.replayed,
  );
  final String questId;
  final int reward;
  final int balance;
  final bool replayed;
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
