import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/main.dart';
import 'package:minecord_standalone/minecord_api.dart';

class FixtureApi implements MineCordApi {
  bool fail = true;
  Completer<void>? sendGate;
  final sent = <String>[];
  @override
  Future<Map<String, dynamic>> login(String username, String password) async =>
      {'username': username};
  @override
  Future<Map<String, dynamic>?> session() async => null;
  @override
  Future<void> logout() async {}
  @override
  Future<List<Map<String, dynamic>>> fetchFriends() async => [
    {'username': 'friend', 'displayName': 'Friend'},
  ];
  @override
  Future<List<Map<String, dynamic>>> fetchServers() async => [
    {
      'id': 's1',
      'name': 'Camp',
      'channels': [
        {'id': 'c1', 'name': 'general', 'type': 'text'},
        {'id': 'c2', 'name': 'lounge', 'type': 'voice'},
      ],
    },
  ];
  @override
  Future<List<Map<String, dynamic>>> fetchDirectMessages(String peerId) async =>
      [
        {'id': 'welcome', 'from': peerId, 'text': 'Hey from the backend'},
        for (final text in sent) {'id': text, 'from': 'tester', 'text': text},
      ];
  @override
  Future<List<Map<String, dynamic>>> fetchChannelMessages(
    String serverId,
    String channelId,
  ) async => [
    {'id': 'channel', 'from': 'friend', 'text': 'Channel history'},
  ];
  @override
  Future<void> sendDirectMessage(String peerId, String text) async {
    await sendGate?.future;
    if (fail) throw StateError('Offline');
    sent.add(text);
  }

  @override
  Future<void> sendChannelMessage(
    String serverId,
    String channelId,
    String text,
  ) async {}
  @override
  void close() {}
}

Future<void> signIn(WidgetTester tester, FixtureApi api) async {
  await tester.pumpWidget(MineCordApp(api: api));
  await tester.enterText(find.byType(TextField).at(0), 'tester');
  await tester.enterText(find.byType(TextField).at(1), 'test-password');
  await tester.tap(find.text('Sign in'));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('pending sends appear only in their own thread until ack', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(1100, 720));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final gate = Completer<void>();
    final api = FixtureApi()
      ..fail = false
      ..sendGate = gate;
    await signIn(tester, api);
    await tester.tap(find.text('Friend'));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const Key('composer')),
      'Waiting for server',
    );
    await tester.tap(find.byTooltip('Send message'));
    await tester.pumpAndSettle();
    expect(find.text('Sending… not delivered yet'), findsOneWidget);
    expect(api.sent, isEmpty);
    await tester.tap(find.text('general'));
    await tester.pumpAndSettle();
    expect(find.text('Waiting for server'), findsNothing);
    await tester.tap(find.text('Friend'));
    await tester.pumpAndSettle();
    expect(find.text('Sending… not delivered yet'), findsOneWidget);
    gate.complete();
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('pending-message')), findsNothing);
    expect(find.text('Waiting for server'), findsOneWidget);
    expect(api.sent, ['Waiting for server']);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('desktop opens native chat and only clears confirmed sends', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(1100, 720));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final api = FixtureApi();
    await signIn(tester, api);
    expect(find.text('Friends & direct messages'), findsOneWidget);
    await tester.tap(find.text('Friend'));
    await tester.pumpAndSettle();
    expect(find.text('Hey from the backend'), findsOneWidget);
    final input = find.byKey(const Key('composer'));
    await tester.enterText(input, 'MineCord test');
    await tester.tap(find.byTooltip('Send message'));
    await tester.pumpAndSettle();
    expect(tester.widget<TextField>(input).controller!.text, 'MineCord test');
    expect(find.textContaining('Send was not confirmed'), findsOneWidget);
    api.fail = false;
    await tester.tap(find.byTooltip('Send message'));
    await tester.pumpAndSettle();
    expect(api.sent, ['MineCord test']);
    expect(tester.widget<TextField>(input).controller!.text, isEmpty);
    expect(find.text('MineCord test'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('phone starts a direct message using an exact username', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final api = FixtureApi()..fail = false;
    await signIn(tester, api);
    await tester.tap(find.byTooltip('New direct message'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '  stranger  ');
    await tester.pump();
    await tester.tap(find.text('Open conversation'));
    await tester.pumpAndSettle();
    expect(find.text('Hey from the backend'), findsOneWidget);
    expect(find.text('stranger'), findsWidgets);
    await tester.enterText(find.byKey(const Key('composer')), 'Hello!');
    await tester.tap(find.byTooltip('Send message'));
    await tester.pumpAndSettle();
    expect(api.sent, ['Hello!']);
    await tester.tap(find.byType(BackButton));
    await tester.pumpAndSettle();
    expect(find.text('stranger'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('phone opens server channel and navigates back to directory', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await signIn(tester, FixtureApi());
    expect(find.text('lounge'), findsNothing);
    await tester.tap(find.text('general'));
    await tester.pumpAndSettle();
    expect(find.text('Channel history'), findsOneWidget);
    expect(find.text('Friends & direct messages'), findsNothing);
    await tester.tap(find.byType(BackButton));
    await tester.pumpAndSettle();
    expect(find.text('Friends & direct messages'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
