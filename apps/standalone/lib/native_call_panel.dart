import 'package:flutter/material.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

import 'native_call_webrtc.dart';
import 'native_calls.dart';

class NativeCallPanel extends StatelessWidget {
  const NativeCallPanel({super.key, required this.calls});

  final NativeCallController calls;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: calls,
    builder: (context, _) {
      final active = calls.session;
      if (active == null) {
        final notice = calls.notice;
        if (notice == null) return const SizedBox.shrink();
        return Material(
          child: ListTile(
            leading: const Icon(Icons.phone_disabled),
            title: Text(notice),
            trailing: IconButton(
              tooltip: 'Dismiss call notice',
              onPressed: calls.dismissNotice,
              icon: const Icon(Icons.close),
            ),
          ),
        );
      }
      final kind = active.kind == NativeCallMedia.video
          ? 'Video call'
          : 'Voice call';
      final phase = switch (active.phase) {
        NativeCallPhase.incoming => 'Incoming',
        NativeCallPhase.preparing => 'Getting media ready',
        NativeCallPhase.ringing => 'Ringing',
        NativeCallPhase.connecting => 'Connecting media',
        NativeCallPhase.connected => 'Connected',
      };
      final peer = active.device;
      final capture = active.groupCapture;
      final incoming = active.phase == NativeCallPhase.incoming;
      return Material(
        color: Theme.of(context).colorScheme.surfaceContainerHighest,
        child: SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  active.group && !incoming
                      ? 'Group ${kind.toLowerCase()} · $phase · ${active.groupConnectedCount} connected'
                      : '${active.group ? 'Group ${kind.toLowerCase()}' : kind} with ${active.peer} · $phase',
                  textAlign: TextAlign.center,
                ),
                if (peer is WebRtcCallPeer && peer.remoteVideo != null)
                  SizedBox(
                    height: 96,
                    child: Row(
                      children: [
                        Expanded(child: RTCVideoView(peer.remoteVideo!)),
                        if (active.camera && peer.localVideo != null)
                          Expanded(
                            child: RTCVideoView(peer.localVideo!, mirror: true),
                          ),
                      ],
                    ),
                  ),
                if (active.group && active.kind == NativeCallMedia.video)
                  SizedBox(
                    height: 96,
                    child: ListView(
                      scrollDirection: Axis.horizontal,
                      children: [
                        for (final entry in active.groupPeers.entries)
                          if (entry.value case WebRtcCallPeer(
                            :final remoteVideo?,
                          ))
                            SizedBox(
                              width: 144,
                              child: Column(
                                children: [
                                  Expanded(child: RTCVideoView(remoteVideo)),
                                  Text(
                                    entry.key,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ],
                              ),
                            ),
                        if (active.camera &&
                            capture is WebRtcGroupCapture &&
                            capture.localVideo != null)
                          SizedBox(
                            width: 144,
                            child: RTCVideoView(
                              capture.localVideo!,
                              mirror: true,
                            ),
                          ),
                      ],
                    ),
                  ),
                Wrap(
                  alignment: WrapAlignment.center,
                  spacing: 4,
                  children: [
                    if (incoming)
                      TextButton(
                        onPressed: calls.accept,
                        child: const Text('Accept'),
                      ),
                    if (!incoming && active.admitted)
                      IconButton(
                        onPressed: calls.toggleMicrophone,
                        tooltip: active.microphone
                            ? 'Mute microphone'
                            : 'Unmute microphone',
                        icon: Icon(
                          active.microphone ? Icons.mic : Icons.mic_off,
                        ),
                      ),
                    if (!incoming &&
                        active.admitted &&
                        active.kind == NativeCallMedia.video)
                      IconButton(
                        onPressed: calls.toggleCamera,
                        tooltip: active.camera
                            ? 'Turn off camera'
                            : 'Turn on camera',
                        icon: Icon(
                          active.camera ? Icons.videocam : Icons.videocam_off,
                        ),
                      ),
                    TextButton(
                      onPressed: calls.end,
                      child: Text(
                        incoming
                            ? 'Decline'
                            : active.group
                            ? 'Leave call'
                            : 'End call',
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      );
    },
  );
}
