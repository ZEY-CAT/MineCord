import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/group_chat.dart';
import 'package:minecord_standalone/group_chat_screen.dart';
import 'package:minecord_standalone/minecord_api.dart';

const _group = {
  'id': 'group_1',
  'name': 'Builders',
  'owner': 'keeper',
  'members': ['keeper', 'friend1', 'friend2'],
};
const _ready = {
  'type': 'ready',
  'me': {'username': 'keeper'},
  'friends': ['friend1', 'friend2'],
  'dmPeers': ['stranger'],
  'members': {
    'friend1': {'displayName': 'First Friend'},
    'stranger': {'displayName': 'Stranger'},
  },
  'groupDms': [_group],
  'groupUnread': {'group_1': 1},
};

class _Fixture {
  final commands = <MineCordRecord>[];
  final messages = <MineCordRecord>[
    {'id': '1', 'from': 'friend1', 'text': 'hello'},
  ];
  int _id = 0;
  bool reject = false;
  Completer<void>? acknowledgement;

  GroupChat get chat =>
      GroupChat(exchange: exchange, nextMessageId: () => '${++_id}');

  Future<MineCordRecord> exchange(
    MineCordRecord command,
    bool Function(MineCordRecord) matches, {
    required String timeoutMessage,
    required bool acceptUntaggedErrors,
  }) async {
    commands.add(command);
    MineCordRecord result;
    switch (command['type']) {
      case 'hello':
        result = _ready;
      case 'group_dm_create':
        expect(command['members'], ['friend1', 'friend2']);
        expect(matches({'type': 'group_dm_created', 'group': _group}), isFalse);
        expect(
          matches({
            'type': 'group_dm_created',
            'group': {..._group, 'id': 'other', 'owner': 'friend1'},
          }),
          isFalse,
        );
        result = {
          'type': 'group_dm_created',
          'group': {..._group, 'id': 'created', 'name': command['name']},
        };
      case 'group_dm_history':
        expect(
          matches({
            'type': 'group_dm_history',
            'group': {..._group, 'id': 'wrong'},
          }),
          isFalse,
        );
        result = {
          'type': 'group_dm_history',
          'group': {..._group, 'id': command['groupId']},
          'messages': [...messages],
        };
      case 'group_dm_read':
        result = {
          'type': 'group_dm_unread',
          'groupId': command['groupId'],
          'count': 0,
        };
      case 'group_dm_message':
        expect(acceptUntaggedErrors, isFalse);
        expect(
          matches({'type': 'group_dm_message', 'groupId': 'group_1'}),
          isFalse,
        );
        expect(
          matches({
            'type': 'message_send_result',
            'clientMessageId': '999',
            'ok': true,
          }),
          isFalse,
        );
        await acknowledgement?.future;
        if (!reject) {
          messages.add({'from': 'keeper', 'text': command['text']});
        }
        result = {
          'type': 'message_send_result',
          'clientMessageId': command['clientMessageId'],
          'ok': !reject,
          if (reject) 'error': 'Could not confirm this message was saved.',
        };
      default:
        throw StateError('Unexpected local fixture command');
    }
    expect(matches(result), isTrue);
    return result;
  }
}

class _Reporting implements ExtendedReportingApi {
  final reports = <(String, String, String, String)>[];
  @override
  final canReportGroupMessage = true;
  @override
  final canReportUser = false;
  @override
  final reportingUsername = 'keeper';
  @override
  Future<void> reportGroupMessage(
    String scope,
    String messageId,
    String reason,
    String description,
  ) async => reports.add((scope, messageId, reason, description));
  @override
  Future<void> reportUser(
    String username,
    String reason,
    String description,
  ) async => throw UnimplementedError();
}

