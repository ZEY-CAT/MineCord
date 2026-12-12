import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

const _playerChannel = MethodChannel('net.minecord/local-player');

/// Clears the Android activity's temporary audio selection on account exit.
Future<void> clearNativePlayer() async {
  try {
    await _playerChannel.invokeMethod<Object?>('clear');
  } on PlatformException {
    // The activity may already be shutting down.
  } on MissingPluginException {
    // Older Android runners have no local player.
  }
}

class NativeLocalPlayer extends StatefulWidget {
  const NativeLocalPlayer({super.key});

  @override
  State<NativeLocalPlayer> createState() => _NativeLocalPlayerState();
}

class _NativeLocalPlayerState extends State<NativeLocalPlayer> {
  Map<Object?, Object?> snapshot = const {};
  String? error;
  bool waiting = true;
  int revision = 0;

  @override
  void initState() {
    super.initState();
    _playerChannel.setMethodCallHandler((call) async {
      if (call.method == 'changed' && mounted && call.arguments is Map) {
        revision++;
        setState(() {
          snapshot = Map<Object?, Object?>.from(call.arguments as Map);
          error = null;
          waiting = false;
        });
      }
      return null;
    });
    command('state');
  }

  Future<void> command(String name) async {
    final before = revision;
    setState(() => waiting = true);
    try {
      final next = await _playerChannel.invokeMapMethod<Object?, Object?>(name);
      if (mounted && before == revision) {
        setState(() {
          snapshot = next ?? const {};
          error = null;
        });
      }
    } on PlatformException {
      if (mounted && before == revision) {
        setState(
          () => error = 'The audio player could not complete that action.',
        );
      }
    } on MissingPluginException {
      if (mounted && before == revision) {
        setState(() => error = 'This build has no local audio player.');
      }
    } finally {
      if (mounted && before == revision) setState(() => waiting = false);
    }
  }

  @override
  void dispose() {
    _playerChannel.setMethodCallHandler(null);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final state = snapshot['state'];
    final playing = state == 'playing';
    final selected = snapshot['title'] as String?;
    final picking = snapshot['picking'] == true;
    final problem = error ?? snapshot['error'] as String?;
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(24, 16, 24, 28),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    'MineCord Player',
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                ),
                IconButton(
                  tooltip: 'Close player panel',
                  icon: const Icon(Icons.close),
                  onPressed: () => Navigator.of(context).pop(),
                ),
              ],
            ),
            const SizedBox(height: 8),
            const Text(
              'Play audio while using MineCord. Playback pauses when you leave the app. '
              'Nothing is uploaded or shared.',
            ),
            if (selected != null) ...[
              const SizedBox(height: 12),
              Text(selected, maxLines: 2, overflow: TextOverflow.ellipsis),
            ],
            if (state == 'loading') const Text('Preparing audio…'),
            if (problem != null) Text(problem, semanticsLabel: problem),
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                OutlinedButton.icon(
                  onPressed: waiting || picking || error != null
                      ? null
                      : () => command('choose'),
                  icon: const Icon(Icons.folder_open),
                  label: const Text('Choose audio'),
                ),
                if (state == 'ready' || playing)
                  FilledButton.icon(
                    onPressed: waiting
                        ? null
                        : () => command(playing ? 'pause' : 'play'),
                    icon: Icon(playing ? Icons.pause : Icons.play_arrow),
                    label: Text(playing ? 'Pause' : 'Play'),
                  ),
                if (selected != null)
                  TextButton(
                    onPressed: waiting ? null : () => command('clear'),
                    child: const Text('Clear'),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
