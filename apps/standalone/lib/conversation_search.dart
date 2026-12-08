import 'package:flutter/material.dart';

enum ConversationSearchKind { direct, group, channel }

class ConversationSearchEntry {
  const ConversationSearchEntry({
    required this.kind,
    required this.id,
    required this.title,
    this.subtitle = '',
    this.serverId,
  });

  final ConversationSearchKind kind;
  final String id, title, subtitle;
  final String? serverId;
}

class ConversationSearchDialog extends StatefulWidget {
  const ConversationSearchDialog({
    super.key,
    required this.entries,
    this.loadGroups,
  });

  final List<ConversationSearchEntry> entries;
  final Future<List<ConversationSearchEntry>> Function()? loadGroups;

  @override
  State<ConversationSearchDialog> createState() =>
      _ConversationSearchDialogState();
}

class _ConversationSearchDialogState extends State<ConversationSearchDialog> {
  static const _limit = 50;
  List<ConversationSearchEntry> _groups = [];
  bool _loading = false, _failed = false;
  String _query = '';

  @override
  void initState() {
    super.initState();
    if (widget.loadGroups != null) {
      _loading = true;
      _fetchGroups();
    }
  }

  Future<void> _fetchGroups() async {
    try {
      final groups = await widget.loadGroups!();
      if (mounted) {
        setState(() {
          _loading = false;
          _failed = false;
          _groups = groups;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _loading = false;
          _failed = true;
        });
      }
    }
  }

  List<ConversationSearchEntry> _matches() {
    final words = _query
        .toLowerCase()
        .split(RegExp(r'\s+'))
        .map((word) => word.replaceFirst(RegExp(r'^[@#]'), ''))
        .where((word) => word.isNotEmpty)
        .toList(growable: false);
    final rows = <ConversationSearchEntry>[];
    for (final items in [widget.entries, _groups]) {
      for (final entry in items) {
        final searchable =
            '${entry.title} ${entry.subtitle} '
                    '${entry.kind == ConversationSearchKind.direct ? entry.id : ''}'
                .toLowerCase();
        if (words.every(searchable.contains)) rows.add(entry);
        if (rows.length > _limit) return rows;
      }
    }
    return rows;
  }

  void _select(ConversationSearchEntry entry) =>
      Navigator.of(context).pop(entry);

  @override
  Widget build(BuildContext context) {
    final results = _matches();
    return AlertDialog(
      title: const Text('Find a conversation'),
      content: SizedBox(
        width: 390,
        height: 350,
        child: Column(
          children: [
            TextField(
              autofocus: true,
              maxLength: 100,
              textInputAction: TextInputAction.search,
              decoration: const InputDecoration(
                labelText: 'Friends, group chats, or channels',
                prefixIcon: Icon(Icons.search),
                counterText: '',
              ),
              onChanged: (value) => setState(() => _query = value),
              onSubmitted: (_) {
                final first = _matches().firstOrNull;
                if (first != null) _select(first);
              },
            ),
            if (_loading)
              const LinearProgressIndicator(
                semanticsLabel: 'Loading group chats',
              ),
            if (_failed)
              Row(
                children: [
                  const Expanded(child: Text('Group chats could not load.')),
                  TextButton(
                    onPressed: () {
                      setState(() {
                        _loading = true;
                        _failed = false;
                      });
                      _fetchGroups();
                    },
                    child: const Text('Retry'),
                  ),
                ],
              ),
            Expanded(
              child: results.isEmpty
                  ? Center(
                      child: Text(
                        _loading ? 'Looking for conversations…' : 'No matches.',
                      ),
                    )
                  : ListView.builder(
                      itemCount: results.length > _limit
                          ? _limit + 1
                          : results.length,
                      itemBuilder: (context, index) {
                        if (index == _limit) {
                          return const ListTile(
                            title: Text('Type more to narrow the results.'),
                          );
                        }
                        final entry = results[index];
                        return ListTile(
                          leading: Icon(switch (entry.kind) {
                            ConversationSearchKind.direct =>
                              Icons.chat_bubble_outline,
                            ConversationSearchKind.group =>
                              Icons.groups_outlined,
                            ConversationSearchKind.channel => Icons.tag,
                          }),
                          title: Text(entry.title),
                          subtitle: entry.subtitle.isEmpty
                              ? null
                              : Text(entry.subtitle),
                          onTap: () => _select(entry),
                        );
                      },
                    ),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('Cancel'),
        ),
      ],
    );
  }
}
