import 'dart:async';
import 'package:flutter/material.dart';

import 'moderation_review.dart';

class ModerationReviewScreen extends StatefulWidget {
  const ModerationReviewScreen({super.key, required this.api});

  final NativeModerationApi api;

  @override
  State<ModerationReviewScreen> createState() => _ModerationReviewScreenState();
}

class _ModerationReviewScreenState extends State<ModerationReviewScreen>
    with WidgetsBindingObserver {
  List<ModerationReport> _rows = const [];
  StreamSubscription<void>? _changes;
  bool _busy = false, _visible = true;
  int _generation = 0;
  String? _notice;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _changes = widget.api.moderationChanges.listen((_) {
      if (!mounted) return;
      if (!widget.api.canReviewReports) {
        _clear('Moderation review is unavailable.');
      } else if (_visible && !_busy) {
        unawaited(_load());
      }
    });
    unawaited(_load());
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // Hide sensitive review evidence even from the task switcher where Flutter
    // can redraw. Never keep a persistent copy or transfer it to notifications.
    _visible = state == AppLifecycleState.resumed;
    if (_visible) {
      unawaited(_load());
    } else {
      _clear();
    }
  }

  void _clear([String? notice]) {
    _generation++;
    setState(() {
      _rows = const [];
      _busy = false;
      _notice = notice;
    });
  }

  Future<void> _load({String? confirmed}) async {
    if (!_visible || !widget.api.canReviewReports) {
      _clear('Moderation review is unavailable.');
      return;
    }
    final g = ++_generation;
    setState(() {
      _busy = true;
      _rows = const [];
      _notice = confirmed;
    });
    try {
      final rows = await widget.api.fetchModerationReports();
      if (!mounted || g != _generation) return;
      if (!_visible || !widget.api.canReviewReports) {
        _clear('Moderation review is unavailable.');
        return;
      }
      setState(() => _rows = rows);
    } catch (_) {
      if (mounted && g == _generation) {
        _clear(
          confirmed == null
              ? 'Could not load the review queue. Refresh to try again.'
              : '$confirmed The queue could not be refreshed.',
        );
      }
    } finally {
      if (mounted && g == _generation) setState(() => _busy = false);
    }
  }

  Future<void> _decide(ModerationReport row, ReviewDecision decision) async {
    if (_busy ||
        !_visible ||
        !widget.api.canReviewReports ||
        !_rows.contains(row))
      return;
    final g = _generation;
    if (decision == ReviewDecision.removed) {
      if (!row.canRemove) return;
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Remove this message?'),
          content: const Text(
            'The selected message will no longer appear in its conversation. The decision is recorded.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Remove message'),
            ),
          ],
        ),
      );
      if (!mounted ||
          g != _generation ||
          confirmed != true ||
          !_visible ||
          _busy ||
          !widget.api.canReviewReports)
        return;
    }
    setState(() {
      _busy = true;
      _rows = const [];
      _notice = null;
    });
    try {
      await widget.api.resolveModerationReport(row.id, decision);
      if (mounted && g == _generation) {
        await _load(
          confirmed: decision == ReviewDecision.removed
              ? 'Message removed.'
              : 'Report updated.',
        );
      }
    } catch (_) {
      if (mounted && g == _generation) {
        _clear(
          'MineCord couldn’t confirm this decision. Refresh before trying again.',
        );
      }
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    unawaited(_changes?.cancel());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    const labels = {
      'user': 'User profile',
      'server': 'Server',
      'channel': 'Channel message',
      'dm': 'Direct message',
      'group': 'Group message',
    };
    const reasons = {
      'harassment': 'Harassment',
      'hate': 'Hateful conduct',
      'spam': 'Spam or scam',
      'privacy': 'Personal information',
      'threat': 'Threat or safety concern',
      'other': 'Other',
    };
    return Scaffold(
      appBar: AppBar(
        title: const Text('Moderation review'),
        actions: [
          IconButton(
            tooltip: 'Refresh reports',
            icon: const Icon(Icons.refresh),
            onPressed: _busy ? null : () => unawaited(_load()),
          ),
        ],
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            if (_notice case final notice?)
              Semantics(liveRegion: true, child: Text(notice)),
            if (_busy)
              const LinearProgressIndicator(
                semanticsLabel: 'Checking moderation reports',
              ),
            if (!_busy && _notice == null && _rows.isEmpty)
              const Text('No pending reports.'),
            for (final row in _rows)
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        labels[row.kind]!,
                        style: Theme.of(context).textTheme.titleMedium,
                      ),
                      Text(reasons[row.reason]!),
                      if (row.subject case final subject?)
                        Text(
                          row.kind == 'server'
                              ? 'Server ID: $subject'
                              : 'Account ID: $subject',
                        ),
                      if (row.evidence case final evidence?)
                        Text('Reported message: $evidence'),
                      if (row.notes case final notes?)
                        Text('Optional details: $notes'),
                      Wrap(
                        spacing: 8,
                        children: [
                          TextButton(
                            onPressed: () => unawaited(
                              _decide(row, ReviewDecision.reviewed),
                            ),
                            child: const Text('Mark reviewed'),
                          ),
                          TextButton(
                            onPressed: () => unawaited(
                              _decide(row, ReviewDecision.dismissed),
                            ),
                            child: const Text('Dismiss report'),
                          ),
                          if (row.canRemove)
                            OutlinedButton(
                              onPressed: () => unawaited(
                                _decide(row, ReviewDecision.removed),
                              ),
                              child: const Text('Remove message'),
                            ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
