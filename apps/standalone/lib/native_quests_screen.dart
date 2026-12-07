import 'package:flutter/material.dart';

import 'native_quests.dart';

/// Native quest directory. Listing and refreshing do not claim rewards.
final class NativeQuestsScreen extends StatefulWidget {
  const NativeQuestsScreen({super.key, required this.quests});

  final NativeQuests quests;

  @override
  State<NativeQuestsScreen> createState() => _NativeQuestsScreenState();
}

final class _NativeQuestsScreenState extends State<NativeQuestsScreen> {
  late Future<List<NativeQuest>> _results = widget.quests.fetch();
  final _attempted = <String>{};
  bool _claiming = false;
  String? _feedback;

  void _reload() {
    if (_claiming) return;
    final next = widget.quests.fetch();
    setState(() {
      _results = next;
    });
  }

  @override
  void didUpdateWidget(covariant NativeQuestsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.quests, widget.quests)) {
      _results = widget.quests.fetch();
      _attempted.clear();
      _claiming = false;
      _feedback = null;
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
      final next = adapter.fetch();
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
      child: FutureBuilder<List<NativeQuest>>(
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
          final quests = snapshot.requireData;
          return ListView.builder(
            padding: const EdgeInsets.fromLTRB(12, 12, 12, 24),
            itemCount: quests.length + 1,
            itemBuilder: (context, index) => index == 0
                ? Padding(
                    padding: const EdgeInsets.fromLTRB(8, 4, 8, 12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          widget.quests.canSubmitClaims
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
                    attempted: _attempted.contains(quests[index - 1].id),
                    claim: widget.quests.canSubmitClaims && !_claiming
                        ? () => _confirmClaim(quests[index - 1])
                        : null,
                  ),
          );
        },
      ),
    ),
  );
}

final class _QuestCard extends StatelessWidget {
  const _QuestCard({required this.quest, required this.attempted, this.claim});
  final NativeQuest quest;
  final bool attempted;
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
              Text('Claimed: $claimed MineCreds')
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
