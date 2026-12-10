import 'package:flutter/services.dart';

import 'minecord_api.dart';

/// Session-only alerts from the existing authenticated connection, not push.
class NativeMessageAlerts {
  NativeMessageAlerts({
    MethodChannel channel = const MethodChannel('net.minecord/alerts'),
    bool platformChecksMinimized = false,
  }) : _channel = channel,
       _platformChecksMinimized = platformChecksMinimized;

  final MethodChannel _channel;
  final bool _platformChecksMinimized;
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
    final account = _account;
    final type = frame['type'];
    if (account == null || (type != 'dm' && type != 'group_dm_message')) {
      return;
    }
    final dm = frame['message'];
    final unread = frame['unread'];
    if (dm is! MineCordRecord || unread is! int || unread <= 0) return;
    final sender = dm['from'];
    final id = dm['id'];
    if (sender is! String ||
        sender.isEmpty ||
        sender.toLowerCase() == account ||
        id is! String ||
        id.isEmpty ||
        id.length > 128) {
      return;
    }
    if (type == 'dm') {
      final recipient = dm['to'];
      if (recipient is! String || recipient.toLowerCase() != account) return;
    } else {
      final group = frame['group'];
      final groupId = frame['groupId'];
      if (groupId is! String ||
          groupId.isEmpty ||
          groupId.length > 128 ||
          group is! MineCordRecord ||
          group['id'] != groupId) {
        return;
      }
      final members = group['members'];
      if (members is! List || members.length > 10) return;
      final names = members.whereType<String>().map((n) => n.toLowerCase());
      if (!names.contains(account) || !names.contains(sender.toLowerCase())) {
        return;
      }
    }
    if (!_seen.add('$type:$id')) return;
    if (_seen.length > 256) _seen.remove(_seen.first);
    if (frame['suppressNotification'] == true) return;
    // Never send a username, message body, or other account data to the OS.
    if (enabled && (_background || _platformChecksMinimized)) _invoke('show');
  }
}
