import 'package:flutter/material.dart';

import 'messaging_privacy.dart';

/// Native Settings screen. The signed-in app provides its existing session API.
class MessagingPrivacyScreen extends StatefulWidget {
  const MessagingPrivacyScreen({super.key, required this.api});

  final MessagingPrivacyApi api;

  @override
  State<MessagingPrivacyScreen> createState() => _MessagingPrivacyScreenState();
}

class _MessagingPrivacyScreenState extends State<MessagingPrivacyScreen> {
  MessagingPrivacy? _settings;
  bool _busy = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final settings = await widget.api.fetchMessagingPrivacy();
      if (!mounted) return;
      setState(() => _settings = settings);
    } catch (_) {
      if (!mounted) return;
      setState(() => _error = 'Could not load messaging privacy. Try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _save(MessagingPrivacyPatch patch) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final confirmed = await widget.api.updateMessagingPrivacy(patch);
      if (!mounted) return;
      setState(() => _settings = confirmed);
    } catch (_) {
      if (!mounted) return;
      setState(
        () => _error = 'Could not confirm this change. Refresh to check.',
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final settings = _settings;
    final error = _error;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Settings'),
        actions: [
          IconButton(
            tooltip: 'Refresh privacy settings',
            icon: const Icon(Icons.refresh),
            onPressed: _busy ? null : _load,
          ),
        ],
      ),
      body: SafeArea(
        top: false,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 680),
            child: ListView(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
              children: [
                Text(
                  'Messaging privacy',
                  style: Theme.of(context).textTheme.headlineSmall,
                ),
                const SizedBox(height: 8),
                const Text('These settings apply to your MineCord account.'),
                const SizedBox(height: 16),
                if (_busy)
                  const LinearProgressIndicator(
                    semanticsLabel: 'Updating messaging privacy',
                  ),
                if (error != null)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    child: Semantics(
                      liveRegion: true,
                      child: Text(
                        error,
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.error,
                        ),
                      ),
                    ),
                  ),
                if (settings == null && !_busy)
                  Align(
                    alignment: Alignment.centerLeft,
                    child: OutlinedButton(
                      onPressed: _load,
                      child: const Text('Try again'),
                    ),
                  ),
                if (settings != null) ...[
                  SwitchListTile(
                    title: const Text('Disable DMs from non-friends'),
                    subtitle: const Text(
                      'Off by default. Anyone who knows your exact MineCord '
                      'username can start a DM. Turn this on to receive DMs '
                      'only from accepted friends. Existing blocks still apply.',
                    ),
                    value: settings.disableNonFriendDMs,
                    onChanged: _busy
                        ? null
                        : (value) => _save(
                            MessagingPrivacyPatch.disableNonFriendDMs(value),
                          ),
                  ),
                  const Divider(),
                  SwitchListTile(
                    title: const Text('Disable incoming friend requests'),
                    subtitle: const Text(
                      'Stops new incoming requests. Existing friends and '
                      'pending requests stay, and you can still send requests.',
                    ),
                    value: settings.disableIncomingFriendRequests,
                    onChanged: _busy
                        ? null
                        : (value) => _save(
                            MessagingPrivacyPatch.disableIncomingFriendRequests(
                              value,
                            ),
                          ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
