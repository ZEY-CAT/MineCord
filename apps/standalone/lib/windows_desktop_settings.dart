import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

/// Controls the same local Windows state as the notification-area menu.
class WindowsDesktopSettings extends StatefulWidget {
  const WindowsDesktopSettings({super.key});

  @override
  State<WindowsDesktopSettings> createState() => _WindowsDesktopSettingsState();
}

class _WindowsDesktopSettingsState extends State<WindowsDesktopSettings> {
  static const _channel = MethodChannel('net.minecord/desktop-companion');
  Map<String, bool>? _settings;
  String? _error;
  bool _busy = false;
  bool _refreshPending = false;
  late final AppLifecycleListener _lifecycle;

  @override
  void initState() {
    super.initState();
    _lifecycle = AppLifecycleListener(onResume: () => unawaited(_refresh()));
    unawaited(_refresh());
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    super.dispose();
  }

  Future<void> _refresh() async {
    if (_busy) {
      // The native tray can change while the window is hidden, including
      // during an outstanding platform call. Do not drop a resume refresh.
      _refreshPending = true;
      return;
    }
    await _request('getState');
  }

  Future<void> _request(String method, [bool? value]) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final state = await _channel.invokeMapMethod<String, bool>(method, value);
      if (!mounted) return;
      if (state == null ||
          !const [
            'closeToTray',
            'visible',
            'clickThrough',
            'animationPaused',
          ].every(state.containsKey)) {
        _error = 'Windows did not report the desktop settings.';
      } else {
        _settings = state;
      }
    } on MissingPluginException {
      _error = 'Desktop controls are unavailable in this Windows build.';
    } on PlatformException {
      _error = 'Windows could not apply the desktop setting.';
    } finally {
      if (mounted) {
        setState(() => _busy = false);
        if (_refreshPending) {
          _refreshPending = false;
          unawaited(_refresh());
        }
      }
    }
  }

  Widget _switch(
    String label,
    String description,
    String key,
    String method, {
    bool enabled = true,
  }) => SwitchListTile(
    title: Text(label),
    subtitle: Text(description),
    value: _settings?[key] ?? false,
    onChanged: _busy || _settings == null || !enabled
        ? null
        : (value) => unawaited(_request(method, value)),
  );

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('Windows desktop'),
      actions: [
        IconButton(
          tooltip: 'Refresh desktop settings',
          onPressed: _busy ? null : _refresh,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 640),
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            if (_busy) const LinearProgressIndicator(),
            if (_error case final error?)
              Padding(
                padding: const EdgeInsets.all(16),
                child: Semantics(liveRegion: true, child: Text(error)),
              ),
            if (_settings != null) ...[
              _switch(
                'Close window to tray',
                'Keep MineCord open in the background. Use Quit in the tray menu to exit.',
                'closeToTray',
                'setCloseToTray',
              ),
              _switch(
                'Show floating desktop pet',
                'Show a pet outside the app, even when the window is hidden.',
                'visible',
                'setVisible',
              ),
              _switch(
                'Click through the floating pet',
                'Send pointer clicks to the window behind the pet.',
                'clickThrough',
                'setClickThrough',
                enabled: _settings?['visible'] == true,
              ),
              _switch(
                'Pause floating pet animation',
                'Keep the pet visible without idle animation.',
                'animationPaused',
                'setAnimationPaused',
              ),
              if (_settings?.containsKey('pauseInFullScreen') == true)
                _switch(
                  'Pause floating pet in full screen',
                  'Pause idle animation in full-screen apps, then resume when you leave. Applies until MineCord quits.',
                  'pauseInFullScreen',
                  'setPauseInFullScreen',
                ),
            ],
          ],
        ),
      ),
    ),
  );
}
