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

abstract interface class NativeGroupCallTransport {
  bool get groupCallsSupported;
  Future<CallFrame> startGroupCall(List<String> peers, NativeCallMedia media);
  Future<CallFrame> acceptGroupCall(String callId);
}

typedef NativeGroupCaptureFactory =
    Future<NativeCallGroupCapture> Function(
      NativeCallMedia kind,
      List<CallFrame> ice,
      bool Function() isCurrent,
    );

abstract interface class NativeCallGroupCapture {
  Future<NativeCallPeer> connectPeer(
    void Function(CallFrame signal) onSignal,
    void Function(bool connected) onConnection,
    bool Function() isCurrent,
  );
  void setMicrophoneEnabled(bool enabled);
  void setCameraEnabled(bool enabled);
  Future<void> close();
}

// Recovery belongs to a peer link, not the lifetime of group capture.
class _IceRecovery {
  Timer? timer;
  int generation = 0;
  int attempts = 0;

  void cancel() {
    generation++;
    timer?.cancel();
    timer = null;
  }
}

class _GroupCallLink {
  _GroupCallLink(this.name);
  final String name;
  NativeCallPeer? peer;
  bool connected = false;
  final recovery = _IceRecovery();
  Future<void> operations = Future.value();
  final pending = <CallFrame>[];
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

/// Optional peer support for refreshing TURN and restarting its ICE agent
/// without reacquiring local microphone or camera tracks.
abstract interface class NativeCallIceRecovery {
  Future<void> restartIce(
    List<CallFrame> freshServers,
    bool Function() isStillDisconnected,
  );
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
    this.group = false,
    this.invitees = const [],
  });
  final String peer;
  final bool group;
  final List<String> invitees;
  NativeCallGroupCapture? groupCapture;
  final _groupLinks = <String, _GroupCallLink>{};
  final _groupEarly = <CallFrame>[];
  final _privateAdmissionEarly = <CallFrame>[];
  Map<String, NativeCallPeer> get groupPeers => {
    for (final link in _groupLinks.values)
      if (link.peer != null) link.name: link.peer!,
  };
  int get groupConnectedCount =>
      _groupLinks.values.where((link) => link.connected).length;
  final NativeCallMedia kind;
  NativeCallPhase phase;
  String? id;
  NativeCallPeer? device;
  bool microphone = true;
  bool camera = false;
  bool admitted = false;
  bool offered = false;
  Timer? timer;
  final _recovery = _IceRecovery();
  Future<List<CallFrame>>? _refreshingIce;
  Future<void> signals = Future.value();
  final early = <CallFrame>[];
}

class NativeCallController extends ChangeNotifier {
  NativeCallController(
    this.transport,
    this.createMedia, {
    this.createGroupMedia,
    this.iceRecoveryDelay = const Duration(seconds: 3),
  }) {
    _subscription = transport.callFrames.listen(_frame);
  }

  final NativeCallTransport transport;
  final NativeCallMediaFactory createMedia;
  final Duration iceRecoveryDelay;
  final NativeGroupCaptureFactory? createGroupMedia;
  NativeGroupCallTransport? get _groups => transport is NativeGroupCallTransport
      ? transport as NativeGroupCallTransport
      : null;
  bool get canUseGroups =>
      _account != null &&
      createGroupMedia != null &&
      _groups?.groupCallsSupported == true;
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

  Future<void> startGroup(List<String> peers, NativeCallMedia kind) async {
    if (_disposed || _session != null || !canUseGroups) return;
    final account = _account!.toLowerCase();
    final names = <String, String>{
      for (final name in peers)
        if (_isName(name) && name.toLowerCase() != account)
          name.toLowerCase(): name,
    }.values.toList(growable: false);
    if (names.length < 2 || names.length > 9) return;
    notice = null;
    final s = NativeCallSession(
      peer: names.first,
      kind: kind,
      phase: NativeCallPhase.preparing,
      group: true,
      invitees: names,
    );
    _session = s;
    notifyListeners();
    await _joinGroup(s, incoming: false);
  }

