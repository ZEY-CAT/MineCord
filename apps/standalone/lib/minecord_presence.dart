import 'package:flutter/material.dart';

enum MineCordManualPlatform {
  switchConsole('switch', 'Nintendo Switch'),
  switch2('switch2', 'Nintendo Switch 2'),
  iphone('iphone', 'iPhone'),
  ipad('ipad', 'iPad');

  const MineCordManualPlatform(this.wireValue, this.label);
  final String wireValue;
  final String label;

  static MineCordManualPlatform? fromWire(Object? wireValue) {
    for (final value in values) {
      if (value.wireValue == wireValue) return value;
    }
    return null;
  }
}

typedef MineCordPresenceRequest =
    Future<(int, Map<String, dynamic>)> Function(
      String method,
      String path, {
      Map<String, dynamic>? body,
    });

/// The caller supplies its authenticated, same-origin transport. The presence
/// UI never holds a cookie, chooses a host, or reads process or game data.
final class MineCordPresenceApi {
  const MineCordPresenceApi(this._request);
  final MineCordPresenceRequest _request;

  Future<MineCordPresenceState> load() async {
    final (status, response) = await _request('GET', '/api/auth/me');
    final user = response['user'];
    if (status != 200 ||
        user is! Map<String, dynamic> ||
        user['showGameActivity'] is! bool) {
      throw StateError('Could not load activity sharing.');
    }
    return MineCordPresenceState(
      enabled: user['showGameActivity'] == true,
      offline: user['manualPresence'] == 'offline',
      manual: MineCordPresenceState.manualFromActivity(user['activity']),
    );
  }

  Future<bool> supportsWindowsMinecraft() async {
    final (status, response) = await _request(
      'GET',
      '/api/auth/native/capabilities',
    );
    return status == 200 && response['standaloneMinecraftPresence'] == true;
  }

  Future<bool> publishWindowsMinecraft(String? game) async {
    if (game != null && game != 'java' && game != 'bedrock') {
      throw ArgumentError('Unsupported Minecraft edition.');
    }
    final (status, response) = await _request(
      'POST',
      '/api/activity/registered',
      body: {'game': game},
    );
    if (status == 401 || status == 403) return false;
    if (status != 200 || response['ok'] != true) {
      throw StateError('Could not publish activity.');
    }
    return response['disabled'] != true;
  }

  Future<void> setEnabled(bool enabled) async {
    final (status, response) = await _request(
      'POST',
      '/api/activity/settings',
      body: {'enabled': enabled},
    );
    if (status != 200 || response['enabled'] != enabled) {
      throw StateError('Could not change activity sharing.');
    }
  }

  Future<MineCordManualPlatform?> setManual(
    MineCordManualPlatform? platform,
  ) async {
    final (status, response) = await _request(
      'POST',
      '/api/activity/manual',
      body: {'platform': platform?.wireValue},
    );
    if (status != 200 || !response.containsKey('activity')) {
      throw StateError('Could not change manual activity.');
    }
    final manual = MineCordPresenceState.manualFromActivity(
      response['activity'],
    );
    if (manual != platform) {
      throw StateError('Could not confirm this manual activity.');
    }
    return manual;
  }
}

@immutable
final class MineCordPresenceState {
  const MineCordPresenceState({
    required this.enabled,
    required this.offline,
    this.manual,
  });
  final bool enabled;
  final bool offline;
  final MineCordManualPlatform? manual;

  static MineCordManualPlatform? manualFromActivity(Object? activity) =>
      activity is Map<String, dynamic> &&
          activity['manual'] == true &&
          activity['active'] == true
      ? MineCordManualPlatform.fromWire(activity['game'])
      : null;
}

class MineCordPresencePanel extends StatefulWidget {
  const MineCordPresencePanel({
    super.key,
    required this.api,
    this.onSharingDisabled,
  });
  final MineCordPresenceApi api;
  final VoidCallback? onSharingDisabled;

