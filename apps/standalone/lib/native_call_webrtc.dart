import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

import 'native_call_macos_share.dart';
import 'native_calls.dart';
import 'native_screen_share.dart';

/// One explicitly acquired camera/microphone stream, shared by all group peers.
class WebRtcGroupCapture implements NativeCallGroupCapture {
  WebRtcGroupCapture._(this._local, this._ice, this.localVideo) {
    if (_local.getVideoTracks().firstOrNull case final camera?) {
      final audience = _audience = NativeGroupDisplayAudience(camera);
      audience.onAudienceChanged = _audienceChanged;
      unawaited(_setupDisplay(audience, camera));
    }
  }

  final MediaStream _local;
  final List<CallFrame> _ice;
  final RTCVideoRenderer? localVideo;
  bool _closed = false;
  NativeGroupDisplayAudience<MediaStreamTrack>? _audience;
  MacOsCallDisplayProvider? _displayProvider;
  NativeScreenShareController<MediaStreamTrack>? displayShare;
  final displayState = ValueNotifier<int>(0);

  bool get canStartDisplayShare => !_closed && _audience?.canSelect == true;

  void _displayChanged() {
    if (!_closed) displayState.value++;
  }

  void _audienceChanged() {
    final share = displayShare;
    if (share != null && (share.busy || share.sharing)) {
      unawaited(share.stop());
      unawaited(_displayProvider!.cancelPending());
    }
    _displayChanged();
  }

  Future<void> _setupDisplay(
    NativeGroupDisplayAudience<MediaStreamTrack> audience,
    MediaStreamTrack camera,
  ) async {
    final provider = MacOsCallDisplayProvider();
    if (!await provider.probe() || _closed) return;
    _displayProvider = provider;
    displayShare = NativeScreenShareController(
      provider: provider,
      cameraTrack: camera,
      replaceOutgoingVideo: audience.replaceOutgoingVideo,
      onChanged: _displayChanged,
    );
    _displayChanged();
  }

  Future<NativeScreenShareResult> startDisplayShare() async {
    final share = displayShare;
    if (share == null || !share.supported) {
      return NativeScreenShareResult.unsupported;
    }
    if (!share.canStart || !_audience!.selectExistingMembers()) {
      return NativeScreenShareResult.busy;
    }
    return share.start();
  }

  static Future<NativeCallGroupCapture> create(
    NativeCallMedia kind,
    List<CallFrame> ice,
    bool Function() isCurrent,
  ) async {
    MediaStream? stream;
    RTCVideoRenderer? renderer;
    final video = kind == NativeCallMedia.video;
    try {
      if (!isCurrent()) throw const NativeCallException('Call canceled.');
      stream = await navigator.mediaDevices.getUserMedia({
        'audio': true,
        'video': video ? {'facingMode': 'user'} : false,
      });
      if (!isCurrent() ||
          stream.getAudioTracks().isEmpty ||
          (video && stream.getVideoTracks().isEmpty)) {
        throw const NativeCallException('Call media could not be acquired.');
      }
      if (video) {
        renderer = RTCVideoRenderer();
        await renderer.initialize();
        if (!isCurrent()) throw const NativeCallException('Call canceled.');
        renderer.srcObject = stream;
      }
      return WebRtcGroupCapture._(stream, ice, renderer);
    } catch (_) {
      if (stream != null) await WebRtcCallPeer._disposeLocal(stream);
      if (renderer != null) await WebRtcCallPeer._ignore(renderer.dispose);
      throw const NativeCallException(
        'Could not use the microphone or camera. Check permissions and try again.',
      );
    }
  }

  @override
  Future<NativeCallPeer> connectPeer(
    void Function(CallFrame) onSignal,
    void Function(bool) onConnection,
    bool Function() isCurrent,
  ) async {
    final audience = _audience;
    audience?.openingPeer();
    try {
      return await WebRtcCallPeer._open(
        localVideo == null ? NativeCallMedia.audio : NativeCallMedia.video,
        _ice,
        onSignal,
        onConnection,
        () => !_closed && isCurrent(),
        shared: _local,
        audience: audience,
      );
    } finally {
      audience?.finishedOpeningPeer();
    }
  }

