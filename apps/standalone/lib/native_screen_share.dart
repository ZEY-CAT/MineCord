import 'dart:async';

/// Opaque receipt from one explicit OS picker interaction, not a source ID
/// reconstructed from a screen name or a default monitor.
final class NativeDisplaySelection {
  NativeDisplaySelection();
}

/// A provider may return this only after the selected capture starts.
abstract interface class NativeStartedDisplayCapture<T extends Object> {
  NativeDisplaySelection get selection;
  T get videoTrack;
  bool get isLive;
  Future<void> get ended;

  /// Stops outbound frames immediately and releases OS capture asynchronously.
  /// Must be safe to call after the OS has independently stopped capture.
  Future<void> stop();
}

abstract interface class NativeConsentedDisplayProvider<T extends Object> {
  /// True only when the OS chooser, exact selection and termination events
  /// have all been verified on the running platform.
  bool get isSupported;
  Future<NativeDisplaySelection?> chooseSource();
  Future<NativeStartedDisplayCapture<T>> startSelected(
    NativeDisplaySelection selection,
  );
}

enum NativeScreenShareResult { sharing, unsupported, busy, cancelled, failed }

/// Opt-in seam for a single call's existing video sender. There is deliberately
/// no installed provider yet. A missing provider is unsupported on every OS.
final class NativeScreenShareController<T extends Object> {
  NativeScreenShareController({
    this.provider,
    required this.cameraTrack,
    required this.replaceOutgoingVideo,
    this.onChanged,
  });

  final NativeConsentedDisplayProvider<T>? provider;
  final T cameraTrack;
  final void Function()? onChanged;

  /// Implementations must never reacquire the camera or change its mute flag.
  /// When restoring it fails, the controller asks to detach the video instead.
  final Future<void> Function(T? track) replaceOutgoingVideo;

  bool _disposed = false;
  bool _starting = false;
  bool _attached = false;
  int _generation = 0;
  NativeStartedDisplayCapture<T>? _capture;
  Future<void> _sendOperations = Future.value();
  Future<void>? _stopping;

  bool get supported => !_disposed && provider?.isSupported == true;
  bool get busy => _starting || _stopping != null;
  bool get sharing => _attached && _capture?.isLive == true;

  /// Call this only on the user's Start sharing action in an admitted call.
  Future<NativeScreenShareResult> start() async {
    final source = provider;
    if (source == null || !supported)
      return NativeScreenShareResult.unsupported;
    if (_starting || _capture != null || _stopping != null) {
      return NativeScreenShareResult.busy;
    }
    _starting = true;
    onChanged?.call();
    final generation = ++_generation;
    bool current() => !_disposed && generation == _generation;
    try {
      final selected = await source.chooseSource();
      if (!current() || selected == null) {
        return NativeScreenShareResult.cancelled;
      }
      final capture = await source.startSelected(selected);
      if (!current() ||
          !identical(capture.selection, selected) ||
          !capture.isLive) {
        final result = current()
            ? NativeScreenShareResult.failed
            : NativeScreenShareResult.cancelled;
        await _release(capture);
        return result;
      }
      _capture = capture;
      unawaited(
        capture.ended.then(
          (_) => _stopIfCurrent(capture),
          onError: (Object _, StackTrace __) => _stopIfCurrent(capture),
        ),
      );
      await _serial(() async {
        if (!current() || !capture.isLive) return;
        // Mark before invoking the bridge: a platform error can be returned
        // after the sender was already mutated.
        _attached = true;
        await replaceOutgoingVideo(capture.videoTrack);
      });
      if (!current() || !capture.isLive || !_attached) {
        await _stopIfCurrent(capture);
        return NativeScreenShareResult.cancelled;
      }
      return NativeScreenShareResult.sharing;
    } catch (_) {
      if (!current()) return NativeScreenShareResult.cancelled;
      await stop();
      return NativeScreenShareResult.failed;
    } finally {
      _starting = false;
      onChanged?.call();
    }
  }

  Future<void> _stopIfCurrent(NativeStartedDisplayCapture<T> expected) =>
      identical(_capture, expected) ? stop() : Future<void>.value();

  /// Stops immediately even while camera restoration is waiting for the
  /// sender bridge. A late chooser/start result can never attach a track.
  Future<void> stop() {
    _generation++;
    if (_stopping case final operation?) return operation;
    final capture = _capture;
    _capture = null;
    onChanged?.call();
    if (capture == null) return Future<void>.value();
    final stopping = _release(capture);
    final restoring = _serial(() async {
      if (!_attached) return;
      _attached = false;
      try {
        await replaceOutgoingVideo(cameraTrack);
      } catch (_) {
        try {
          await replaceOutgoingVideo(null);
        } catch (_) {
          // Capture has already been stopped even if the sender is closed.
        }
      }
    });
    final completion = Future.wait([stopping, restoring]).then((_) {
      _stopping = null;
      onChanged?.call();
    });
    return _stopping = completion;
  }

  Future<void> dispose() {
    _disposed = true;
    return stop();
  }

  Future<void> _serial(Future<void> Function() operation) {
    final run = _sendOperations.then((_) => operation());
    // Ensure a bridge error does not poison later camera teardown.
    _sendOperations = run.catchError((Object _) {});
    return run;
  }

  Future<void> _release(NativeStartedDisplayCapture<T> capture) async {
    try {
      await capture.stop();
    } catch (_) {
      // Still attempt to restore the outbound camera or detach its sender.
    }
  }
}
