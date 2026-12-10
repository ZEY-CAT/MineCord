import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/native_message_alerts.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('net.minecord/alerts');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  late NativeMessageAlerts alerts;
  late List<MethodCall> calls;
  Completer<bool>? permission;

  setUp(() {
    calls = [];
    permission = null;
    alerts = NativeMessageAlerts(channel: channel);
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

  test(
    'Windows delegates visibility to the tray without sending chat data',
    () async {
      alerts = NativeMessageAlerts(
        channel: channel,
        platformChecksMinimized: true,
      );
      alerts.startSession('MineCordFan');
      // Win32 makes the final decision because hiding the shell window can leave
      // the Flutter lifecycle unchanged.
      alerts.acceptFrame(dm('before-opt-in'));
      expect(await alerts.enable(), isTrue);
      alerts.acceptFrame(dm('before-opt-in'));
      alerts.acceptFrame(dm('wrong-owner', to: 'someone-else'));
      alerts.acceptFrame(dm('new'));
      alerts.acceptFrame(dm('new'));
      var posted = calls.where((call) => call.method == 'show').toList();
      expect(posted, hasLength(1));
      expect(posted.single.arguments, isNull);
      alerts.startSession('NewOwner');
      alerts.acceptFrame(dm('old-window', to: 'NewOwner'));
      posted = calls.where((call) => call.method == 'show').toList();
      expect(posted, hasLength(1));
      expect(calls.last.method, 'clear');
    },
  );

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
    alerts.acceptFrame({...dm('muted'), 'suppressNotification': true});
    alerts.acceptFrame(
      dm('muted'),
    ); // Must not alert if the same delivery is replayed.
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

  test(
    'alerts on new unread group messages only for the current member',
    () async {
      Map<String, dynamic> group({
        String id = 'msg-1',
        String from = 'Friend',
        List<String> members = const ['MineCordFan', 'Friend'],
        int unread = 1,
      }) => {
        'type': 'group_dm_message',
        'groupId': 'group-1',
        'group': {'id': 'group-1', 'members': members, 'name': 'private group'},
        'unread': unread,
        'message': {'id': id, 'from': from, 'text': 'private group message'},
      };

      alerts.setBackground(true);
      expect(await alerts.enable(), isTrue);
      alerts.acceptFrame(group(unread: 0));
      alerts.acceptFrame(group(members: ['Other', 'Friend']));
      alerts.acceptFrame(group(members: ['MineCordFan', 'Other']));
      alerts.acceptFrame(group(from: 'MineCordFan'));
      alerts.acceptFrame({...group(), 'groupId': 'wrong'});
      alerts.acceptFrame(group());
      alerts.acceptFrame(group());
      final posted = calls.where((call) => call.method == 'show').toList();
      expect(posted, hasLength(1));
      expect(posted.single.arguments, isNull);
      alerts.startSession('Other');
      alerts.acceptFrame(group(id: 'msg-2'));
      expect(calls.where((call) => call.method == 'show'), hasLength(1));
    },
  );
}
