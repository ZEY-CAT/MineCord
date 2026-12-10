typedef ReviewRecord = Map<String, dynamic>;

abstract interface class NativeModerationApi {
  bool get canReportServer;
  bool get canReviewReports;
  Stream<void> get moderationChanges;
  Future<void> reportServer(String serverId, String reason, String description);
  Future<List<ModerationReport>> fetchModerationReports();
  Future<void> resolveModerationReport(
    String reportId,
    ReviewDecision decision,
  );
}

enum ReviewDecision { reviewed, dismissed, removed }

final class ModerationReport {
  ModerationReport._({
    required this.id,
    required this.kind,
    required this.reason,
    this.subject,
    this.evidence,
    this.notes,
    required this.canRemove,
  });

  factory ModerationReport.fromJson(ReviewRecord record) {
    final id = record['reportId'];
    final kind = record['kind'];
    final reason = record['reason'];
    if (id is! String ||
        !_id.hasMatch(id) ||
        kind is! String ||
        !_kinds.contains(kind) ||
        reason is! String ||
        !const {
          'harassment',
          'hate',
          'spam',
          'privacy',
          'threat',
          'other',
        }.contains(reason)) {
      throw const FormatException('Malformed moderation record.');
    }
    final messageReport = const {'dm', 'channel', 'group'}.contains(kind);
    return ModerationReport._(
      id: id,
      kind: kind,
      reason: reason,
      subject: _field(record[kind == 'server' ? 'serverId' : 'subjectId'], 120),
      evidence: messageReport ? _field(record['messageText'], 2000) : null,
      notes: _field(record['description'], 500),
      canRemove: messageReport && record['canRemove'] == true,
    );
  }

  static final _id = RegExp(
    r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
    caseSensitive: false,
  );
  static const _kinds = {'channel', 'group', 'dm', 'user', 'server'};
  static bool validId(String id) => _id.hasMatch(id);
  static String? _field(Object? raw, int limit) =>
      raw is String && raw.isNotEmpty && raw.length <= limit ? raw : null;

  final String id, kind, reason;
  final String? subject, evidence, notes;
  final bool canRemove;
}
