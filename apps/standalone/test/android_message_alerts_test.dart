import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/android_message_alerts.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('net.minecord/alerts');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  late AndroidMessageAlerts alerts;
  late List<MethodCall> calls;
  Completer<bool>? permission;

  setUp(() {
    calls = [];
    permission = null;
    alerts = AndroidMessageAlerts(channel: channel);
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return call.method == 'enable' ? permission?.future ?? true : true;
    });
    alerts.startSession('MineCordFan');
  });

  tearDown(() => messenger.setMockMethodCallHandler(channel, null));

  Map<String, dynamic> dm(
    String id, {
    String from = 'Friend',
    String to = 'minecordfan',
    int unread = 1,
  }) => {
    'type': 'dm',
    'unread': unread,
    'message': {'id': id, 'from': from, 'to': to, 'text': 'private message'},
  };

  test('alerts only on new unread DMs to this account in background', () async {
    alerts.setBackground(true);
    alerts.acceptFrame(dm('disabled'));
    expect(await alerts.enable(), true);
    alerts.acceptFrame(dm('disabled'));
    alerts.acceptFrame(dm('someone-else', to: 'other'));
    alerts.acceptFrame(dm('outgoing', from: 'MineCordFan'));
    alerts.acceptFrame(dm('read', unread: 0));
    alerts.acceptFrame({
      'type': 'ready',
      'dmUnread': {'Friend': 12},
    });
    alerts.acceptFrame(dm('first'));
    alerts.acceptFrame(dm('first'));
    alerts.setBackground(false);
    alerts.acceptFrame(dm('foreground'));
    alerts.setBackground(true);
    alerts.acceptFrame(dm('foreground'));
    alerts.disable();
    alerts.acceptFrame(dm('switched-off'));
    final posted = calls.where((call) => call.method == 'show').toList();
    expect(posted, hasLength(1));
    expect(posted.single.arguments, isNull);
    expect(calls.last.method, 'clear');
  });

  test(
    'OS denial and sign-out during permission request never opt in',
    () async {
      permission = Completer<bool>()..complete(false);
      expect(await alerts.enable(), false);
      expect(alerts.enabled, false);
      permission = Completer<bool>();
      final pending = alerts.enable();
      alerts.startSession('OtherAccount');
      permission!.complete(true);
      expect(await pending, false);
      expect(alerts.enabled, false);
      alerts.startSession(null);
      expect(await alerts.enable(), false);
    },
  );
}
