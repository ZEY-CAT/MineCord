import 'dart:async';

import 'package:flutter/foundation.dart';

typedef CallFrame = Map<String, dynamic>;

enum NativeCallPhase { incoming, preparing, ringing, connecting, connected }

enum NativeCallMedia {
  audio,
  video;

  static NativeCallMedia? parse(Object? value) => switch (value) {
    'audio' => audio,
    'video' => video,
    _ => null,
  };
}

abstract interface class NativeCallTransport {
  Stream<CallFrame> get callFrames;
  Future<List<CallFrame>> callIceServers();
  Future<CallFrame> startPrivateCall(String peer, NativeCallMedia media);
  Future<CallFrame> acceptPrivateCall(String callId);
  Future<void> sendCallFrame(CallFrame frame);
}

/// Each user action creates its own media session. The factory must release
/// any media it acquired if creation fails or is canceled.
typedef NativeCallMediaFactory =
    Future<NativeCallPeer> Function(
      NativeCallMedia kind,
      List<CallFrame> ice,
      void Function(CallFrame signal) onSignal,
      void Function(bool connected) onConnection,
      bool Function() isCurrent,
    );

abstract interface class NativeCallPeer {
  Future<void> offer({bool iceRestart = false});
  Future<void> receive(CallFrame signal);
  void setMicrophoneEnabled(bool enabled);
  void setCameraEnabled(bool enabled);
  Future<void> close();
}

class NativeCallException implements Exception {
  const NativeCallException(this.message);
  final String message;
}

class NativeCallSession {
  NativeCallSession({
    required this.peer,
    required this.kind,
    required this.phase,
    this.id,
  });
  final String peer;
  final NativeCallMedia kind;
  NativeCallPhase phase;
  String? id;
  NativeCallPeer? device;
  bool microphone = true;
  bool camera = false;
  bool admitted = false;
  bool offered = false;
  Timer? timer;
  Future<void> signals = Future.value();
  final early = <CallFrame>[];
}

class NativeCallController extends ChangeNotifier {
  NativeCallController(this.transport, this.createMedia) {
    _subscription = transport.callFrames.listen(_frame);
  }

  final NativeCallTransport transport;
  final NativeCallMediaFactory createMedia;
  late final StreamSubscription<CallFrame> _subscription;
  NativeCallSession? _session;
  NativeCallSession? get session => _session;
  String? _account;
  String? notice;
  bool _disposed = false;

  void setAccount(String? name) {
    if (_account == name) return;
    _account = name;
    final old = _session;
    if (old != null) _clear(old, notifyServer: true);
    notice = null;
  }

  static bool _isId(Object? value) =>
      value is String && RegExp(r'^[A-Za-z0-9_-]{1,100}$').hasMatch(value);
  static bool _isName(Object? value) =>
      value is String &&
      value.trim().isNotEmpty &&
      value.length <= 24 &&
      !value.codeUnits.any((v) => v < 32 || v == 127);

  bool _current(NativeCallSession s) => !_disposed && identical(s, _session);

  Future<void> start(String peer, NativeCallMedia kind) async {
    if (_disposed ||
        _session != null ||
        !_isName(peer) ||
        _account == null ||
        peer.toLowerCase() == _account!.toLowerCase())
      return;
    notice = null;
    final s = NativeCallSession(
      peer: peer,
      kind: kind,
      phase: NativeCallPhase.preparing,
    );
    _session = s;
    notifyListeners();
    await _join(s, incoming: false);
  }

  Future<void> accept() async {
    final s = _session;
    if (s == null || s.phase != NativeCallPhase.incoming) return;
    s.phase = NativeCallPhase.preparing;
    notifyListeners();
    await _join(s, incoming: true);
  }