  @override
  void setMicrophoneEnabled(bool enabled) {
    if (_closed) return;
    for (final track in _local.getAudioTracks()) {
      track.enabled = enabled;
    }
  }

  @override
  void setCameraEnabled(bool enabled) {
    if (_closed) return;
    for (final track in _local.getVideoTracks()) {
      track.enabled = enabled;
    }
  }

  @override
  Future<void> close() async {
    if (_closed) return;
    _closed = true;
    _audience?.onAudienceChanged = null;
    final stopShare = displayShare?.dispose();
    final cancel = _displayProvider?.cancelPending();
    displayState.dispose();
    final stop = WebRtcCallPeer._disposeLocal(_local);
    if (localVideo != null) {
      localVideo!.srcObject = null;
      await WebRtcCallPeer._ignore(localVideo!.dispose);
    }
    await Future.wait([stop, ?stopShare, ?cancel]);
  }
}

/// The native plugin captures actual microphone/camera tracks and exchanges
/// standard WebRTC descriptions and ICE candidates with MineCord's web client.
class WebRtcCallPeer implements NativeCallPeer, NativeCallIceRecovery {
  WebRtcCallPeer._(
    this._pc,
    this._local,
    this.localVideo,
    this.remoteVideo,
    this._send,
    this._connection,
    this._ownsLocal,
    this._groupDisplayAudience,
  );

  final RTCPeerConnection _pc;
  final MediaStream _local;
  final bool _ownsLocal;
  final NativeGroupDisplayAudience<MediaStreamTrack>? _groupDisplayAudience;
  final RTCVideoRenderer? localVideo;
  final RTCVideoRenderer? remoteVideo;
  final void Function(CallFrame) _send;
  final void Function(bool) _connection;
  final _localIce = <CallFrame>[];
  final _remoteIce = <RTCIceCandidate>[];
  bool _closed = false;
  bool _localSent = false;
  bool _hasRemoteDescription = false;
  bool _hasRemoteAudio = false;
  MacOsCallDisplayProvider? _displayProvider;
  NativeScreenShareController<MediaStreamTrack>? displayShare;
  final displayState = ValueNotifier<int>(0);

  void _displayChanged() {
    if (!_closed) displayState.value++;
  }

  Future<void> _setupDisplay(
    RTCRtpSender sender,
    MediaStreamTrack camera,
  ) async {
    final provider = MacOsCallDisplayProvider();
    if (!await provider.probe() || _closed) return;
    _displayProvider = provider;
    displayShare = NativeScreenShareController(
      provider: provider,
      cameraTrack: camera,
      replaceOutgoingVideo: sender.replaceTrack,
      onChanged: _displayChanged,
    );
    _displayChanged();
  }

  bool _transportConnected = false;

  static Future<NativeCallPeer> create(
    NativeCallMedia kind,
    List<CallFrame> ice,
    void Function(CallFrame) onSignal,
    void Function(bool) onConnection,
    bool Function() isCurrent,
  ) => _open(kind, ice, onSignal, onConnection, isCurrent);

