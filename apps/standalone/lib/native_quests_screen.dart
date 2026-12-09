import 'package:flutter/material.dart';

import 'native_quests.dart';

/// Native quest directory, with recovery for missed automatic rewards.
final class NativeQuestsScreen extends StatefulWidget {
  const NativeQuestsScreen({
    super.key,
    required this.quests,
    this.onBadgeChanged,
  });

  final NativeQuests quests;
  final ValueChanged<bool>? onBadgeChanged;

  @override
  State<NativeQuestsScreen> createState() => _NativeQuestsScreenState();
}

final class _NativeQuestsScreenState extends State<NativeQuestsScreen> {
  late Future<NativeQuestDirectory> _results = _openDirectory();
  final _attempted = <String>{};
  bool _claiming = false;
  bool _marking = false;
  String? _feedback;

  Future<NativeQuestDirectory> _openDirectory() async {
    final adapter = widget.quests;
    final directory = await adapter.openDirectory();
    if (mounted &&
        identical(widget.quests, adapter) &&
        directory.autoClaims &&
        directory.hasNewRewards) {
      widget.onBadgeChanged?.call(true);
    }
    return directory;
  }

  void _reload() {
    if (_claiming || _marking) return;
    final next = _openDirectory();
    setState(() {
      _results = next;
    });
  }