  Future<void> _join(NativeCallSession s, {required bool incoming}) async {
    final account = _account;
    try {
      final ice = await transport.callIceServers();
      if (!_current(s)) return;
      final device = await createMedia(
        s.kind,
        ice,
        (signal) {
          if (_current(s) && s.admitted) _sendSignal(s, signal);
        },
        (connected) {
          if (!_current(s) || !s.admitted) return;
          _setConnected(s, connected);
        },
        () => _current(s),
      );
      if (!_current(s)) {
        unawaited(_release(device));
        return;
      }
      s.device = device;
      s.camera = s.kind == NativeCallMedia.video;
      final response = incoming
          ? await transport.acceptPrivateCall(s.id!)
          : await transport.startPrivateCall(s.peer, s.kind);
      final id = response['callId'];
      if (!_current(s)) {
        // If the server accepted after we canceled, immediately remove the
        // pending call in this account rather than leaving it ringing.
        if (account != null &&
            _account == account &&
            _isId(id) &&
            (!incoming || id == s.id)) {
          _sendBestEffort({'type': 'call_end', 'callId': id});
        }
        return;
      }
      if (!_isId(id) || (incoming && id != s.id)) {
        throw const NativeCallException('MineCord did not confirm this call.');
      }
      s.id = id as String;
      s.admitted = true;
      if (incoming) {
        if (!_hasPeer(response, s)) {
          throw const NativeCallException(
            'Only one-to-one calls are supported in this preview.',
          );
        }
        _connect(s);
      } else {
        s.phase = NativeCallPhase.ringing;
        _schedule(
          s,
          response['expiresInMs'],
          fallback: const Duration(seconds: 45),
        );
        notifyListeners();
      }
    } on NativeCallException catch (error) {
      if (_current(s)) _clear(s, noticeText: error.message, notifyServer: true);
    } catch (_) {
      if (_current(s)) {
        _clear(
          s,
          noticeText:
              'The call could not start. Check your connection and try again.',
          notifyServer: true,
        );
      }
    }
  }

  static Duration _duration(Object? ms, Duration fallback) =>
      ms is int && ms >= 100 && ms <= 120000
      ? Duration(milliseconds: ms)
      : fallback;

  void _schedule(
    NativeCallSession s,
    Object? ms, {
    required Duration fallback,
  }) {
    s.timer?.cancel();
    s.timer = Timer(_duration(ms, fallback), () {
      if (!_current(s)) return;
      _clear(
        s,
        notifyServer: true,
        noticeText: switch (s.phase) {
          NativeCallPhase.connecting => 'Call media could not connect.',
          _ => 'The call was not answered.',
        },
      );
    });
  }

  bool _hasPeer(CallFrame frame, NativeCallSession s) {
    final peers = frame['participants'];
    if (peers is! List || peers.length != 2 || frame['typeName'] != 'private')
      return false;
    return peers.contains(_account) && peers.contains(s.peer);
  }

  void _frame(CallFrame frame) {
    if (_disposed || _account == null) return;
    final type = frame['type'];
    final s = _session;
    final id = frame['callId'];
    if (type == 'incoming_call') {
      final peer = frame['from'];
      final kind = NativeCallMedia.parse(frame['mediaType']);
      final peers = frame['participants'];
      if (s != null ||
          !_isId(id) ||
          !_isName(peer) ||
          kind == null ||
          frame['recipientPresence'] == 'offline' ||
          frame['typeName'] != 'private' ||
          peers is! List ||
          peers.length != 1 ||
          peers.single != peer ||
          (peer as String).toLowerCase() == _account!.toLowerCase())
        return;
      notice = null;
      final invite = NativeCallSession(
        id: id as String,
        peer: peer,
        kind: kind,
        phase: NativeCallPhase.incoming,
      );
      _session = invite;
      _schedule(
        invite,
        frame['expiresInMs'],
        fallback: const Duration(seconds: 45),
      );
      notifyListeners();
      return;
    }
    if (s == null) return;
    if (type == 'call_transport_disconnected') {
      _clear(s, noticeText: 'Disconnected from MineCord.');
      return;
    }
    if (s.id == null || id != s.id) return;
    switch (type) {
      case 'call_cancelled':
      case 'call_ended':
        _clear(
          s,
          noticeText: frame['reason'] == 'timeout'
              ? 'The call was not answered.'
              : 'Call ended.',
        );
      case 'call_declined':
      case 'call_member_left':
        if (frame['user'] == s.peer) _clear(s, noticeText: 'Call ended.');
      case 'call_state_sync':
        if (!s.admitted &&
            (frame['state'] == 'accepted' || frame['state'] == 'declined')) {
          _clear(s, noticeText: 'This call was answered on another device.');
        }
      case 'call_member_joined':
        if (_hasPeer(frame, s) &&
            frame['user'] == s.peer &&
            s.phase == NativeCallPhase.ringing) {
          _connect(s);
        }
      case 'call_signal':
        if (frame['from'] != s.peer) return;
        if (frame['data'] case final CallFrame signal) {
          if (!validNativeCallSignal(signal)) return;
          if (s.phase == NativeCallPhase.preparing ||
              s.phase == NativeCallPhase.ringing) {
            if (s.early.length < 128) s.early.add(signal);
          } else if (s.phase == NativeCallPhase.connecting ||
              s.phase == NativeCallPhase.connected) {
            _receive(s, signal);
          }
        }
    }
  }

