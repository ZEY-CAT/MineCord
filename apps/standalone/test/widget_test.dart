import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/chat_timeline.dart';
import 'package:minecord_standalone/main.dart';
import 'package:minecord_standalone/messaging_privacy.dart';
import 'package:minecord_standalone/minecord_api.dart';
import 'package:minecord_standalone/moderation_review.dart';

class FixtureApi implements MineCordApi {
  bool fail = true;
  bool includeSavedItem = false;
  Completer<void>? sendGate;
  Completer<void>? historyGate;
  int directHistoryReads = 0;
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
  Future<List<Map<String, dynamic>>> fetchDirectMessages(String peerId) async {
    directHistoryReads++;
    await historyGate?.future;
    return [
      {'id': 'welcome', 'from': peerId, 'text': 'Hey from the backend'},
      for (final text in sent) {'id': text, 'from': 'tester', 'text': text},
    ];
  }

  @override
  Future<List<Map<String, dynamic>>> fetchChannelMessages(
    String serverId,
    String channelId,
  ) async => [
    {'id': 'channel', 'from': 'friend', 'text': 'Channel history'},
  ];
  @override
  Future<MineCordRecord?> sendDirectMessage(String peerId, String text) async {
    await sendGate?.future;
    if (fail) throw StateError('Offline');
    sent.add(text);
    return includeSavedItem
        ? {'id': text, 'from': 'tester', 'to': peerId, 'text': text, 'at': 1}
        : null;
  }

  @override
  Future<MineCordRecord?> sendChannelMessage(
    String serverId,
    String channelId,
    String text,
  ) async => null;
  @override
  void close() {}
}

class _DeepHistoryFixture extends FixtureApi {
  @override
  Future<List<MineCordRecord>> fetchDirectMessages(String peerId) async {
    directHistoryReads++;
    return [
      for (var i = 0; i < 100; i++)
        {'id': 'fixture-$i', 'from': peerId, 'text': 'History item $i'},
    ];
  }
}

class _OnboardingFixtureApi extends FixtureApi implements AccountOnboardingApi {
  final completed = Completer<MineCordRecord>();
  int guidelineRequests = 0;
  int directoryReads = 0;

  @override
  Future<MineCordRecord> registerAccount(
    String username,
    String password,
  ) async {
    expect((username, password), ('tester', 'test-password'));
    return {'id': 'new_user', 'username': username, 'requiresGuidelines': true};
  }

  @override
  Future<MineCordRecord> acceptCommunityGuidelines(String username) {
    expect(username, 'tester');
    guidelineRequests++;
    return completed.future;
  }

  @override
  Future<List<MineCordRecord>> fetchFriends() {
    directoryReads++;
    return super.fetchFriends();
  }
}

class _ReportFixtureApi extends FixtureApi
    implements MessageReportingApi, ExtendedReportingApi {
  _ReportFixtureApi(this.canReportMessage);

  @override
  final bool canReportMessage;

  final requests = <(bool, String, String, String, String)>[];
  final userRequests = <(String, String, String)>[];
  @override
  bool get canReportUser => canReportMessage;
  @override
  bool get canReportGroupMessage => false;
  @override
  String get reportingUsername => 'tester';
  @override
  Future<void> reportUser(
    String username,
    String reason,
    String description,
  ) async => userRequests.add((username, reason, description));
  @override
  Future<void> reportGroupMessage(
    String scope,
    String messageId,
    String reason,
    String description,
  ) async => throw UnimplementedError();

  @override
  Future<void> reportMessage({
    required bool channel,
    required String scope,
    required String messageId,
    required String reason,
    required String description,
  }) async => requests.add((channel, scope, messageId, reason, description));
}

class _SettingsFixtureApi extends FixtureApi implements MessagingPrivacyApi {
  @override
  Future<MessagingPrivacy> fetchMessagingPrivacy() async =>
      const MessagingPrivacy(
        disableNonFriendDMs: false,
        disableIncomingFriendRequests: false,
      );

  @override
  Future<MessagingPrivacy> updateMessagingPrivacy(
    MessagingPrivacyPatch patch,
  ) => throw UnimplementedError();
}

