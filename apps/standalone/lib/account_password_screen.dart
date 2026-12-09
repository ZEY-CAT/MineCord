import 'package:flutter/material.dart';

import 'minecord_api.dart';

class AccountPasswordScreen extends StatefulWidget {
  const AccountPasswordScreen({super.key, required this.api});

  final AccountPasswordApi api;

  @override
  State<AccountPasswordScreen> createState() => _AccountPasswordScreenState();
}

class _AccountPasswordScreenState extends State<AccountPasswordScreen> {
  final _current = TextEditingController();
  final _replacement = TextEditingController();
  final _confirmation = TextEditingController();
  var _busy = false;
  String? _notice;
  var _success = false;

  @override
  void dispose() {
    _current.dispose();
    _replacement.dispose();
    _confirmation.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy) return;
    final current = _current.text, replacement = _replacement.text;
    setState(() {
      _success = false;
      _notice = current.isEmpty
          ? 'Enter your current password.'
          : replacement.length < 8 || replacement.length > 200
          ? 'Use 8–200 characters for the new password.'
          : current == replacement
          ? 'Choose a different password.'
          : replacement != _confirmation.text
          ? 'The new passwords don’t match.'
          : null;
    });
    if (_notice != null) return;
    setState(() => _busy = true);
    _current.clear();
    try {
      await widget.api.changePassword(current, replacement);
      if (!mounted) return;
      _replacement.clear();
      _confirmation.clear();
      setState(() {
        _success = true;
        _notice = 'Password changed. Other signed-in sessions were signed out.';
      });
    } on MineCordException catch (error) {
      if (mounted) setState(() => _notice = error.message);
    } catch (_) {
      if (mounted) {
        setState(
          () => _notice =
              'Could not confirm the password change. Check your connection before retrying.',
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _field(TextEditingController controller, String label) => TextField(
    controller: controller,
    enabled: !_busy,
    obscureText: true,
    autocorrect: false,
    enableSuggestions: false,
    decoration: InputDecoration(
      labelText: label,
      border: const OutlineInputBorder(),
    ),
  );

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Change password')),
    body: Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 480),
        child: ListView(
          shrinkWrap: true,
          padding: const EdgeInsets.all(24),
          children: [
            const Text(
              'Use this if your MineCord account has a password. If you only sign in with a connected provider, manage the password with that provider.',
            ),
            const SizedBox(height: 16),
            _field(_current, 'Current password'),
            const SizedBox(height: 12),
            _field(_replacement, 'New password'),
            const SizedBox(height: 12),
            _field(_confirmation, 'Confirm new password'),
            const SizedBox(height: 16),
            FilledButton(
              onPressed: _busy ? null : _submit,
              child: Text(_busy ? 'Changing password…' : 'Change password'),
            ),
            if (_notice case final message?)
              Padding(
                padding: const EdgeInsets.only(top: 12),
                child: Semantics(
                  liveRegion: true,
                  child: Text(
                    message,
                    style: _success
                        ? null
                        : TextStyle(color: Theme.of(context).colorScheme.error),
                  ),
                ),
              ),
          ],
        ),
      ),
    ),
  );
}
