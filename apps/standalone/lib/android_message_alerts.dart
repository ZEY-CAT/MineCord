import 'package:flutter/services.dart';

import 'minecord_api.dart';

/// Session-only alerts from the existing authenticated connection, not push.
class AndroidMessageAlerts {
  AndroidMessageAlerts({
    MethodChannel channel = const MethodChannel('net.minecord/alerts'),
  }) : _channel = channel;

  final MethodChannel _channel;
  final _seen = <String>{};
  String? _account;
  int _session = 0;
  bool enabled = false;
  bool _background = false;

  void startSession(String? username) {
    _session++;
    _account = username?.toLowerCase();
    enabled = false;
    _seen.clear();
    clear();
  }

  Future<bool> enable() async {
    final session = _session;
    if (_account == null) return false;
    final granted = await _invoke('enable');
    if (session != _session) return false;
    return enabled = granted;
  }

  void disable() {
    _session++;
    enabled = false;
    clear();
  }

  void setBackground(bool value) {
    _background = value;
    if (!value) clear();
  }

  void clear() {
    _invoke('clear');
  }

  Future<bool> _invoke(String method) async {
    try {
      return await _channel.invokeMethod<bool>(method) ?? false;
    } on PlatformException {
      return false;
    } on MissingPluginException {
      return false;
    }
  }

  void acceptFrame(MineCordRecord frame) {
    if (_account == null || frame['type'] != 'dm') return;
    final dm = frame['message'];
    final unread = frame['unread'];
    if (dm is! MineCordRecord || unread is! int || unread <= 0) return;
    final recipient = dm['to'];
    final sender = dm['from'];
    final id = dm['id'];
    if (recipient is! String ||
        recipient.toLowerCase() != _account ||
        sender is! String ||
        sender.isEmpty ||
        sender.toLowerCase() == _account ||
        id is! String ||
        id.isEmpty ||
        id.length > 128 ||
        !_seen.add(id)) {
      return;
    }
    if (_seen.length > 256) _seen.remove(_seen.first);
    // Never send a username, message body, or other account data to the OS.
    if (enabled && _background) _invoke('show');
  }
}
