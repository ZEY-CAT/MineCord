import 'package:flutter/material.dart';

/// A reverse timeline; offset zero is always the most recent message.
class ChatTimeline extends StatefulWidget {
  const ChatTimeline({
    super.key,
    required this.itemCount,
    required this.itemBuilder,
  });

  final int itemCount;
  final IndexedWidgetBuilder itemBuilder;

  @override
  State<ChatTimeline> createState() => _ChatTimelineState();
}

class _ChatTimelineState extends State<ChatTimeline> {
  late final ScrollController _scroll = ScrollController(
    keepScrollOffset: false,
  )..addListener(_updateAffordance);
  bool _awayFromLatest = false;

  void _updateAffordance() {
    if (!_scroll.hasClients) return;
    final away = _scroll.offset > 160;
    if (_awayFromLatest != away) {
      setState(() => _awayFromLatest = away);
    }
  }

  void _jumpToLatest() {
    if (_scroll.hasClients) _scroll.jumpTo(0);
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Stack(
      alignment: Alignment.bottomCenter,
      children: [
        ListView.builder(
          controller: _scroll,
          reverse: true,
          itemCount: widget.itemCount,
          itemBuilder: widget.itemBuilder,
        ),
        if (_awayFromLatest)
          Positioned(
            bottom: 8,
            child: FilledButton.tonalIcon(
              onPressed: _jumpToLatest,
              icon: const Icon(Icons.arrow_downward),
              label: const Text('Jump to latest'),
            ),
          ),
      ],
    );
  }
}
