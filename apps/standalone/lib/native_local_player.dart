import 'dart:async';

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

class _NativeLocalPlayerState extends State<NativeLocalPlayer>
    with WidgetsBindingObserver {
  Map<Object?, Object?> snapshot = const {};
  String? error;
  bool waiting = true;
  int revision = 0;
  Timer? _clock;
  bool _foreground = true;
  bool _readingProgress = false;
  double? _dragPosition;
  double? _dragVolume;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _foreground =
        WidgetsBinding.instance.lifecycleState == null ||
        WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed;
    _playerChannel.setMethodCallHandler((call) async {
      if (call.method == 'changed' && mounted && call.arguments is Map) {
        revision++;
        setState(() {
          snapshot = Map<Object?, Object?>.from(call.arguments as Map);
          error = null;
          waiting = false;
        });
        _syncClock();
      }
      return null;
    });
    command('state');
  }

  Future<void> command(String name, [Object? argument]) async {
    final before = ++revision;
    setState(() => waiting = true);
    try {
      final next = await _playerChannel.invokeMapMethod<Object?, Object?>(
        name,
        argument,
      );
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
      if (mounted && before == revision) {
        setState(() => waiting = false);
        _syncClock();
      }
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _foreground = state == AppLifecycleState.resumed;
    if (_foreground &&
        mounted &&
        !waiting &&
        ModalRoute.of(context)?.isCurrent != false) {
      unawaited(command('state'));
    }
    _syncClock();
  }

  void _syncClock() {
    final active = _foreground && snapshot['state'] == 'playing';
    if (active && _clock == null) {
      _clock = Timer.periodic(const Duration(seconds: 1), (_) {
        if (mounted && ModalRoute.of(context)?.isCurrent != false) {
          unawaited(_readProgress());
        }
      });
    } else if (!active) {
      _clock?.cancel();
      _clock = null;
    }
  }

  Future<void> _readProgress() async {
    if (_readingProgress || waiting || !_foreground) return;
    _readingProgress = true;
    final before = revision;
    try {
      final next = await _playerChannel.invokeMapMethod<Object?, Object?>(
        'state',
      );
      if (mounted &&
          _foreground &&
          before == revision &&
          next != null &&
          ModalRoute.of(context)?.isCurrent != false) {
        setState(() => snapshot = next);
        _syncClock();
      }
    } on PlatformException {
      // An unavailable progress sample should not change playback or controls.
    } on MissingPluginException {
      // An older runner may have no local media bridge.
    } finally {
      _readingProgress = false;
    }
  }

  String _time(int milliseconds) {
    final seconds = milliseconds ~/ 1000;
    return '${seconds ~/ 60}:${(seconds % 60).toString().padLeft(2, '0')}';
  }

  @override
  void dispose() {
    _clock?.cancel();
    WidgetsBinding.instance.removeObserver(this);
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
    final duration = (snapshot['durationMs'] as int?) ?? 0;
    final position = snapshot['positionMs'] as int?;
    final normalVolume = (snapshot['volume'] as double?) ?? 1.0;
    final volume = (_dragVolume ?? normalVolume).clamp(0.0, 1.0);
    final progress = duration <= 0
        ? 0.0
        : (_dragPosition ?? position?.toDouble() ?? 0.0).clamp(
            0.0,
            duration.toDouble(),
          );
    final canPlay = state == 'ready' || playing;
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
                if (canPlay)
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
            if (canPlay && duration > 0 && position != null) ...[
              Text('${_time(progress.round())} / ${_time(duration)}'),
              if (snapshot['seeking'] == true) const Text('Seeking…'),
              Slider(
                max: duration.toDouble(),
                value: progress,
                semanticFormatterCallback: (value) =>
                    'Position ${_time(value.round())}',
                onChanged:
                    waiting ||
                        snapshot['seeking'] == true ||
                        snapshot['canSeek'] != true
                    ? null
                    : (value) => setState(() => _dragPosition = value),
                onChangeEnd: (value) {
                  setState(() => _dragPosition = null);
                  unawaited(command('seek', value.round()));
                },
              ),
            ],
            if (canPlay) ...[
              Text('Player volume: ${(volume * 100).round()}%'),
              Slider(
                value: volume,
                divisions: 20,
                semanticFormatterCallback: (value) =>
                    'Player volume ${(value * 100).round()} percent',
                onChanged: waiting
                    ? null
                    : (value) => setState(() => _dragVolume = value),
                onChangeEnd: (value) {
                  setState(() => _dragVolume = null);
                  unawaited(command('volume', value));
                },
              ),
            ],
          ],
        ),
      ),
    );
  }
}