  static Future<NativeCallPeer> _open(
    NativeCallMedia kind,
    List<CallFrame> ice,
    void Function(CallFrame) onSignal,
    void Function(bool) onConnection,
    bool Function() isCurrent, {
    MediaStream? shared,
    NativeGroupDisplayAudience<MediaStreamTrack>? audience,
  }) async {
    MediaStream? local;
    RTCPeerConnection? pc;
    RTCVideoRenderer? localVideo;
    RTCVideoRenderer? remoteVideo;
    WebRtcCallPeer? peer;
    final video = kind == NativeCallMedia.video;
    try {
      if (!isCurrent()) throw const NativeCallException('Call canceled.');
      local =
          shared ??
          await navigator.mediaDevices.getUserMedia({
            'audio': true,
            'video': video ? {'facingMode': 'user'} : false,
          });
      if (!isCurrent()) throw const NativeCallException('Call canceled.');
      if (local.getAudioTracks().isEmpty ||
          (video && local.getVideoTracks().isEmpty)) {
        throw const NativeCallException(
          'Could not use the microphone or camera.',
        );
      }
      pc = await createPeerConnection({
        'iceServers': ice,
        'sdpSemantics': 'unified-plan',
      });
      if (!isCurrent()) throw const NativeCallException('Call canceled.');
      if (video) {
        remoteVideo = RTCVideoRenderer();
        if (shared == null) {
          localVideo = RTCVideoRenderer();
          await localVideo.initialize();
          localVideo.srcObject = local;
        }
        await remoteVideo.initialize();
      }
      if (!isCurrent()) throw const NativeCallException('Call canceled.');
      final connection = peer = WebRtcCallPeer._(
        pc,
        local,
        localVideo,
        remoteVideo,
        onSignal,
        onConnection,
        shared == null,
        audience,
      );
      pc.onIceCandidate = connection._onLocalIce;
      pc.onTrack = (event) {
        if (connection._closed) return;
        if (event.track.kind == 'audio') connection._hasRemoteAudio = true;
        if (event.track.kind == 'video' && event.streams.isNotEmpty) {
          remoteVideo?.srcObject = event.streams.first;
        }
        // Remote audio is playout on the peer connection, not a microphone loop.
        connection._reportConnection();
      };
      pc.onConnectionState = (state) {
        connection._transportConnected =
            state == RTCPeerConnectionState.RTCPeerConnectionStateConnected;
        connection._reportConnection();
      };
      for (final track in local.getTracks()) {
        final sender = await pc.addTrack(track, local);
        if (video && track.kind == 'video') {
          if (audience != null) {
            audience.add(connection, sender.replaceTrack);
          } else if (shared == null) {
            unawaited(connection._setupDisplay(sender, track));
          }
        }
        if (!isCurrent()) throw const NativeCallException('Call canceled.');
      }
      return connection;
    } catch (_) {
      if (peer != null) {
        await peer.close();
      } else {
        if (shared == null && local != null) await _disposeLocal(local);
        if (pc != null) await _ignore(pc.dispose);
        if (localVideo != null) await _ignore(localVideo.dispose);
        if (remoteVideo != null) await _ignore(remoteVideo.dispose);
      }
      throw const NativeCallException(
        'Could not use the microphone or camera. Check permissions and try again.',
      );
    }
  }

  void _reportConnection() {
    if (!_closed) _connection(_transportConnected && _hasRemoteAudio);
  }

  void _onLocalIce(RTCIceCandidate candidate) {
    if (_closed) return;
    final value = <String, dynamic>{'candidate': candidate.toMap()};
    if (!validNativeCallSignal(value)) return;
    if (_localSent) {
      _send(value);
    } else if (_localIce.length < 128) {
      _localIce.add(value);
    }
  }

  Future<void> _publish(RTCSessionDescription description) async {
    // The first trickled candidate can arrive before setLocalDescription
    // completes. Send it only after the corresponding SDP.
    _localSent = false;
    await _pc.setLocalDescription(description);
    if (_closed) return;
    final local = await _pc.getLocalDescription();
    if (_closed) return;
    final signal = <String, dynamic>{'description': local?.toMap()};
    if (!validNativeCallSignal(signal)) {
      throw const NativeCallException(
        'The device did not produce valid call media.',
      );
    }
    _send(signal);
    _localSent = true;
    for (final candidate in _localIce) {
      _send(candidate);
    }
    _localIce.clear();
  }

  @override
  Future<void> offer({bool iceRestart = false}) async {
    if (_closed ||
        await _pc.getSignalingState() !=
            RTCSignalingState.RTCSignalingStateStable)
      return;
    final description = await _pc.createOffer({'iceRestart': iceRestart});
    if (!_closed) await _publish(description);
  }