void main() {
  testWidgets('reports from actual group history and hides a scoped deletion', (
    tester,
  ) async {
    final fixture = _Fixture();
    final reporting = _Reporting();
    final events = StreamController<MineCordRecord>.broadcast();
    addTearDown(events.close);
    final chat = GroupChat(
      exchange: fixture.exchange,
      nextMessageId: () => 'send-1',
      events: events.stream,
      reporting: reporting,
    );
    fixture.messages.add({'id': 'self', 'from': 'keeper', 'text': 'own text'});
    await tester.pumpWidget(
      MaterialApp(
        home: GroupConversationScreen(
          chat: chat,
          group: GroupConversation.fromRecord(_group),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byTooltip('Report message'), findsOneWidget);
    await tester.tap(find.byTooltip('Report message'));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Spam or scam').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Send report'));
    await tester.pumpAndSettle();
    expect(reporting.reports, [('group_1', '1', 'spam', '')]);
    events.add({
      'type': 'message_deleted',
      'scope': 'gdm:unrelated',
      'messageId': '1',
    });
    await tester.pumpAndSettle();
    expect(find.text('hello'), findsOneWidget);
    events.add({
      'type': 'message_deleted',
      'scope': 'gdm:group_1',
      'messageId': '1',
    });
    await tester.pumpAndSettle();
    expect(find.text('hello'), findsNothing);
    // Fixture returns stale data even after reconnect; deletion wins.
    events.add({'type': 'chat_transport_reconnected'});
    await tester.pump(const Duration(milliseconds: 350));
    await tester.pumpAndSettle();
    expect(find.text('hello'), findsNothing);
    expect(find.text('own text'), findsOneWidget);
  });

  test(
    'Lists groups and accepted friends, then creates with canonical usernames',
    () async {
      final fixture = _Fixture();
      final chat = fixture.chat;
      final directory = await chat.directory();
      expect(directory.groups.single.name, 'Builders');
      expect(directory.unread['group_1'], 1);
      expect(directory.friends.map((friend) => friend.username), [
        'friend1',
        'friend2',
      ]);
      await expectLater(
        chat.create(directory, ['friend1', 'stranger']),
        throwsA(isA<MineCordException>()),
      );
      expect(fixture.commands, hasLength(1));
      final group = await chat.create(directory, [
        'friend1',
        'friend1',
        'friend2',
      ], name: '  New chat  ');
      expect(group.name, 'New chat');
      expect(group.id, 'created');
    },
  );

  test(
    'Matches history, read acknowledgements and durable sends by identifier',
    () async {
      final fixture = _Fixture();
      final chat = fixture.chat;
      expect((await chat.history('group_1')).single['text'], 'hello');
      await chat.markRead('group_1');
      await chat.send('group_1', 'hi');
      expect((await chat.history('group_1')).last['text'], 'hi');
      fixture.reject = true;
      await expectLater(
        chat.send('group_1', 'failed'),
        throwsA(
          predicate(
            (Object error) => error.toString().contains('Could not confirm'),
          ),
        ),
      );
      expect((await chat.history('group_1')), hasLength(2));
      await expectLater(
        chat.send('group_1', '  '),
        throwsA(isA<MineCordException>()),
      );
      expect(
        fixture.commands
            .where((command) => command['type'] == 'group_dm_message')
            .map((item) => item['clientMessageId']),
        ['1', '2'],
      );
    },
  );

  testWidgets(
    'Creates a group and keeps an unconfirmed draft until successful send',
    (tester) async {
      final fixture = _Fixture();
      await tester.pumpWidget(
        MaterialApp(home: GroupChatScreen(chat: fixture.chat)),
      );
      await tester.pumpAndSettle();
      expect(find.text('Builders'), findsOneWidget);
      expect(find.text('1 unread'), findsOneWidget);
      await tester.tap(find.text('New group chat'));
      await tester.pumpAndSettle();
      expect(find.text('Stranger'), findsNothing);
      await tester.enterText(find.byType(TextField), 'New chat');
      await tester.tap(find.text('First Friend'));
      await tester.tap(find.text('friend2'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Create'));
      await tester.pumpAndSettle();
      expect(find.text('New chat'), findsOneWidget);
      expect(find.text('hello'), findsOneWidget);
      fixture.reject = true;
      await tester.enterText(find.byType(TextField), 'Keep the draft');
      await tester.tap(find.byTooltip('Send group message'));
      await tester.pumpAndSettle();
      expect(
        find.text('Could not confirm this message was saved.'),
        findsOneWidget,
      );
      expect(
        tester.widget<TextField>(find.byType(TextField)).controller!.text,
        'Keep the draft',
      );
      fixture.reject = false;
      await tester.tap(find.byTooltip('Send group message'));
      await tester.pumpAndSettle();
      expect(
        tester.widget<TextField>(find.byType(TextField)).controller!.text,
        isEmpty,
      );
      expect(find.text('Keep the draft'), findsOneWidget);
    },
  );
  testWidgets('Shows a group draft as pending until its matching reply', (
    tester,
  ) async {
    final fixture = _Fixture();
    await tester.pumpWidget(
      MaterialApp(home: GroupChatScreen(chat: fixture.chat)),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Builders'));
    await tester.pumpAndSettle();
    final composer = find.byType(TextField);
    final send = find.byTooltip('Send group message');
    final pending = find.byKey(const Key('pending-group-message'));
    final rejected = Completer<void>();
    fixture.acknowledgement = rejected;
    fixture.reject = true;
    final before = fixture.commands.length;
    await tester.enterText(composer, 'Pending group text');
    await tester.tap(send);
    await tester.pump();
    expect(pending, findsOneWidget);
    expect(find.text('Sending… not delivered yet'), findsOneWidget);
    expect(fixture.commands.skip(before).map((frame) => frame['type']), [
      'group_dm_message',
    ]);
    expect(fixture.messages, hasLength(1));
    rejected.complete();
    await tester.pumpAndSettle();
    expect(pending, findsNothing);
    expect(
      tester.widget<TextField>(composer).controller!.text,
      'Pending group text',
    );
    final accepted = Completer<void>();
    fixture.acknowledgement = accepted;
    fixture.reject = false;
    await tester.tap(send);
    await tester.pump();
    expect(pending, findsOneWidget);
    accepted.complete();
    await tester.pumpAndSettle();
    expect(pending, findsNothing);
    expect(find.text('Pending group text'), findsOneWidget);
    expect(fixture.messages, hasLength(2));
    expect(tester.widget<TextField>(composer).controller!.text, isEmpty);
  });

  testWidgets('Refreshes only the active group for inbound broadcasts', (
    tester,
  ) async {
    final fixture = _Fixture();
    final events = StreamController<MineCordRecord>.broadcast();
    final chat = GroupChat(
      exchange: fixture.exchange,
      nextMessageId: () => '1',
      events: events.stream,
    );
    await tester.pumpWidget(MaterialApp(home: GroupChatScreen(chat: chat)));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Builders'));
    await tester.pumpAndSettle();
    final before = fixture.commands.length;
    events.add({'type': 'group_dm_message', 'groupId': 'other'});
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(fixture.commands.length, before);
    fixture.messages.add({'from': 'friend2', 'text': 'Incoming!'});
    for (var i = 0; i < 2; i++) {
      events.add({'type': 'group_dm_message', 'groupId': 'group_1'});
    }
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pumpAndSettle();
    expect(find.text('Incoming!'), findsOneWidget);
    expect(fixture.commands.skip(before).map((frame) => frame['type']), [
      'group_dm_history',
      'group_dm_read',
    ]);
    await tester.pumpWidget(const SizedBox.shrink());
    await events.close();
  });
}
