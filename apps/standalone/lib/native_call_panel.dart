import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

import 'native_call_webrtc.dart';
import 'native_calls.dart';

const _webAppUrl = 'https://minecord-8vg2.onrender.com/app';
const _browserBridge = MethodChannel('net.minecord/browser-auth');

bool get _desktop =>
    !kIsWeb &&
    const {
      TargetPlatform.windows,
      TargetPlatform.macOS,
      TargetPlatform.linux,
    }.contains(defaultTargetPlatform);

bool get _desktopBrowserOpener => const {
  TargetPlatform.windows,
  TargetPlatform.macOS,
}.contains(defaultTargetPlatform);

class _ScreenShareHelp extends StatefulWidget {
  const _ScreenShareHelp();

  @override
  State<_ScreenShareHelp> createState() => _ScreenShareHelpState();
}

class _ScreenShareHelpState extends State<_ScreenShareHelp> {
  bool busy = false;
  String? status;

  Future<void> _act({required bool open}) async {
    if (busy) return;
    setState(() {
      busy = true;
      status = null;
    });
    String message;
    try {
      if (open) {
        final opened = await _browserBridge.invokeMethod<bool>('openWebApp');
        message = opened == true
            ? 'MineCord opened in your browser.'
            : 'Could not open a browser. Copy the link instead.';
      } else {
        await Clipboard.setData(const ClipboardData(text: _webAppUrl));
        message = 'Link copied.';
      }
    } on PlatformException {
      message = open
          ? 'Could not open a browser. Copy the link instead.'
          : 'Could not copy the link. You can select it above.';
    } on MissingPluginException {
      message = open
          ? 'Could not open a browser. Copy the link instead.'
          : 'Could not copy the link. You can select it above.';
    }
    if (!mounted) return;
    setState(() {
      busy = false;
      status = message;
    });
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: const Text('Share your screen in a browser'),
    scrollable: true,
    content: Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          'The installed app cannot share your screen. To move this call, '
          'ask everyone to switch, leave the installed call, then sign in '
          'and start a new video call at MineCord in a desktop browser. '
          'Choose Share screen there and pick what to share.',
        ),
        const SizedBox(height: 12),
        const SelectableText(_webAppUrl),
        if (status case final message?) ...[
          const SizedBox(height: 12),
          Semantics(liveRegion: true, child: Text(message)),
        ],
      ],
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.of(context).pop(),
        child: const Text('Close'),
      ),
      TextButton(
        onPressed: busy ? null : () => _act(open: false),
        child: const Text('Copy link'),
      ),
      if (_desktopBrowserOpener)
        TextButton(
          onPressed: busy ? null : () => _act(open: true),
          child: const Text('Open web app'),
        ),
    ],
  );
}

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
                if (active.group &&
                    active.kind == NativeCallMedia.video &&
                    (active.groupPeers.isNotEmpty ||
                        (active.camera &&
                            capture is WebRtcGroupCapture &&
                            capture.localVideo != null)))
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
                    if (_desktop &&
                        !incoming &&
                        active.admitted &&
                        active.kind == NativeCallMedia.video)
                      IconButton(
                        onPressed: () => showDialog<void>(
                          context: context,
                          builder: (_) => const _ScreenShareHelp(),
                        ),
                        tooltip: 'Screen sharing options',
                        icon: const Icon(Icons.screen_share_outlined),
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
