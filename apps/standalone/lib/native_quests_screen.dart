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

  void _reload() {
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
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('Quests'),
      actions: [
        IconButton(
          tooltip: 'Refresh quests',
          onPressed: _reload,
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
          if (quests.isEmpty) {
            return const Padding(
              padding: EdgeInsets.all(24),
              child: Text('No quests are published right now.'),
            );
          }
          return ListView.builder(
            padding: const EdgeInsets.fromLTRB(12, 12, 12, 24),
            itemCount: quests.length + 1,
            itemBuilder: (context, index) => index == 0
                ? const Padding(
                    padding: EdgeInsets.fromLTRB(8, 4, 8, 12),
                    child: Text(
                      'View quests and rewards here. Claims are not available in this native preview.',
                    ),
                  )
                : _QuestCard(quest: quests[index - 1]),
          );
        },
      ),
    ),
  );
}

final class _QuestCard extends StatelessWidget {
  const _QuestCard({required this.quest});
  final NativeQuest quest;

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
            else if (quest.available)
              const Text('Reward available to claim'),
          ],
        ),
      ),
    );
  }
}
