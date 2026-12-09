import 'package:flutter/material.dart';

import 'community_rules_screen.dart';
import 'minecord_api.dart';

final class NativeRegistrationScreen extends StatefulWidget {
  const NativeRegistrationScreen({super.key, required this.api});
  final AccountOnboardingApi api;

  @override
  State<NativeRegistrationScreen> createState() => _RegistrationState();
}

bool _validName(String value) =>
    RegExp(r'^[A-Za-z0-9_]{3,24}$').hasMatch(value);

final class _RegistrationState extends State<NativeRegistrationScreen> {
  final _name = TextEditingController();
  final _password = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _register() async {
    if (_busy) return;
    final username = _name.text.trim();
    final password = _password.text;
    if (!_validName(username) || password.length < 8 || password.length > 200) {
      setState(
        () => _error =
            'Use 3–24 letters, numbers, or underscores for the username and 8–200 characters for the password.',
      );
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    _password.clear();
    try {
      final account = await widget.api.registerAccount(username, password);
      if (mounted) Navigator.of(context).pop(account);
    } on MineCordException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (_) {
      if (mounted)
        setState(
          () => _error =
              'Account creation was not confirmed. Try signing in before creating it again.',
        );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !_busy,
    child: Scaffold(
      appBar: AppBar(title: const Text('Create MineCord account')),
      body: _AccountForm(
        children: [
          TextField(
            controller: _name,
            enabled: !_busy,
            autocorrect: false,
            decoration: const InputDecoration(labelText: 'Username'),
          ),
          TextField(
            controller: _password,
            enabled: !_busy,
            obscureText: true,
            autocorrect: false,
            enableSuggestions: false,
            decoration: const InputDecoration(labelText: 'Password'),
          ),
          FilledButton(
            onPressed: _busy ? null : _register,
            child: Text(_busy ? 'Creating account…' : 'Create account'),
          ),
          if (_error case final error?) _Status(error),
        ],
      ),
    ),
  );
}

final class NativeCommunityOnboarding extends StatefulWidget {
  const NativeCommunityOnboarding({
    super.key,
    required this.api,
    required this.username,
    required this.canChooseUsername,
    required this.onComplete,
    required this.onSignOut,
  });
  final AccountOnboardingApi api;
  final String username;
  final bool canChooseUsername;
  final ValueChanged<MineCordRecord> onComplete;
  final VoidCallback onSignOut;

  @override
  State<NativeCommunityOnboarding> createState() => _CommunityState();
}

final class _CommunityState extends State<NativeCommunityOnboarding> {
  late final _name = TextEditingController(
    text: widget.canChooseUsername ? '' : widget.username,
  );
  bool _accepted = false, _busy = false;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  Future<void> _complete() async {
    if (!_accepted || _busy) return;
    final username = _name.text.trim();
    if (!_validName(username)) {
      setState(() => _error = 'Use 3–24 letters, numbers, or underscores.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final account = await widget.api.acceptCommunityGuidelines(username);
      if (mounted) widget.onComplete(account);
    } on MineCordException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (_) {
      if (mounted)
        setState(() => _error = 'MineCord could not confirm onboarding.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => _AccountForm(
    children: [
      Text(
        'Welcome to MineCord',
        style: Theme.of(context).textTheme.headlineSmall,
      ),
      const Text(
        'This is the username friends can use to add you. You don’t need to grant microphone or camera access now.',
      ),
      TextField(
        controller: _name,
        readOnly: !widget.canChooseUsername || _busy,
        autocorrect: false,
        decoration: const InputDecoration(labelText: 'Username'),
      ),
      TextButton(
        onPressed: _busy ? null : () => showCommunityRules(context),
        child: const Text('Read the community rules'),
      ),
      CheckboxListTile(
        contentPadding: EdgeInsets.zero,
        value: _accepted,
        onChanged: _busy
            ? null
            : (checked) => setState(() => _accepted = checked == true),
        title: const Text(
          'I agree to be respectful and follow the community rules.',
        ),
      ),
      FilledButton(
        onPressed: !_accepted || _busy ? null : _complete,
        child: Text(_busy ? 'Confirming…' : 'Agree and continue'),
      ),
      TextButton(
        onPressed: _busy ? null : widget.onSignOut,
        child: const Text('Sign out'),
      ),
      if (_error case final error?) _Status(error),
    ],
  );
}

final class _AccountForm extends StatelessWidget {
  const _AccountForm({required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Center(
    child: SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 480),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          spacing: 12,
          children: children,
        ),
      ),
    ),
  );
}

final class _Status extends StatelessWidget {
  const _Status(this.message);
  final String message;

  @override
  Widget build(BuildContext context) => Semantics(
    liveRegion: true,
    child: Text(
      message,
      style: TextStyle(color: Theme.of(context).colorScheme.error),
    ),
  );
}