class _ServerReportFixture extends _SettingsFixtureApi
    implements NativeModerationApi {
  final published = <(String, String, String)>[];
  final decisions = <(String, ReviewDecision)>[];
  final changes = StreamController<void>.broadcast();
  bool review = true;
  bool waiting = false;
  final report = ModerationReport.fromJson({
    'reportId': '99990000-1111-2222-3333-444455556666',
    'kind': 'channel',
    'reason': 'spam',
    'messageText': 'Synthetic channel evidence',
    'canRemove': true,
  });

  @override
  bool get canReportServer => true;
  @override
  bool get canReviewReports => review;
  @override
  Stream<void> get moderationChanges => changes.stream;
  @override
  Future<void> reportServer(
    String serverId,
    String reason,
    String description,
  ) async => published.add((serverId, reason, description));
  @override
  Future<List<ModerationReport>> fetchModerationReports() async =>
      decisions.isEmpty ? [report] : [];
  @override
  Future<void> resolveModerationReport(
    String reportId,
    ReviewDecision decision,
  ) async => decisions.add((reportId, decision));
}

Future<void> signIn(WidgetTester tester, FixtureApi api) async {
  await tester.pumpWidget(MineCordApp(api: api));
  await tester.enterText(find.byType(TextField).at(0), 'tester');
  await tester.enterText(find.byType(TextField).at(1), 'test-password');
  await tester.tap(find.text('Sign in'));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets(
    'jump to latest returns to the live edge without rereading chat',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(1100, 720));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final api = _DeepHistoryFixture();
      await signIn(tester, api);
      await tester.tap(find.text('Friend'));
      await tester.pumpAndSettle();
      final timeline = find.byType(ChatTimeline);
      final list = find.descendant(
        of: timeline,
        matching: find.byType(ListView),
      );
      expect(find.text('History item 99'), findsOneWidget);
      expect(find.text('Jump to latest'), findsNothing);
      await tester.drag(list, const Offset(0, 450));
      await tester.pumpAndSettle();
      expect(find.text('Jump to latest'), findsOneWidget);
      expect(find.text('History item 99').hitTestable(), findsNothing);
      final reads = api.directHistoryReads;
      await tester.tap(find.text('Jump to latest'));
      await tester.pumpAndSettle();
      expect(find.text('History item 99').hitTestable(), findsOneWidget);
      expect(find.text('Jump to latest'), findsNothing);
      expect(api.directHistoryReads, reads);

      await tester.drag(list, const Offset(0, 450));
      await tester.pumpAndSettle();
      await tester.tap(find.text('general'));
      await tester.pumpAndSettle();
      expect(find.text('Channel history').hitTestable(), findsOneWidget);
      expect(find.text('Jump to latest'), findsNothing);
      await tester.tap(find.text('Friend'));
      await tester.pumpAndSettle();
      expect(find.text('History item 99').hitTestable(), findsOneWidget);
    },
  );

  testWidgets(
    'reports a server from its actual native channel without sending chat',
    (tester) async {
      final api = _ServerReportFixture();
      addTearDown(api.changes.close);
      await signIn(tester, api);
      await tester.tap(find.text('general'));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Report server'));
      await tester.pumpAndSettle();
      expect(find.textContaining('No member list or messages'), findsOneWidget);
      await tester.tap(find.byType(DropdownButtonFormField<String>));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Spam or scam').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Send report'));
      await tester.pumpAndSettle();
      expect(api.published, [('s1', 'spam', '')]);
      expect(find.text('Report sent.'), findsOneWidget);
    },
  );

  testWidgets(
    'opens the private native queue and rechecks access before removal',
    (tester) async {
      final api = _ServerReportFixture();
      addTearDown(api.changes.close);
      await signIn(tester, api);
      await tester.tap(find.byTooltip('Account settings'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Moderation review'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Synthetic channel evidence'), findsOneWidget);
      await tester.tap(find.text('Remove message'));
      await tester.pumpAndSettle();
      api.review = false;
      api.changes.add(null);
      await tester.pumpAndSettle();
      expect(find.textContaining('Synthetic channel evidence'), findsNothing);
      await tester.tap(find.widgetWithText(FilledButton, 'Remove message'));
      await tester.pumpAndSettle();
      expect(api.decisions, isEmpty);
      expect(find.text('Moderation review is unavailable.'), findsOneWidget);
      api.review = true;
      api.changes.add(null);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Remove message'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Remove message'));
      await tester.pumpAndSettle();
      expect(api.decisions, [(api.report.id, ReviewDecision.removed)]);
      expect(find.text('Message removed.'), findsOneWidget);
      expect(find.textContaining('Synthetic channel evidence'), findsNothing);
    },
  );

  testWidgets('reports the selected confirmed DM from native chat', (
    tester,
  ) async {
    final api = _ReportFixtureApi(true)..sent.add('My own message');
    await signIn(tester, api);
    await tester.tap(find.text('Friend').first);
    await tester.pumpAndSettle();
    expect(find.text('Hey from the backend'), findsOneWidget);
    expect(find.text('My own message'), findsOneWidget);
    expect(find.byTooltip('Report message'), findsOneWidget);
    await tester.tap(find.byTooltip('Report message'));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Harassment').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Send report'));
    await tester.pumpAndSettle();
    expect(api.requests, [(false, 'friend', 'welcome', 'harassment', '')]);
    expect(find.text('Report sent.'), findsOneWidget);
  });

  testWidgets('reports a user from their native direct conversation', (
    tester,
  ) async {
    final api = _ReportFixtureApi(true);
    await signIn(tester, api);
    await tester.tap(find.text('Friend').first);
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Report user'));
    await tester.pumpAndSettle();
    expect(
      find.textContaining('No messages or profile content'),
      findsOneWidget,
    );
    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Spam or scam').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Send report'));
    await tester.pumpAndSettle();
    expect(api.userRequests, [('friend', 'spam', '')]);
    expect(api.requests, isEmpty);
  });

  testWidgets('leaves reporting hidden on unsupported servers', (tester) async {
    final api = _ReportFixtureApi(false);
    await signIn(tester, api);
    await tester.tap(find.text('Friend').first);
    await tester.pumpAndSettle();
    expect(find.text('Hey from the backend'), findsOneWidget);
    expect(find.byTooltip('Report message'), findsNothing);
  });

  testWidgets(
    'signup opens native rules; online directory waits for confirmation',
    (tester) async {
      final api = _OnboardingFixtureApi();
      await tester.pumpWidget(MineCordApp(api: api));
      await tester.tap(find.text('Create account'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).at(0), 'tester');
      await tester.enterText(find.byType(TextField).at(1), 'test-password');
      await tester.tap(find.widgetWithText(FilledButton, 'Create account'));
      await tester.pumpAndSettle();
      expect(find.text('Welcome to MineCord'), findsOneWidget);
      expect(api.directoryReads, 0);
      expect(api.guidelineRequests, 0);
      final agree = find.widgetWithText(FilledButton, 'Agree and continue');
      expect(tester.widget<FilledButton>(agree).onPressed, isNull);
      await tester.tap(find.byType(CheckboxListTile));
      await tester.pump();
      await tester.tap(agree);
      await tester.pumpAndSettle();
      expect(api.guidelineRequests, 1);
      expect(api.directoryReads, 0);
      api.completed.complete({
        'id': 'new_user',
        'username': 'tester',
        'requiresGuidelines': false,
      });
      await tester.pumpAndSettle();
      expect(find.text('Welcome to MineCord'), findsNothing);
      expect(api.directoryReads, 1);
      expect(find.text('Friend'), findsOneWidget);
    },
  );

  testWidgets(
    'opens native Windows desktop controls from Settings',
    (tester) async {
      const channel = MethodChannel('net.minecord/desktop-companion');
      final messenger = tester.binding.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(channel, (call) async {
        expect(call.method, 'getState');
        return {
          'closeToTray': true,
          'visible': true,
          'clickThrough': false,
          'animationPaused': false,
        };
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      await signIn(tester, _SettingsFixtureApi());
      await tester.tap(find.byTooltip('Account settings'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Windows desktop'));
      await tester.pumpAndSettle();
      final control = tester.widget<SwitchListTile>(
        find.widgetWithText(SwitchListTile, 'Close window to tray'),
      );
      expect(control.value, true);
    },
    variant: const TargetPlatformVariant({TargetPlatform.windows}),
  );

  testWidgets(
    'navigation reuses root theme objects without changing settings',
    (tester) async {
      await signIn(tester, FixtureApi());
      final root = find.byType(MaterialApp);
      final initial = tester.widget<MaterialApp>(root);
      await tester.tap(find.text('Friend'));
      await tester.pumpAndSettle();
      final next = tester.widget<MaterialApp>(root);
      expect(next.theme, same(initial.theme));
      expect(next.darkTheme, same(initial.darkTheme));
      expect(next.themeMode, initial.themeMode);
    },
  );

  testWidgets(
    'active desktop row re-selection avoids redundant history reads',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(1100, 720));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final api = FixtureApi();
      await signIn(tester, api);
      for (var i = 0; i < 5; i++) {
        await tester.tap(find.widgetWithText(ListTile, 'Friend').first);
        await tester.pumpAndSettle();
      }
      expect(api.directHistoryReads, 1);
      expect(find.text('Hey from the backend'), findsOneWidget);
      await tester.tap(find.byTooltip('Refresh'));
      await tester.pumpAndSettle();
      expect(api.directHistoryReads, 2);
    },
  );

  testWidgets('phone reopens the same chat before its server refresh replies', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final api = FixtureApi();
    await signIn(tester, api);
    await tester.tap(find.text('Friend'));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(BackButton));
    await tester.pumpAndSettle();
    final gate = Completer<void>();
    api.historyGate = gate;
    await tester.tap(find.text('Friend'));
    await tester.pump();
    expect(find.text('Hey from the backend'), findsOneWidget);
    expect(api.directHistoryReads, 2);
    expect(find.byType(LinearProgressIndicator), findsNothing);
    gate.complete();
    await tester.pumpAndSettle();
  });

  testWidgets('sign-out discards the retained conversation view', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(1100, 720));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final api = FixtureApi();
    await signIn(tester, api);
    await tester.tap(find.text('Friend'));
    await tester.pumpAndSettle();
    expect(find.text('Hey from the backend'), findsOneWidget);
    await tester.tap(find.byTooltip('Sign out'));
    await tester.pumpAndSettle();
    expect(find.text('Hey from the backend'), findsNothing);
    await tester.enterText(find.byType(TextField).at(0), 'another-account');
    await tester.enterText(find.byType(TextField).at(1), 'test-password');
    await tester.tap(find.text('Sign in'));
    await tester.pumpAndSettle();
    final gate = Completer<void>();
    api.historyGate = gate;
    await tester.tap(find.text('Friend'));
    await tester.pump();
    expect(find.text('Hey from the backend'), findsNothing);
    expect(api.directHistoryReads, 2);
    gate.complete();
    await tester.pumpAndSettle();
  });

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

  testWidgets('confirmed native send needs no history request', (tester) async {
    await tester.binding.setSurfaceSize(const Size(1100, 720));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final gate = Completer<void>();
    final api = FixtureApi()
      ..fail = false
      ..includeSavedItem = true
      ..sendGate = gate;
    await signIn(tester, api);
    await tester.tap(find.text('Friend'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('composer')), 'Stored once');
    await tester.tap(find.byTooltip('Send message'));
    await tester.pumpAndSettle();
    expect(find.text('Sending… not delivered yet'), findsOneWidget);
    expect(api.directHistoryReads, 1);
    gate.complete();
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('pending-message')), findsNothing);
    expect(find.text('Stored once'), findsOneWidget);
    expect(api.directHistoryReads, 1);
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

  testWidgets('native conversation search opens a channel by server and name', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(390, 700));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final api = FixtureApi();
    await tester.pumpWidget(MineCordApp(api: api));
    expect(find.byTooltip('Find a conversation'), findsNothing);
    await signIn(tester, api);
    await tester.tap(find.byTooltip('Find a conversation'));
    await tester.pumpAndSettle();
    final search = find.widgetWithText(
      TextField,
      'Friends, group chats, or channels',
    );
    await tester.enterText(search, '#GEN camp');
    await tester.pumpAndSettle();
    expect(
      find.descendant(
        of: find.byType(AlertDialog),
        matching: find.text('Friend'),
      ),
      findsNothing,
    );
    expect(api.directHistoryReads, 0);
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
    expect(find.text('Channel history'), findsOneWidget);
    expect(find.byType(AlertDialog), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