  @override
  Future<void> restartIce(
    List<CallFrame> freshServers,
    bool Function() isStillDisconnected,
  ) async {
    bool current() => !_closed && isStillDisconnected();
    if (!current() ||
        await _pc.getSignalingState() !=
            RTCSignalingState.RTCSignalingStateStable ||
        !current()) {
      return;
    }
    if (freshServers.isNotEmpty) {
      try {
        await _pc.setConfiguration({
          ..._pc.getConfiguration,
          'iceServers': freshServers,
        });
      } catch (_) {
        // Some platform implementations reject changes mid-call. A restart
        // with the original configuration is still worth trying.
      }
    }
    if (!current()) return;
    final description = await _pc.createOffer({'iceRestart': true});
    if (!current()) return;
    await _publish(description);
  }

  @override
  Future<void> receive(CallFrame signal) async {
    if (_closed || !validNativeCallSignal(signal)) return;
    if (signal['description'] case final CallFrame value) {
      final kind = value['type'] as String;
      final state = await _pc.getSignalingState();
      if (_closed) return;
      // Initial offerer is deterministic on both peers. Discard duplicate
      // answers; do not tear down a working connection on replay.
      if ((kind == 'answer' &&
              state != RTCSignalingState.RTCSignalingStateHaveLocalOffer) ||
          (kind == 'offer' &&
              state != RTCSignalingState.RTCSignalingStateStable))
        return;
      await _pc.setRemoteDescription(
        RTCSessionDescription(value['sdp'] as String, kind),
      );
      if (_closed) return;
      _hasRemoteDescription = true;
      final pending = List<RTCIceCandidate>.of(_remoteIce);
      _remoteIce.clear();
      for (final candidate in pending) {
        if (_closed) return;
        await _pc.addCandidate(candidate);
      }
      if (kind == 'offer' && !_closed) {
        final answer = await _pc.createAnswer();
        if (!_closed) await _publish(answer);
      }
    } else if (signal['candidate'] case final CallFrame value) {
      final candidate = RTCIceCandidate(
        value['candidate'] as String,
        value['sdpMid'] as String?,
        value['sdpMLineIndex'] as int?,
      );
      if (_hasRemoteDescription) {
        await _pc.addCandidate(candidate);
      } else if (_remoteIce.length < 128) {
        _remoteIce.add(candidate);
      }
    }
  }

  @override
  void setMicrophoneEnabled(bool enabled) {
    if (_closed || !_ownsLocal) return;
    for (final track in _local.getAudioTracks()) {
      track.enabled = enabled;
    }
  }

  @override
  void setCameraEnabled(bool enabled) {
    if (_closed || !_ownsLocal) return;
    for (final track in _local.getVideoTracks()) {
      track.enabled = enabled;
    }
  }

  static Future<void> _ignore(Future<void> Function() operation) async {
    try {
      await operation();
    } catch (_) {}
  }

  static Future<void> _disposeLocal(MediaStream local) async {
    // Turn off every track before awaiting asynchronous native release.
    final tracks = local.getTracks();
    for (final track in tracks) {
      track.enabled = false;
    }
    await Future.wait(tracks.map((track) => _ignore(track.stop)));
    await _ignore(local.dispose);
  }

  @override
  Future<void> close() async {
    if (_closed) return;
    _closed = true;
    _groupDisplayAudience?.remove(this);
    final stoppingShare = displayShare?.dispose() ?? Future<void>.value();
    await _displayProvider?.cancelPending();
    displayState.dispose();
    _pc.onIceCandidate = null;
    _pc.onConnectionState = null;
    _pc.onTrack = null;
    _localIce.clear();
    _remoteIce.clear();
    final stopping = _ownsLocal ? _disposeLocal(_local) : Future<void>.value();
    if (localVideo != null) localVideo!.srcObject = null;
    if (remoteVideo != null) remoteVideo!.srcObject = null;
    await Future.wait([
      stopping,
      stoppingShare,
      _ignore(_pc.close),
      if (localVideo != null) _ignore(localVideo!.dispose),
      if (remoteVideo != null) _ignore(remoteVideo!.dispose),
    ]);
    await _ignore(_pc.dispose);
  }
}