  @override
  State<MineCordPresencePanel> createState() => _MineCordPresencePanelState();
}

class _MineCordPresencePanelState extends State<MineCordPresencePanel> {
  MineCordPresenceState? current;
  MineCordManualPlatform? selected;
  bool busy = true;
  String? error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final value = await widget.api.load();
      if (!mounted) return;
      setState(() {
        current = value;
        selected = value.enabled ? value.manual : null;
        busy = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        current = null;
        error = 'Could not check activity sharing. Try again.';
        busy = false;
      });
    }
  }

  void _refresh() {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    _load();
  }

  Future<void> _changeEnabled(bool enabled) async {
    if (busy || current == null) return;
    if (!enabled) {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Turn off activity sharing?'),
          content: const Text(
            'This clears shared activity on all MineCord devices and disconnects '
            'your Eaglercraft pairing, if you have one.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Turn off'),
            ),
          ],
        ),
      );
      if (!mounted || confirmed != true || busy) return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await widget.api.setEnabled(enabled);
      if (!enabled && mounted) widget.onSharingDisabled?.call();
      if (mounted) await _load();
    } catch (_) {
      if (!mounted) return;
      setState(() {
        busy = false;
        current = null;
        error = 'Could not confirm the setting. Refresh before sharing again.';
      });
    }
  }

  Future<void> _changeManual(MineCordManualPlatform? value) async {
    final before = current;
    if (busy || before == null || !before.enabled) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final confirmed = await widget.api.setManual(value);
      if (!mounted) return;
      setState(() {
        current = MineCordPresenceState(
          enabled: before.enabled,
          offline: before.offline,
          manual: confirmed,
        );
        busy = false;
        selected = confirmed;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        busy = false;
        current = null;
        error = 'Could not confirm the change. Refresh to check your activity.';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = current;
    final sharing = !busy && state?.enabled == true;
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text('Rich Presence', style: Theme.of(context).textTheme.titleLarge),
        const Text(
          'Optional. Only accepted friends can see activity. Your Offline '
          'status hides it from friends.',
        ),
        const SizedBox(height: 12),
        if (busy) const LinearProgressIndicator(),
        if (error != null) Semantics(liveRegion: true, child: Text(error!)),
        if (state == null && !busy)
          OutlinedButton(onPressed: _refresh, child: const Text('Refresh')),
        if (state != null) ...[
          SwitchListTile(
            title: const Text('Share game activity'),
            subtitle: const Text(
              'Applies to your MineCord account on all devices',
            ),
            value: state.enabled,
            onChanged: busy ? null : _changeEnabled,
          ),
          if (state.enabled) ...[
            if (state.offline)
              const Text('Your activity is hidden from friends while Offline.'),
            Text(
              state.manual == null
                  ? 'No manual activity is set.'
                  : 'Manual activity: ${state.manual!.label}',
            ),
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 8),
              child: Text(
                'A manual platform status expires after one hour. '
                'On Windows, use the separate detector option in Account settings.',
              ),
            ),
            DropdownButton<MineCordManualPlatform>(
              isExpanded: true,
              value: selected,
              hint: const Text('Choose a platform'),
              items: [
                for (final platform in MineCordManualPlatform.values)
                  DropdownMenuItem(
                    value: platform,
                    child: Text(platform.label),
                  ),
              ],
              onChanged: sharing
                  ? (platform) => setState(() => selected = platform)
                  : null,
            ),
            Wrap(
              spacing: 8,
              children: [
                FilledButton(
                  onPressed: sharing && selected != null
                      ? () => _changeManual(selected)
                      : null,
                  child: const Text('Share for one hour'),
                ),
                OutlinedButton(
                  onPressed: sharing && state.manual != null
                      ? () => _changeManual(null)
                      : null,
                  child: const Text('Clear manual activity'),
                ),
              ],
            ),
          ],
          TextButton(
            onPressed: busy ? null : _refresh,
            child: const Text('Refresh activity'),
          ),
        ],
      ],
    );
  }
}