  @override
  void didUpdateWidget(covariant NativeQuestsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.quests, widget.quests)) {
      _results = _openDirectory();
      _attempted.clear();
      _claiming = false;
      _marking = false;
      _feedback = null;
    }
  }

  Future<void> _markNewRewards(NativeQuestDirectory directory) async {
    if (_marking || _claiming || directory.unseenRewardIds.isEmpty) return;
    final adapter = widget.quests;
    setState(() {
      _marking = true;
    });
    try {
      final remaining = await adapter.acknowledgeRewards(directory);
      if (!mounted || !identical(widget.quests, adapter)) return;
      widget.onBadgeChanged?.call(remaining);
      final next = adapter.fetchDirectory();
      setState(() {
        _results = next;
        _feedback = null;
      });
    } catch (_) {
      if (mounted && identical(widget.quests, adapter)) {
        setState(() {
          _feedback = 'Could not clear the quest reward badge.';
        });
      }
    } finally {
      if (mounted && identical(widget.quests, adapter)) {
        setState(() {
          _marking = false;
        });
      }
    }
  }

  Future<void> _confirmClaim(NativeQuest quest) async {
    final adapter = widget.quests;
    if (_claiming ||
        _attempted.contains(quest.id) ||
        !adapter.canSubmitClaims ||
        !quest.available)
      return;
    setState(() {
      _claiming = true;
    });
    try {
      final approved = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Claim quest reward?'),
          content: Text(
            '${quest.title}\n\nClaim ${quest.reward} MineCreds? MineCreds aren’t real money.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Confirm claim'),
            ),
          ],
        ),
      );
      if (approved != true || !mounted || !identical(widget.quests, adapter))
        return;
      NativeQuestReceipt? receipt;
      try {
        receipt = await adapter.claim(quest);
      } catch (_) {
        // An HTTP timeout or malformed reply does not prove the write failed.
      }
      if (!mounted || !identical(widget.quests, adapter)) return;
      final next = adapter.fetchDirectory();
      setState(() {
        _attempted.add(quest.id);
        _feedback = switch (receipt) {
          null => 'Claim was not confirmed. Check the refreshed quest status.',
          NativeQuestReceipt(:final reward, replayed: true) =>
            'Already claimed: $reward MineCreds.',
          NativeQuestReceipt(:final reward) =>
            'Claim confirmed: $reward MineCreds.',
        };
        _results = next;
      });
    } finally {
      if (mounted && identical(widget.quests, adapter)) {
        setState(() {
          _claiming = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('Quests'),
      actions: [
        IconButton(
          tooltip: 'Refresh quests',
          onPressed: _claiming ? null : _reload,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: SafeArea(
      child: FutureBuilder<NativeQuestDirectory>(
        future: _results,
        builder: (context, snapshot) {
          if (snapshot.connectionState != ConnectionState.done) {
            return const Center(
              child: CircularProgressIndicator(
                semanticsLabel: 'Loading quests',
              ),
            );
          }
          if (snapshot.hasError) {
            final error = snapshot.error;
            return ListView(
              padding: const EdgeInsets.all(24),
              children: [
                if (_feedback case final feedback?) Text(feedback),
                Text(
                  error is NativeQuestError
                      ? error.message
                      : 'Could not load your quests.',
                ),
                const SizedBox(height: 12),
                OutlinedButton(
                  onPressed: _reload,
                  child: const Text('Try again'),
                ),
              ],
            );
          }
          final directory = snapshot.requireData;
          final quests = directory.quests;
          return ListView.builder(
            padding: const EdgeInsets.fromLTRB(12, 12, 12, 24),
            itemCount: quests.length + 1,
            itemBuilder: (context, index) => index == 0
                ? Padding(
                    padding: const EdgeInsets.fromLTRB(8, 4, 8, 12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        if (directory.hasNewRewards)
                          const Row(
                            children: [
                              ExcludeSemantics(
                                child: NativeQuestRewardBadge(
                                  hasNewRewards: true,
                                ),
                              ),
                              SizedBox(width: 8),
                              Expanded(child: Text('New quest rewards')),
                            ],
                          ),
                        if (directory.unseenRewardIds.isNotEmpty &&
                            widget.quests.markRewardsSeen != null)
                          TextButton(
                            onPressed: _marking
                                ? null
                                : () => _markNewRewards(directory),
                            child: const Text('Mark new rewards as seen'),
                          ),
                        Text(
                          directory.autoClaims
                              ? 'MineCord checks quest completion and credits verified rewards automatically.'
                              : widget.quests.canSubmitClaims
                              ? 'Check your quest rewards and claim eligible MineCreds.'
                              : 'View quests and rewards here. Claims are not available in this native preview.',
                        ),
                        if (_feedback case final feedback?)
                          Semantics(liveRegion: true, child: Text(feedback)),
                        if (quests.isEmpty)
                          const Text('No quests are published right now.'),
                      ],
                    ),
                  )
                : _QuestCard(
                    quest: quests[index - 1],
                    autoClaims: directory.autoClaims,
                    attempted: _attempted.contains(quests[index - 1].id),
                    claim:
                        !directory.autoClaims &&
                            widget.quests.canSubmitClaims &&
                            !_claiming
                        ? () => _confirmClaim(quests[index - 1])
                        : null,
                  ),
          );
        },
      ),
    ),
  );
}

/// An accessible exclamation marker supplied by the signed-in quest directory.
final class NativeQuestRewardBadge extends StatelessWidget {
  const NativeQuestRewardBadge({super.key, required this.hasNewRewards});
  final bool hasNewRewards;

  @override
  Widget build(BuildContext context) => hasNewRewards
      ? Semantics(
          label: 'New quest rewards',
          excludeSemantics: true,
          child: const Badge(label: Text('!')),
        )
      : const SizedBox.shrink();
}

final class _QuestCard extends StatelessWidget {
  const _QuestCard({
    required this.quest,
    required this.attempted,
    required this.autoClaims,
    this.claim,
  });
  final NativeQuest quest;
  final bool attempted;
  final bool autoClaims;
  final VoidCallback? claim;

  @override
  Widget build(BuildContext context) {
    final claimed = quest.claimedReward;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(quest.title, style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 6),
            Text(quest.description),
            const SizedBox(height: 12),
            Text('Reward: ${quest.reward} MineCreds'),
            if (claimed != null)
              Text(
                quest.autoCredited
                    ? 'Credited automatically: $claimed MineCreds'
                    : autoClaims
                    ? 'Credited: $claimed MineCreds'
                    : 'Claimed: $claimed MineCreds',
              )
            else if (autoClaims)
              Text(switch (quest.completionStatus) {
                NativeQuestCompletion.tracked =>
                  'Tracking progress. Completion is checked automatically.',
                NativeQuestCompletion.pending =>
                  'Completion verification pending. No reward credited yet.',
                NativeQuestCompletion.notConfigured =>
                  'Automatic verification is not configured for this quest.',
                NativeQuestCompletion.completed =>
                  quest.reward == 0
                      ? 'Completion verified. This quest has no MineCreds reward.'
                      : 'Completion verified. No reward credited yet.',
                NativeQuestCompletion.rewarded =>
                  'This reward was reported, but its credited amount is unavailable.',
                NativeQuestCompletion.legacy || NativeQuestCompletion.unknown =>
                  'Automatic verification status is unavailable.',
              })
            else if (quest.available) ...[
              const Text('Reward available to claim'),
              if (attempted)
                const Text('A claim was already attempted. No retry was sent.')
              else if (claim != null)
                FilledButton(onPressed: claim, child: const Text('Claim')),
            ],
          ],
        ),
      ),
    );
  }
}
