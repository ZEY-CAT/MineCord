import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
// The pinned SDK's sender requires only the native ID registered by our bridge.
// ignore: implementation_imports
import 'package:flutter_webrtc/src/native/media_stream_track_impl.dart';

import 'native_screen_share.dart';

/// A separate ScreenCaptureKit bridge, never the plugin's display fallback.
final class MacOsCallDisplayProvider
    implements NativeConsentedDisplayProvider<MediaStreamTrack> {
  static const _channel = MethodChannel('net.minecord/call-display');
  static const _preview = bool.fromEnvironment(
    'MINECORD_PREVIEW_NATIVE_MACOS_SHARE',
  );

  MacOsCallDisplayProvider() : _enabled = _preview;

  @visibleForTesting
  MacOsCallDisplayProvider.forTest({required bool enabled})
    : _enabled = enabled;

  final bool _enabled;
  static int _nextOwner = 0;
  final String _owner = '${++_nextOwner}';
  bool _supported = false;
  NativeDisplaySelection? _selected;
  String? _receipt;

  Future<bool> probe() async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.macOS || !_enabled) {
      return false;
    }
    try {
      return _supported =
          await _channel.invokeMethod<bool>('supported') == true;
    } catch (_) {
      return false;
    }
  }

  @override
  bool get isSupported => _supported;

  @override
  Future<NativeDisplaySelection?> chooseSource() async {
    _receipt = await _channel.invokeMethod<String>('choose', _owner);
    return _selected = _receipt == null ? null : NativeDisplaySelection();
  }

  @override
  Future<NativeStartedDisplayCapture<MediaStreamTrack>> startSelected(
    NativeDisplaySelection selection,
  ) async {
    final receipt = _receipt;
    if (!identical(selection, _selected) || receipt == null) {
      throw StateError('Screen selection is no longer active.');
    }
    _selected = null;
    _receipt = null;
    final id = await _channel.invokeMethod<String>('start', receipt);
    if (id == null || id.isEmpty) {
      throw StateError('Screen capture did not start.');
    }
    return _MacDisplayCapture(selection, id);
  }

  Future<void> cancelPending() async {
    _selected = null;
    _receipt = null;
    if (_supported) {
      try {
        await _channel.invokeMethod<void>('cancelPending', _owner);
      } catch (_) {}
    }
  }
}

final class _MacDisplayCapture
    implements NativeStartedDisplayCapture<MediaStreamTrack> {
  _MacDisplayCapture(this.selection, this._id)
    : videoTrack = MediaStreamTrackNative(_id, _id, 'video', true, '') {
    ended = _watch();
  }

  static const _channel = MethodChannel('net.minecord/call-display');
  final String _id;
  @override
  final NativeDisplaySelection selection;
  @override
  final MediaStreamTrack videoTrack;
  @override
  late final Future<void> ended;
  bool _live = true;

  @override
  bool get isLive => _live;

  Future<void> _watch() async {
    try {
      await _channel.invokeMethod<void>('waitEnded', _id);
    } finally {
      _live = false;
    }
  }

  @override
  Future<void> startSending() async {
    if (!_live ||
        await _channel.invokeMethod<bool>('beginFrames', _id) != true) {
      throw StateError('Screen capture ended before frame delivery.');
    }
  }

  @override
  Future<void> stop() async {
    _live = false;
    await _channel.invokeMethod<void>('stop', _id);
  }
}
