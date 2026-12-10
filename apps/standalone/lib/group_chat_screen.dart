import 'dart:async';

import 'package:flutter/material.dart';

import 'group_chat.dart';
import 'minecord_api.dart';
import 'message_removals.dart';
import 'report_message_dialog.dart';

/// Push this page using the GroupChat bound to the signed-in API instance.
final class GroupChatScreen extends StatefulWidget {
  const GroupChatScreen({required this.chat, super.key});

  final GroupChat chat;

  @override
  State<GroupChatScreen> createState() => _GroupChatScreenState();
}

class _GroupChatScreenState extends State<GroupChatScreen> {
  late Future<GroupDirectory> _directory = widget.chat.directory();
  bool _creating = false;
  StreamSubscription<MineCordRecord>? _events;
  Timer? _eventRefresh;

  @override
  void initState() {
    super.initState();
    _events = widget.chat.events.listen((event) {
      if (!const {
        'group_dm_created',
        'group_dm_updated',
        'group_dm_left',
        'group_dm_message',
        'group_dm_unread',
        'chat_transport_reconnected',
      }.contains(event['type']))
        return;
      _eventRefresh ??= Timer(const Duration(milliseconds: 300), () {
        _eventRefresh = null;
        if (mounted && ModalRoute.of(context)?.isCurrent == true) _refresh();
      });
    });
  }

  @override
  void dispose() {
    _events?.cancel();
    _eventRefresh?.cancel();
    super.dispose();
  }

  void _refresh() {
    final next = widget.chat.directory();
    setState(() {
      _directory = next;
    });
  }

  Future<void> _open(GroupConversation group) async {
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (_) =>
            GroupConversationScreen(chat: widget.chat, group: group),
      ),
    );
    if (mounted) _refresh();
  }

  Future<void> _create(GroupDirectory directory) async {
    if (_creating) return;
    setState(() => _creating = true);
    try {
      final group = await showDialog<GroupConversation>(
        context: context,
        builder: (_) => _CreateGroup(chat: widget.chat, directory: directory),
      );
      if (mounted && group != null) await _open(group);
    } finally {
      if (mounted) setState(() => _creating = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('Group chats'),
      actions: [
        IconButton(
          onPressed: _refresh,
          icon: const Icon(Icons.refresh),
          tooltip: 'Refresh groups',
        ),
      ],
    ),
    body: FutureBuilder<GroupDirectory>(
      future: _directory,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const Center(child: CircularProgressIndicator());
        }
        if (snapshot.hasError) {
          return _Problem(error: snapshot.error, retry: _refresh);
        }
        final directory = snapshot.requireData;
        return Column(
          children: [
            Padding(
              padding: const EdgeInsets.all(12),
              child: FilledButton.icon(
                onPressed: directory.friends.length < 2 || _creating
                    ? null
                    : () => _create(directory),
                icon: const Icon(Icons.group_add),
                label: const Text('New group chat'),
              ),
            ),
            if (directory.groups.isEmpty)
              Center(
                child: Text(
                  directory.friends.length < 2
                      ? 'Add two friends to start a group chat.'
                      : 'No group chats yet.',
                ),
              )
            else
              Expanded(
                child: ListView.builder(
                  itemCount: directory.groups.length,
                  itemBuilder: (context, index) {
                    final group = directory.groups[index];
                    final unread = directory.unread[group.id] ?? 0;
                    return ListTile(
                      leading: const Icon(Icons.groups_outlined),
                      title: Text(group.name),
                      subtitle: Text('${group.members.length} members'),
                      trailing: unread == 0 ? null : Text('$unread unread'),
                      onTap: () => _open(group),
                    );
                  },
                ),
              ),
          ],
        );
      },
    ),
  );
}

String _message(Object? error, String fallback) =>
    error is MineCordException ? error.message : fallback;

class _Problem extends StatelessWidget {
  const _Problem({required this.error, required this.retry});
  final Object? error;
  final VoidCallback retry;

  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(12),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(_message(error, 'Could not load this chat.')),
          TextButton(onPressed: retry, child: const Text('Retry')),
        ],
      ),
    ),
  );
}