  void _connect(NativeCallSession s) {
    s.phase = NativeCallPhase.connecting;
    _schedule(s, null, fallback: const Duration(seconds: 35));
    notifyListeners();
    _sendMedia(s);
    final buffered = List<CallFrame>.from(s.early);
    s.early.clear();
    // Match the existing browser's exact, case-sensitive peer ordering.
    if (_account!.compareTo(s.peer) < 0 && !s.offered) {
      s.offered = true;
      _queue(s, () => s.device!.offer());
    }
    for (final signal in buffered) {
      _receive(s, signal);
    }
  }

  void _setConnected(NativeCallSession s, bool connected) {
    if (connected && s.phase == NativeCallPhase.connecting) {
      s.timer?.cancel();
      s.phase = NativeCallPhase.connected;
      notifyListeners();
    } else if (!connected && s.phase == NativeCallPhase.connected) {
      s.phase = NativeCallPhase.connecting;
      _schedule(s, null, fallback: const Duration(seconds: 25));
      notifyListeners();
    }
  }

  void _queue(NativeCallSession s, Future<void> Function() action) {
    s.signals = s.signals.then((_) async {
      if (!_current(s)) return;
      try {
        await action();
      } catch (_) {
        if (_current(s))
          _clear(
            s,
            noticeText: 'Call media could not connect.',
            notifyServer: true,
          );
      }
    });
  }

  void _receive(NativeCallSession s, CallFrame signal) {
    if (signal['renegotiate'] == true) {
      if (_account!.compareTo(s.peer) < 0) _queue(s, () => s.device!.offer());
      return;
    }
    _queue(s, () => s.device!.receive(signal));
  }

  void _sendSignal(NativeCallSession s, CallFrame signal) {
    unawaited(
      transport
          .sendCallFrame({
            'type': 'call_signal',
            'callId': s.id,
            'to': s.peer,
            'data': signal,
          })
          .catchError((Object _) {
            if (_current(s))
              _clear(s, noticeText: 'Disconnected from MineCord.');
          }),
    );
  }

  void _sendMedia(NativeCallSession s) => _sendBestEffort({
    'type': 'call_media',
    'callId': s.id,
    'audio': s.microphone,
    'video': s.camera,
  });

  void toggleMicrophone() {
    final s = _session;
    if (s == null || s.device == null || !s.admitted) return;
    s.microphone = !s.microphone;
    s.device!.setMicrophoneEnabled(s.microphone);
    _sendMedia(s);
    notifyListeners();
  }

  void toggleCamera() {
    final s = _session;
    if (s == null ||
        s.device == null ||
        !s.admitted ||
        s.kind != NativeCallMedia.video)
      return;
    s.camera = !s.camera;
    s.device!.setCameraEnabled(s.camera);
    _sendMedia(s);
    notifyListeners();
  }

  void end() {
    final s = _session;
    if (s != null) _clear(s, notifyServer: true);
  }

  void dismissNotice() {
    if (_disposed || notice == null) return;
    notice = null;
    notifyListeners();
  }

  void _sendBestEffort(CallFrame frame) =>
      unawaited(transport.sendCallFrame(frame).catchError((Object _) {}));

  Future<void> _release(NativeCallPeer device) async {
    try {
      await device.close();
    } catch (_) {}
  }

  void _clear(
    NativeCallSession s, {
    String? noticeText,
    bool notifyServer = false,
  }) {
    if (!identical(s, _session)) return;
    _session = null;
    s.timer?.cancel();
    s.early.clear();
    final media = s.device;
    s.device = null;
    if (media != null) unawaited(_release(media));
    if (notifyServer && s.id != null) {
      _sendBestEffort({
        'type': s.admitted ? 'call_end' : 'call_decline',
        'callId': s.id,
      });
    }
    notice = noticeText;
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    final s = _session;
    if (s != null) _clear(s, notifyServer: true);
    unawaited(_subscription.cancel());
    super.dispose();
  }
}

bool validNativeCallSignal(CallFrame data) {
  if (data.length != 1) return false;
  if (data['renegotiate'] == true) return true;
  if (data['description'] case final CallFrame description) {
    final kind = description['type'];
    final sdp = description['sdp'];
    return (kind == 'offer' || kind == 'answer') &&
        sdp is String &&
        sdp.isNotEmpty &&
        sdp.length <= 100000;
  }
  if (data['candidate'] case final CallFrame candidate) {
    final value = candidate['candidate'];
    final mid = candidate['sdpMid'];
    final index = candidate['sdpMLineIndex'];
    return value is String &&
        value.isNotEmpty &&
        value.length <= 4096 &&
        (mid == null || mid is String && mid.length <= 128) &&
        (index == null || index is int && index >= 0 && index <= 32);
  }
  return false;
}