  Future<void> accept() async {
    final s = _session;
    if (s == null || s.phase != NativeCallPhase.incoming) return;
    s.phase = NativeCallPhase.preparing;
    notifyListeners();
    if (s.group) {
      await _joinGroup(s, incoming: true);
    } else {
      await _join(s, incoming: true);
    }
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
        // Events from the accepted friend may arrive before the socket's
        // call-start reply reaches this controller. Only the confirmed ID
        // can reconcile the buffered events with the current session.
        final early = List<CallFrame>.of(s._privateAdmissionEarly);
        s._privateAdmissionEarly.clear();
        for (final frame in early) {
          if (!_current(s)) return;
          if (frame['callId'] == s.id) _frame(frame);
        }
        if (!_current(s)) return;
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

  Future<void> _joinGroup(NativeCallSession s, {required bool incoming}) async {
    final account = _account;
    try {
      if (!canUseGroups) {
        throw const NativeCallException(
          'Group calls are not available on this connection.',
        );
      }
      final ice = await transport.callIceServers();
      if (!_current(s)) return;
      if (!canUseGroups) {
        throw const NativeCallException(
          'Group calls are not available on this connection.',
        );
      }
      final capture = await createGroupMedia!(
        s.kind,
        ice,
        () => _current(s) && canUseGroups,
      );
      if (!_current(s)) {
        unawaited(capture.close().catchError((Object _) {}));
        return;
      }
      s.groupCapture = capture;
      s.camera = s.kind == NativeCallMedia.video;
      final response = incoming
          ? await _groups!.acceptGroupCall(s.id!)
          : await _groups!.startGroupCall(s.invitees, s.kind);
      final id = response['callId'];
      if (!_current(s)) {
        if (_account == account && _isId(id) && (!incoming || id == s.id)) {
          _sendBestEffort({'type': 'call_leave', 'callId': id});
        }
        return;
      }
      if (!_isId(id) ||
          (incoming && id != s.id) ||
          response['typeName'] != 'group') {
        throw const NativeCallException(
          'MineCord did not confirm this group call.',
        );
      }
      s.id = id as String;
      s.admitted = true;
      s.phase = incoming ? NativeCallPhase.connecting : NativeCallPhase.ringing;
      _schedule(
        s,
        incoming ? null : response['expiresInMs'],
        fallback: Duration(seconds: incoming ? 35 : 45),
      );
      if (!_syncGroupMembers(s, response['participants'])) {
        throw const NativeCallException(
          'MineCord did not confirm the group membership.',
        );
      }
      _sendMedia(s);
      // A successful accept response establishes the baseline. Apply frames
      // received while admission was pending only to this same call ID.
      final early = List<CallFrame>.of(s._groupEarly);
      s._groupEarly.clear();
      for (final frame in early) {
        if (!_current(s)) break;
        _groupFrame(s, frame);
      }
      if (_current(s)) notifyListeners();
    } on NativeCallException catch (error) {
      if (_current(s)) _clear(s, noticeText: error.message, notifyServer: true);
    } catch (_) {
      if (_current(s))
        _clear(
          s,
          noticeText:
              'The group call could not start. Check your connection and try again.',
          notifyServer: true,
        );
    }
  }

  bool _syncGroupMembers(NativeCallSession s, Object? value) {
    if (value is! List ||
        value.isEmpty ||
        value.length > 25 ||
        !value.every(_isName) ||
        !value.contains(_account))
      return false;
    final names = value.cast<String>().toSet()..remove(_account);
    for (final name in s._groupLinks.keys.toList()) {
      if (!names.contains(name)) _removeGroupLink(s, name);
    }
    if (names.isNotEmpty && s.phase == NativeCallPhase.ringing) {
      s.phase = NativeCallPhase.connecting;
      _schedule(s, null, fallback: const Duration(seconds: 35));
    }
    for (final name in names) {
      if (s._groupLinks.containsKey(name)) continue;
      final link = _GroupCallLink(name);
      s._groupLinks[name] = link;
      unawaited(_openGroupLink(s, link));
    }
    return true;
  }

  bool _linkCurrent(NativeCallSession s, _GroupCallLink link) =>
      _current(s) && s.admitted && identical(s._groupLinks[link.name], link);

  Future<void> _openGroupLink(NativeCallSession s, _GroupCallLink link) async {
    try {
      final device = await s.groupCapture!.connectPeer(
        (signal) {
          if (_linkCurrent(s, link)) _sendSignal(s, signal, target: link.name);
        },
        (connected) {
          if (!_linkCurrent(s, link) || link.connected == connected) return;
          link.connected = connected;
          if (connected) {
            link.recovery.cancel();
          } else {
            _scheduleIceRecovery(
              s,
              link.name,
              link.peer,
              link.recovery,
              () => _linkCurrent(s, link) && !link.connected,
              (operation) => _queueGroup(s, link, operation),
            );
          }
          _refreshGroupConnection(s);
        },
        () => _linkCurrent(s, link),
      );
      if (!_linkCurrent(s, link)) {
        unawaited(_release(device));
        return;
      }
      link.peer = device;
      if (_account!.compareTo(link.name) < 0) {
        _queueGroup(s, link, () => device.offer());
      }
      for (final signal in link.pending) {
        _receiveGroup(s, link, signal);
      }
      link.pending.clear();
      notifyListeners();
    } catch (_) {
      if (_linkCurrent(s, link)) {
        _removeGroupLink(s, link.name);
        _refreshGroupConnection(s);
      }
    }
  }

  void _queueGroup(
    NativeCallSession s,
    _GroupCallLink link,
    Future<void> Function() operation,
  ) {
    link.operations = link.operations.then((_) async {
      if (!_linkCurrent(s, link)) return;
      try {
        await operation();
      } catch (_) {
        if (_linkCurrent(s, link)) {
          _removeGroupLink(s, link.name);
          _refreshGroupConnection(s);
        }
      }
    });
  }

  void _receiveGroup(
    NativeCallSession s,
    _GroupCallLink link,
    CallFrame signal,
  ) {
    final device = link.peer;
    if (device == null) {
      if (link.pending.length < 128) link.pending.add(signal);
    } else if (signal['renegotiate'] == true) {
      if (_account!.compareTo(link.name) < 0)
        _queueGroup(s, link, () => device.offer());
    } else {
      _queueGroup(s, link, () => device.receive(signal));
    }
  }

  void _removeGroupLink(NativeCallSession s, String name) {
    final link = s._groupLinks.remove(name);
    link?.recovery.cancel();
    link?.pending.clear();
    final device = link?.peer;
    if (device != null) unawaited(_release(device));
  }

  void _refreshGroupConnection(NativeCallSession s) {
    final count = s.groupConnectedCount;
    if (count > 0 && s.phase != NativeCallPhase.connected) {
      s.phase = NativeCallPhase.connected;
      s.timer?.cancel();
    } else if (count == 0 && s.phase == NativeCallPhase.connected) {
      s.phase = NativeCallPhase.connecting;
      _schedule(s, null, fallback: const Duration(seconds: 35));
    }
    notifyListeners();
  }

  void _groupFrame(NativeCallSession s, CallFrame frame) {
    if (frame['callId'] != s.id) return;
    final type = frame['type'];
    if (!s.admitted) {
      if (s.phase == NativeCallPhase.preparing && s._groupEarly.length < 256) {
        s._groupEarly.add(frame);
      }
      return;
    }
    if (type == 'call_member_joined' && frame['typeName'] == 'group') {
      if (_syncGroupMembers(s, frame['participants'])) {
        _sendMedia(s);
        _refreshGroupConnection(s);
      }
    } else if (type == 'call_member_left') {
      final name = frame['user'];
      if (name is String && s._groupLinks.containsKey(name)) {
        _removeGroupLink(s, name);
        _refreshGroupConnection(s);
      }
    } else if (type == 'call_signal') {
      final link = s._groupLinks[frame['from']];
      if (link == null) return;
      if (frame['data'] case final CallFrame signal) {
        if (validNativeCallSignal(signal)) _receiveGroup(s, link, signal);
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
    if (type == 'ready') {
      notifyListeners();
      return;
    }
    final id = frame['callId'];
    if (type == 'incoming_call') {
      final peer = frame['from'];
      final kind = NativeCallMedia.parse(frame['mediaType']);
      final peers = frame['participants'];
      final group = frame['typeName'] == 'group';
      if (s != null ||
          !_isId(id) ||
          !_isName(peer) ||
          kind == null ||
          frame['recipientPresence'] == 'offline' ||
          (group ? !canUseGroups : frame['typeName'] != 'private') ||
          peers is! List ||
          !peers.contains(peer) ||
          peers.contains(_account) ||
          (group
              ? (peers.length > 24 || !peers.every(_isName))
              : peers.length != 1) ||
          (peer as String).toLowerCase() == _account!.toLowerCase())
        return;
      notice = null;
      final invite = NativeCallSession(
        id: id as String,
        group: group,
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
    if (type == 'call_transport_disconnected') {
      if (s != null) {
        _clear(s, noticeText: 'Disconnected from MineCord.');
      } else {
        notifyListeners();
      }
      return;
    }
    if (s == null) return;
    if (s.group && s.id == null && s.phase == NativeCallPhase.preparing) {
      if (_isId(id) &&
          s._groupEarly.length < 256 &&
          const {
            'call_member_joined',
            'call_member_left',
            'call_signal',
          }.contains(type)) {
        s._groupEarly.add(frame);
      }
      return;
    }
    if (!s.group && s.id == null && s.phase == NativeCallPhase.preparing) {
      if (_isId(id) && s._privateAdmissionEarly.length < 128) {
        final expectedPeer = switch (type) {
          'call_member_joined' => frame['user'] == s.peer && _hasPeer(frame, s),
          'call_declined' || 'call_member_left' => frame['user'] == s.peer,
          'call_signal' =>
            frame['from'] == s.peer &&
                frame['data'] is CallFrame &&
                validNativeCallSignal(frame['data'] as CallFrame),
          'call_cancelled' || 'call_ended' => true,
          _ => false,
        };
        if (expectedPeer) s._privateAdmissionEarly.add(frame);
      }
      return;
    }
    if (s.id == null || id != s.id) return;
    if (s.group &&
        !const {
          'call_cancelled',
          'call_ended',
          'call_left',
          'call_state_sync',
        }.contains(type)) {
      _groupFrame(s, frame);
      return;
    }
    switch (type) {
      case 'call_cancelled':
      case 'call_left':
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

  Future<List<CallFrame>> _refreshIce(NativeCallSession s) async {
    final existing = s._refreshingIce;
    if (existing != null) return existing;
    final request = transport.callIceServers();
    s._refreshingIce = request;
    try {
      return await request;
    } finally {
      if (identical(s._refreshingIce, request)) s._refreshingIce = null;
    }
  }

  void _scheduleIceRecovery(
    NativeCallSession s,
    String partner,
    NativeCallPeer? peer,
    _IceRecovery recovery,
    bool Function() stillDisconnected,
    void Function(Future<void> Function()) enqueue,
  ) {
    // Follow the existing browser/native deterministic offerer convention.
    // The answering side keeps listening and never starts a competing offer.
    if (peer is! NativeCallIceRecovery ||
        _account == null ||
        _account!.compareTo(partner) >= 0 ||
        recovery.timer != null ||
        recovery.attempts >= 2) {
      return;
    }
    final restartable = peer as NativeCallIceRecovery;
    final generation = recovery.generation;
    bool current() =>
        _current(s) && recovery.generation == generation && stillDisconnected();
    recovery.timer = Timer(iceRecoveryDelay, () async {
      recovery.timer = null;
      if (!current()) return;
      recovery.attempts++;
      var freshServers = <CallFrame>[];
      try {
        freshServers = await _refreshIce(s).timeout(const Duration(seconds: 5));
      } catch (_) {
        // Keep the pinned peer configuration if relay refresh is unavailable.
      }
      if (!current()) return;
      enqueue(() async {
        if (!current()) return;
        try {
          await restartable.restartIce(freshServers, current);
        } catch (_) {
          // A failed recovery attempt doesn't remove a group member or bypass
          // the existing call-level timeout. Other links are unaffected.
        }
      });
    });
  }

  void _setConnected(NativeCallSession s, bool connected) {
    if (connected && s.phase == NativeCallPhase.connecting) {
      s._recovery.cancel();
      s.timer?.cancel();
      s.phase = NativeCallPhase.connected;
      notifyListeners();
    } else if (!connected && s.phase == NativeCallPhase.connected) {
      s.phase = NativeCallPhase.connecting;
      _scheduleIceRecovery(
        s,
        s.peer,
        s.device,
        s._recovery,
        () => s.phase == NativeCallPhase.connecting,
        (operation) => _queue(s, operation),
      );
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

  void _sendSignal(NativeCallSession s, CallFrame signal, {String? target}) {
    unawaited(
      transport
          .sendCallFrame({
            'type': 'call_signal',
            'callId': s.id,
            'to': target ?? s.peer,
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
    if (s == null ||
        (s.device == null && s.groupCapture == null) ||
        !s.admitted)
      return;
    s.microphone = !s.microphone;
    s.device?.setMicrophoneEnabled(s.microphone);
    s.groupCapture?.setMicrophoneEnabled(s.microphone);
    _sendMedia(s);
    notifyListeners();
  }

  void toggleCamera() {
    final s = _session;
    if (s == null ||
        (s.device == null && s.groupCapture == null) ||
        !s.admitted ||
        s.kind != NativeCallMedia.video)
      return;
    s.camera = !s.camera;
    s.device?.setCameraEnabled(s.camera);
    s.groupCapture?.setCameraEnabled(s.camera);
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
    s._recovery.cancel();
    s.timer?.cancel();
    s.early.clear();
    s._groupEarly.clear();
    s._privateAdmissionEarly.clear();
    final capture = s.groupCapture;
    s.groupCapture = null;
    if (capture != null) unawaited(capture.close().catchError((Object _) {}));
    for (final name in s._groupLinks.keys.toList()) {
      _removeGroupLink(s, name);
    }
    final media = s.device;
    s.device = null;
    if (media != null) unawaited(_release(media));
    if (notifyServer && s.id != null) {
      _sendBestEffort({
        'type': s.admitted
            ? (s.group ? 'call_leave' : 'call_end')
            : 'call_decline',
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