class _CreateGroup extends StatefulWidget {
  const _CreateGroup({required this.chat, required this.directory});
  final GroupChat chat;
  final GroupDirectory directory;

  @override
  State<_CreateGroup> createState() => _CreateGroupState();
}

class _CreateGroupState extends State<_CreateGroup> {
  final _name = TextEditingController();
  final _selected = <String>{};
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_saving || _selected.length < 2) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final group = await widget.chat.create(
        widget.directory,
        _selected,
        name: _name.text,
      );
      if (mounted) Navigator.of(context).pop(group);
    } catch (error) {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = _message(error, 'Could not create the group chat.');
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !_saving,
    child: AlertDialog(
      title: const Text('New group chat'),
      content: SizedBox(
        width: 400,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: _name,
              enabled: !_saving,
              maxLength: 40,
              decoration: const InputDecoration(
                labelText: 'Group name (optional)',
              ),
            ),
            Text('${_selected.length} selected. Choose 2 to 9 friends.'),
            Flexible(
              child: ListView.builder(
                shrinkWrap: true,
                itemCount: widget.directory.friends.length,
                itemBuilder: (context, index) {
                  final friend = widget.directory.friends[index];
                  final checked = _selected.contains(friend.username);
                  return CheckboxListTile(
                    title: Text(friend.displayName),
                    subtitle: Text('@${friend.username}'),
                    value: checked,
                    onChanged: _saving || (!checked && _selected.length >= 9)
                        ? null
                        : (value) => setState(() {
                            if (value == true) {
                              _selected.add(friend.username);
                            } else {
                              _selected.remove(friend.username);
                            }
                          }),
                  );
                },
              ),
            ),
            if (_error != null) Text(_error!),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: _saving ? null : () => Navigator.of(context).pop(),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: _saving || _selected.length < 2 ? null : _submit,
          child: Text(_saving ? 'Creating…' : 'Create'),
        ),
      ],
    ),
  );
}

class GroupConversationScreen extends StatefulWidget {
  const GroupConversationScreen({
    required this.chat,
    required this.group,
    super.key,
  });
  final GroupChat chat;
  final GroupConversation group;

  @override
  State<GroupConversationScreen> createState() => _ConversationState();
}

class _ConversationState extends State<GroupConversationScreen> {
  final _removals = MessageRemovals();
  String get _scope => 'gdm:${widget.group.id}';
  final _draft = TextEditingController();
  late Future<List<MineCordRecord>> _history = _loadHistory();
  String? _pendingSend;
  String? _error;
  StreamSubscription<MineCordRecord>? _events;
  Timer? _eventRefresh;

  @override
  void initState() {
    super.initState();
    _events = widget.chat.events.listen((event) {
      if (event['type'] == 'message_deleted') {
        if (_removals.accept(event, _scope) != null && mounted) setState(() {});
        return;
      }
      if (event['type'] == 'ready' && mounted) setState(() {});
      if (event['type'] != 'chat_transport_reconnected' &&
          (event['type'] != 'group_dm_message' ||
              event['groupId'] != widget.group.id)) {
        return;
      }
      _eventRefresh ??= Timer(const Duration(milliseconds: 300), () {
        _eventRefresh = null;
        if (mounted && ModalRoute.of(context)?.isActive == true) _refresh();
      });
    });
  }

  Future<List<MineCordRecord>> _loadHistory() async {
    final messages = await widget.chat.history(widget.group.id);
    if (mounted && messages.isNotEmpty) {
      // A read receipt failure must not hide the conversation or its messages.
      unawaited(widget.chat.markRead(widget.group.id).onError((_, _) {}));
    }
    return messages;
  }

  void _refresh() {
    final next = _loadHistory();
    setState(() {
      _history = next;
    });
  }

