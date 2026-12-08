import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/minecord_api.dart';
import 'package:minecord_standalone/notifications.dart';

MineCordRecord ready(String username, MineCordRecord unread) => {
  'type': 'ready',
  'me': {'username': username},
  'dmUnread': unread,
};

MineCordRecord direct(String to, String from, int unread) => {
  'type': 'dm',
  'unread': unread,
  'message': {
    'from': from,
    'to': to,
    'at': 1760000000000,
    'text': 'Never in Inbox',
  },
};

const _group = <String, dynamic>{
  'id': 'group_1',
  'name': 'Builders',
  'members': ['alice', 'bobby', 'carol'],
};

MineCordRecord groupMessage(String from, int unread) => {
  'type': 'group_dm_message',
  'groupId': 'group_1',
  'group': _group,
  'unread': unread,
  'message': {'from': from, 'at': 1760000000000, 'text': 'Private group text'},
};

void main() {
  test('group unread is restored, deduplicated, and cleared by the server', () {
    final inbox = NativeInboxController()..startSession('alice');
    addTearDown(inbox.dispose);
    var updates = 0;
    inbox.addListener(() => updates++);
    final snapshot = {
      ...ready('alice', {}),
      'groupDms': [
        _group,
        {
          ..._group,
          'id': 'other',
          'members': ['bobby'],
        },
      ],
      'groupUnread': {'group_1': 2, 'other': 9},
    };
    inbox.acceptFrame({
      ...snapshot,
      'me': {'username': 'carol'},
    });
    expect(inbox.unreadCount, 0);
    inbox.acceptFrame(snapshot);
    inbox.acceptFrame(snapshot);
    expect(updates, 1);
    expect(inbox.entries.single.person, 'Builders');
    expect(inbox.entries.single.kind, NativeInboxKind.groupMessage);
    inbox.acceptFrame({...groupMessage('bobby', 3), 'groupId': 'other'});
    inbox.acceptFrame(groupMessage('stranger', 20));
    inbox.acceptFrame(groupMessage('alice', 0));
    expect(inbox.unreadCount, 2);
    inbox.acceptFrame(groupMessage('bobby', 3));
    inbox.acceptFrame(groupMessage('bobby', 3));
    expect(inbox.unreadCount, 3);
    expect(updates, 2);
    inbox.dismiss(inbox.entries.single);
    expect(inbox.unreadCount, 3);
    inbox.acceptFrame({
      'type': 'group_dm_unread',
      'groupId': 'group_1',
      'count': 0,
    });
    expect(inbox.entries, isEmpty);
    inbox.acceptFrame(groupMessage('bobby', 1));
    inbox.acceptFrame({
      ...snapshot,
      'groupDms': [],
      'groupUnread': <String, dynamic>{},
    });
    expect(inbox.entries, isEmpty);
    inbox.acceptFrame(groupMessage('bobby', 1));
    inbox.startSession('danny');
    inbox.acceptFrame(groupMessage('bobby', 1));
    expect(inbox.entries, isEmpty);
  });

  testWidgets(
    'live group rename preserves unread and leaving removes the open Inbox row',
    (tester) async {
      final inbox = NativeInboxController()..startSession('alice');
      addTearDown(inbox.dispose);
      inbox.acceptFrame(groupMessage('bobby', 2));
      inbox.acceptFrame(direct('alice', 'carol', 1));
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            appBar: AppBar(
              actions: [
                NativeInboxButton(
                  controller: inbox,
                  openDirect: (_) => fail('no row selected'),
                  openGroup: (_) => fail('no row selected'),
                ),
              ],
            ),
          ),
        ),
      );
      await tester.tap(find.byTooltip('Inbox, 3 unread'));
      await tester.pumpAndSettle();
      expect(find.text('Builders'), findsOneWidget);
      final originalTime = inbox.entries
          .firstWhere((row) => row.kind == NativeInboxKind.groupMessage)
          .at;

      inbox.acceptFrame({
        'type': 'group_dm_updated',
        'group': {
          ..._group,
          'name': 'Not mine',
          'members': ['bobby', 'carol'],
        },
      });
      await tester.pump();
      expect(find.text('Not mine'), findsNothing);
      inbox.acceptFrame({
        'type': 'group_dm_updated',
        'group': {..._group, 'name': 'Redstone builders'},
      });
      await tester.pump();
      expect(find.text('Redstone builders'), findsOneWidget);
      expect(find.text('Builders'), findsNothing);
      expect(find.text('2 unread group messages'), findsOneWidget);
      expect(inbox.unreadCount, 3);
      expect(
        inbox.entries
            .firstWhere((row) => row.kind == NativeInboxKind.groupMessage)
            .at,
        originalTime,
      );

      inbox.acceptFrame({'type': 'group_dm_left', 'groupId': 'unrelated'});
      expect(inbox.unreadCount, 3);
      inbox.acceptFrame({'type': 'group_dm_left', 'groupId': 'group_1'});
      await tester.pump();
      expect(find.text('Redstone builders'), findsNothing);
      expect(find.text('@carol'), findsOneWidget);
      expect(inbox.unreadCount, 1);
      await tester.tap(find.text('Close inbox'));
      await tester.pumpAndSettle();
      expect(find.byTooltip('Inbox, 1 unread'), findsOneWidget);
    },
  );

  testWidgets(
    'group inbox selects a group without revealing message text or clearing unread',
    (tester) async {
      final inbox = NativeInboxController()..startSession('alice');
      addTearDown(inbox.dispose);
      inbox.acceptFrame(groupMessage('bobby', 2));
      String? opened;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            appBar: AppBar(
              actions: [
                NativeInboxButton(
                  controller: inbox,
                  openDirect: (_) => fail('not a DM'),
                  openGroup: (id) => opened = id,
                ),
              ],
            ),
          ),
        ),
      );
      await tester.tap(find.byTooltip('Inbox, 2 unread'));
      await tester.pumpAndSettle();
      expect(find.text('2 unread group messages'), findsOneWidget);
      expect(find.text('Private group text'), findsNothing);
      await tester.tap(find.text('Builders'));
      await tester.pumpAndSettle();
      expect(opened, 'group_1');
      expect(inbox.unreadCount, 2);
    },
  );

  test(
    'unread comes only from authenticated snapshots and absolute counts',
    () {
      final inbox = NativeInboxController();
      addTearDown(inbox.dispose);
      inbox.acceptFrame(ready('alice', {'bobby': 9}));
      expect(inbox.unreadCount, 0);
      inbox.startSession('alice');
      inbox.acceptFrame(ready('other', {'bobby': 9}));
      expect(inbox.unreadCount, 0);
      inbox.acceptFrame(
        ready('alice', {'bobby': 3, 'carol': 2, 'bad name': 5, 'danny': -1}),
      );
      expect(inbox.unreadCount, 5);
      inbox.acceptFrame(direct('differentAccount', 'bobby', 20));
      inbox.acceptFrame(direct('bobby', 'alice', 20));
      inbox.acceptFrame(direct('alice', 'bobby', 4));
      inbox.acceptFrame(direct('alice', 'bobby', 4));
      expect(inbox.unreadFor('BOBBY'), 4);
      expect(inbox.unreadCount, 6);
      inbox.dismiss(inbox.entries.first);
      expect(
        inbox.unreadCount,
        6,
        reason: 'Inbox dismissal cannot mark a DM read',
      );
      inbox.acceptFrame({'type': 'dm_unread', 'username': 'bobby', 'count': 0});
      expect(inbox.unreadFor('bobby'), 0);
      expect(inbox.unreadCount, 2);
      inbox.acceptFrame(ready('alice', {}));
      expect(inbox.entries, isEmpty);
    },
  );

  test(
    'profile pings are distinct, bounded, and not replayed on dismissal',
    () {
      var now = DateTime(2026, 12, 5);
      final inbox = NativeInboxController(clock: () => now);
      addTearDown(inbox.dispose);
      inbox.startSession('alice');
      final ping = {'type': 'profile_ping', 'from': 'bobby'};
      inbox.acceptFrame(ping);
      inbox.acceptFrame(ping);
      expect(inbox.unreadCount, 1);
      expect(inbox.entries.single.kind, NativeInboxKind.profilePing);
      inbox.dismiss(inbox.entries.single);
      inbox.acceptFrame(ping);
      expect(inbox.unreadCount, 0);
      now = now.add(const Duration(seconds: 30));
      inbox.acceptFrame(ping);
      expect(inbox.unreadCount, 1);
      inbox.startSession(null);
      expect(inbox.unreadCount, 0);
    },
  );

  test(
    'stale missed calls cannot cross sessions and duplicate call IDs are ignored',
    () async {
      var result = Completer<List<MineCordRecord>>();
      final inbox = NativeInboxController(loadMissedCalls: () => result.future);
      addTearDown(inbox.dispose);
      inbox.startSession('alice');
      final delayed = inbox.refreshMissedCalls();
      inbox.startSession('carol');
      final call = {'callId': 'call_1', 'from': 'bobby', 'at': 1760000000000};
      result.complete([call]);
      await delayed;
      expect(inbox.entries, isEmpty);
      result = Completer<List<MineCordRecord>>();
      final current = inbox.refreshMissedCalls();
      result.complete([call, call]);
      await current;
      expect(inbox.entries.single.kind, NativeInboxKind.missedCall);
      inbox.dismiss(inbox.entries.single);
      await inbox.refreshMissedCalls();
      expect(inbox.entries, isEmpty);
    },
  );

  testWidgets(
    'compact Inbox badge opens a DM without exposing text or locally clearing it',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(390, 844));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final inbox = NativeInboxController()..startSession('alice');
      addTearDown(inbox.dispose);
      inbox.acceptFrame(direct('alice', 'bobby', 2));
      String? open;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            appBar: AppBar(
              actions: [
                NativeInboxButton(
                  controller: inbox,
                  openDirect: (peer) => open = peer,
                ),
              ],
            ),
          ),
        ),
      );
      await tester.tap(find.byTooltip('Inbox, 2 unread'));
      await tester.pumpAndSettle();
      expect(find.text('2 unread direct messages'), findsOneWidget);
      expect(find.text('Never in Inbox'), findsNothing);
      await tester.tap(find.text('@bobby'));
      await tester.pumpAndSettle();
      expect(open, 'bobby');
      expect(inbox.unreadFor('bobby'), 2);
    },
  );
}
