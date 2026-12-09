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

  /// Releases the native frame gate. The selected track must carry no frames
  /// until every intended sender has replaced its previous video track.
  Future<void> startSending();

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

/// Opt-in capture for one call's existing video sender or a fixed group
/// audience. A missing provider is unsupported.
final class NativeScreenShareController<T extends Object> {
  NativeScreenShareController({
    this.provider,
    required this.cameraTrack,
    required this.replaceOutgoingVideo,
    this.onChanged,
    this.cancelPending,
  });

  final NativeConsentedDisplayProvider<T>? provider;
  final T cameraTrack;
  final void Function()? onChanged;

  /// Cancels the OS chooser or a selected source whose start has not resolved.
  final Future<void> Function()? cancelPending;

  /// Implementations must never reacquire the camera or change its mute flag.
  /// When restoring it fails, the controller asks to detach the video instead.
  final Future<void> Function(T? track) replaceOutgoingVideo;

  bool _disposed = false;
  bool _starting = false;
  bool _cancelRequested = false;
  bool _attached = false;
  bool _publishing = false;
  int _generation = 0;
  NativeStartedDisplayCapture<T>? _capture;
  Future<void> _sendOperations = Future.value();
  Future<void>? _stopping;

  bool get supported => !_disposed && provider?.isSupported == true;
  bool get canCancelStart =>
      !_disposed && _starting && !_cancelRequested && cancelPending != null;
  bool get busy => _starting || _stopping != null;
  bool get canStart => supported && !busy && _capture == null;
  bool get sharing => _publishing && _capture?.isLive == true;

  /// Call this only on the user's Start sharing action in an admitted call.
  Future<NativeScreenShareResult> start() async {
    final source = provider;
    if (source == null || !supported)
      return NativeScreenShareResult.unsupported;
    if (!canStart) {
      return NativeScreenShareResult.busy;
    }
    _starting = true;
    final generation = ++_generation;
    onChanged?.call();
    bool current() => !_disposed && generation == _generation;
    try {
      if (!current()) return NativeScreenShareResult.cancelled;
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
        if (!current() || !capture.isLive) return;
        await capture.startSending();
        if (current() && capture.isLive) _publishing = true;
      });
      if (!current() || !capture.isLive || !_publishing) {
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
      _cancelRequested = false;
      onChanged?.call();
    }
  }

  Future<void> _stopIfCurrent(NativeStartedDisplayCapture<T> expected) =>
      identical(_capture, expected) ? stop() : Future<void>.value();

  /// Stops immediately even while camera restoration is waiting for the
  /// sender bridge. A late chooser/start result can never attach a track.
  Future<void> stop() {
    if (_stopping case final operation?) return operation;
    _generation++;
    final capture = _capture;
    _capture = null;
    _publishing = false;
    final cancellation = _starting && !_cancelRequested ? cancelPending : null;
    if (_starting) _cancelRequested = true;
    final cancelling = cancellation == null
        ? null
        : _cancelNativeStart(cancellation);
    final stopping = capture == null ? null : _release(capture);
    if (capture == null && cancelling == null) {
      onChanged?.call();
      return Future<void>.value();
    }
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
    final completion = Future.wait([?cancelling, ?stopping, restoring]).then((
      _,
    ) {
      _stopping = null;
      onChanged?.call();
    });
    _stopping = completion;
    onChanged?.call();
    return completion;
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

  Future<void> _cancelNativeStart(Future<void> Function() cancel) async {
    try {
      await cancel();
    } catch (_) {
      // A late native result is still rejected by the generation check.
    }
  }

  Future<void> _release(NativeStartedDisplayCapture<T> capture) async {
    try {
      await capture.stop();
    } catch (_) {
      // Still attempt to restore the outbound camera or detach its sender.
    }
  }
}

/// Applies one captured track to the group members present at consent time.
/// New members never inherit a prior selection. A membership change stops the
/// capture and the controller restores all senders touched by that selection.
final class NativeGroupDisplayAudience<T extends Object> {
  NativeGroupDisplayAudience(this.cameraTrack);

  final T cameraTrack;
  final _members = <Object, Future<void> Function(T?)>{};
  List<Future<void> Function(T?)>? _selection;
  int _generation = 0;
  int _opening = 0;

  bool get canSelect => _members.isNotEmpty && _opening == 0;
  void Function()? onAudienceChanged;

  void openingPeer() {
    _opening++;
    _changed();
  }

  void finishedOpeningPeer() {
    _opening--;
    _changed();
  }

  void add(Object peer, Future<void> Function(T?) replace) {
    _members[peer] = replace;
    _changed();
  }

  void remove(Object peer) {
    if (_members.remove(peer) != null) _changed();
  }

  bool selectExistingMembers() {
    if (!canSelect) return false;
    _selection = List.of(_members.values);
    return true;
  }

  void _changed() {
    _generation++;
    onAudienceChanged?.call();
  }

  Future<void> replaceOutgoingVideo(T? track) async {
    final snapshot = _selection;
    if (snapshot == null)
      throw StateError('No screen share audience selected.');
    if (identical(track, cameraTrack)) {
      // A peer that has left can reject the restore. Detach on that sender only,
      // rather than blanking the successfully restored cameras of other peers.
      await Future.wait(
        snapshot.map((replace) async {
          try {
            await replace(track);
          } catch (_) {
            try {
              await replace(null);
            } catch (_) {}
          }
        }),
      );
      _selection = null;
      return;
    }
    final generation = _generation;
    for (final replace in snapshot) {
      if (generation != _generation) {
        throw StateError('Screen share audience changed.');
      }
      await replace(track);
    }
  }
}