  @override
  void dispose() {
    _events?.cancel();
    _eventRefresh?.cancel();
    _draft.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final text = _draft.text;
    if (_pendingSend != null || text.trim().isEmpty) return;
    setState(() {
      _pendingSend = text.trim();
      _error = null;
    });
    try {
      await widget.chat.send(widget.group.id, text);
      if (!mounted) return;
      if (_draft.text == text) _draft.clear();
      _refresh();
    } catch (error) {
      if (mounted) {
        setState(
          () => _error = _message(
            error,
            'Delivery is unconfirmed. Refresh before retrying.',
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _pendingSend = null);
    }
  }

  Future<void> _report(String id) async {
    final reporting = widget.chat.reporting;
    if (reporting?.canReportGroupMessage != true) return;
    final messenger = ScaffoldMessenger.of(context);
    final accepted = await showReportMessageDialog(
      context,
      send: (reason, details) =>
          reporting!.reportGroupMessage(widget.group.id, id, reason, details),
    );
    if (accepted == true && mounted && messenger.mounted) {
      messenger.showSnackBar(const SnackBar(content: Text('Report sent.')));
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(widget.group.name),
      actions: [
        IconButton(
          tooltip: 'Refresh messages',
          icon: const Icon(Icons.refresh),
          onPressed: _refresh,
        ),
      ],
    ),
    body: SafeArea(
      child: Column(
        children: [
          Expanded(
            child: FutureBuilder<List<MineCordRecord>>(
              future: _history,
              builder: (context, snapshot) {
                final pending = _pendingSend;
                if (snapshot.connectionState != ConnectionState.done &&
                    !snapshot.hasData &&
                    pending == null) {
                  return const Center(child: CircularProgressIndicator());
                }
                if (snapshot.hasError && pending == null) {
                  return _Problem(error: snapshot.error, retry: _refresh);
                }
                final messages = (snapshot.data ?? const <MineCordRecord>[])
                    .where(
                      (message) => !_removals.contains(_scope, message['id']),
                    )
                    .toList();
                if (messages.isEmpty && pending == null) {
                  return const Center(child: Text('No messages yet.'));
                }
                return ListView.builder(
                  reverse: true,
                  itemCount: messages.length + (pending == null ? 0 : 1),
                  itemBuilder: (context, index) {
                    if (pending != null) {
                      if (index == 0) {
                        return ListTile(
                          key: const Key('pending-group-message'),
                          title: Text(pending),
                          subtitle: Semantics(
                            liveRegion: true,
                            child: const Text('Sending… not delivered yet'),
                          ),
                        );
                      }
                      index--;
                    }
                    final message = messages[messages.length - index - 1];
                    final id = message['id'];
                    final sender = message['from'];
                    final reporting = widget.chat.reporting;
                    final own = reporting?.reportingUsername;
                    return ListTile(
                      trailing:
                          id is String &&
                              id.isNotEmpty &&
                              own != null &&
                              sender is String &&
                              sender.toLowerCase() != own.toLowerCase() &&
                              reporting?.canReportGroupMessage == true
                          ? IconButton(
                              tooltip: 'Report message',
                              icon: const Icon(Icons.flag_outlined),
                              onPressed: () => unawaited(_report(id)),
                            )
                          : null,
                      title: Text(message['from'] as String? ?? 'MineCord'),
                      subtitle: SelectableText(
                        message['text'] as String? ?? '',
                      ),
                    );
                  },
                );
              },
            ),
          ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Semantics(liveRegion: true, child: Text(_error!)),
            ),
          Padding(
            padding: const EdgeInsets.all(12),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _draft,
                    maxLength: 2000,
                    maxLines: 4,
                    minLines: 1,
                    decoration: const InputDecoration(
                      labelText: 'Group message',
                    ),
                  ),
                ),
                IconButton(
                  onPressed: _pendingSend == null
                      ? () => unawaited(_send())
                      : null,
                  tooltip: 'Send group message',
                  icon: const Icon(Icons.send),
                ),
              ],
            ),
          ),
        ],
      ),
    ),
  );
}
