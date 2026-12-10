import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:crypto/crypto.dart';
import 'package:minecord_standalone/friend_activity.dart';
import 'package:minecord_standalone/minecord_api.dart';
import 'package:minecord_standalone/moderation_review.dart';
import 'package:minecord_standalone/messaging_privacy.dart';
import 'package:minecord_standalone/native_oauth.dart';

const _reviewId = '99990000-1111-2222-3333-444455556666';
const _cookie = 'test_only_000000000000000000000000000000000';
const _me = {
  'id': 'usr_fixture',
  'username': 'tester',
  'displayName': 'Tester',
};
const _history = [
  {'id': 'msg_1', 'from': 'friend', 'text': 'hello', 'at': 123},
];
const _snapshot = {
  'type': 'ready',
  'me': _me,
  'members': {
    'friend': {'username': 'friend', 'displayName': 'Friend'},
  },
  'friends': ['friend'],
  'dmPeers': ['friend', 'oldPeer'],
  'groupDms': [
    {
      'id': 'g1',
      'name': 'Camp group',
      'owner': 'tester',
      'members': ['tester', 'friend', 'oldPeer'],
    },
  ],
  'groupUnread': {'g1': 1},
  'servers': [
    {
      'id': 'srv_fixture',
      'name': 'Fixture',
      'channels': [
        {'id': 'general', 'name': 'General', 'type': 'text'},
      ],
    },
  ],
};

Future<void> _json(
  HttpResponse response,
  Object value, {
  int status = 200,
}) async {
  response.statusCode = status;
  response.headers.contentType = ContentType.json;
  response.write(jsonEncode(value));
  await response.close();
}

void main() {
  late HttpServer server;
  late MineCordApi api;
  late List<WebSocket> sockets;
  late List<MineCordRecord> commands;
  late bool redirectHttp;
  late bool expireSession;
  late bool redirectSocket;
  late bool loggedOut;
  late bool redirectTargetReached;
  late bool rejectSend;
  late bool holdSend;
  late bool allowReports;
  late bool rejectReport;
  late bool groupReport, userReport, serverReport, reviewer, wrongReceipt;
  late int reviewReads, revokedSiblingRequests;
  late bool revokeSessions, rejectSessionRevocation;
  late List<Object?> reviewWrites;
  late MineCordRecord? privacy;
  late List<Object?> postedReports;
  late Completer<(WebSocket, String)> lastSend;

  setUp(() async {
    redirectHttp = redirectSocket = loggedOut = redirectTargetReached = false;
    rejectSend = holdSend = expireSession = false;
    allowReports = rejectReport = groupReport = userReport = false;
    postedReports = [];
    serverReport = reviewer = wrongReceipt = false;
    reviewReads = revokedSiblingRequests = 0;
    revokeSessions = rejectSessionRevocation = false;
    reviewWrites = [];
    privacy = null;
    sockets = [];
    commands = [];
    lastSend = Completer<(WebSocket, String)>();
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final origin = Uri(scheme: 'http', host: '127.0.0.1', port: server.port);
    api = HttpMineCordApi.loopbackForTest(origin);
    var allowNonFriends = true;
    server.listen((request) async {
      final response = request.response;
      final path = request.uri.path;
      if (path == '/api/auth/native/capabilities') {
        await _json(response, {'standaloneBrowserSignIn': true});
      } else if (path == '/api/auth/native/exchange') {
        final data = jsonDecode(await utf8.decoder.bind(request).join()) as Map;
        expect(request.method, 'POST');
        expect(request.headers.value('origin'), origin.origin);
        expect(request.cookies, isEmpty);
        expect(data.keys, unorderedEquals(['code', 'state', 'verifier']));
        expect(data['code'], 'AwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwM');
        expect(data['verifier'], 'AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI');
        response.cookies.add(
          Cookie('mc_session', _cookie)
            ..httpOnly = true
            ..path = '/',
        );
        await _json(response, {'user': _me});
      } else if (path == '/elsewhere') {
        redirectTargetReached = true;
        await _json(response, {});
      } else if (path == '/api/auth/register') {
        expect(request.method, 'POST');
        expect(request.cookies, isEmpty);
        expect(jsonDecode(await utf8.decoder.bind(request).join()), {
          'username': 'tester',
          'password': 'fixture-password',
        });
        response.cookies.add(
          Cookie('mc_session', _cookie)
            ..httpOnly = true
            ..path = '/',
        );
        await _json(response, {
          'user': {..._me, 'requiresGuidelines': true},
        }, status: HttpStatus.created);
      } else if (path == '/api/auth/login') {
        final body = jsonDecode(await utf8.decoder.bind(request).join()) as Map;
        expect(request.method, 'POST');
        expect(request.headers.value('origin'), origin.origin);
        expect(body['username'], 'tester');
        expect(body['password'], 'fixture-password');
        response.cookies.add(
          Cookie('mc_session', _cookie)
            ..httpOnly = true
            ..path = '/',
        );
        await _json(response, {'user': _me});
      } else {
        expect(request.cookies.map((cookie) => cookie.name), ['mc_session']);
        expect(request.cookies.single.value, _cookie);
        if ((path == '/api/auth/me' && redirectHttp) ||
            (path == '/' && redirectSocket)) {
          response.statusCode = HttpStatus.found;
          response.headers.set(HttpHeaders.locationHeader, '/elsewhere');
          await response.close();
        } else if (path == '/api/auth/sessions/revoke-others') {
          revokedSiblingRequests++;
          expect(request.method, 'POST');
          expect(request.headers.value('origin'), origin.origin);
          await _json(
            response,
            rejectSessionRevocation ? {'ok': false} : {'ok': true},
          );
        } else if (path == '/api/auth/me') {
          await _json(response, {'user': _me});
        } else if (path == '/api/moderation/reports' &&
            request.method == 'GET') {
          reviewReads++;
          await _json(response, {
            'reports': [
              {
                'reportId': _reviewId,
                'kind': 'server',
                'reason': 'spam',
                'serverId': 'srv_fixture',
                'messageText': 'irrelevant fixture',
                'canRemove': true,
              },
            ],
          });
        } else if (path == '/api/moderation/reports/$_reviewId/resolve') {
          expect(request.method, 'POST');
          expect(request.headers.value('origin'), origin.origin);
          final body =
              jsonDecode(await utf8.decoder.bind(request).join()) as Map;
          reviewWrites.add(body);
          await _json(response, {
            'reportId': _reviewId,
            'status': wrongReceipt ? 'pending' : body['decision'],
          });
        } else if (path == '/api/moderation/reports') {
          expect(request.method, 'POST');
          expect(request.headers.value('origin'), origin.origin);
          postedReports.add(
            jsonDecode(await utf8.decoder.bind(request).join()),
          );
          if (rejectReport) {
            await _json(response, {'error': 'Please wait.'}, status: 429);
          } else {
            await _json(response, {
              'reportId': 'synthetic-report',
              'status': 'pending',
            }, status: 201);
          }
        } else if (path == '/api/onboarding/complete') {
          expect(request.method, 'POST');
          expect(request.headers.value('origin'), origin.origin);
          expect(jsonDecode(await utf8.decoder.bind(request).join()), {
            'username': 'tester',
            'acceptedGuidelines': true,
          });
          await _json(response, {
            'user': {..._me, 'requiresGuidelines': false},
          });
        } else if (path == '/api/auth/password/change') {
          expect(request.method, 'POST');
          expect(request.headers.value('origin'), origin.origin);
          final data = jsonDecode(await utf8.decoder.bind(request).join());
          expect(data, {
            'currentPassword': 'fixture-password',
            'newPassword': 'replacement-only',
          });
          await _json(response, {'ok': true});
        } else if (path == '/api/direct-messages/mute' ||
            path == '/api/direct-messages/block') {
          expect(request.method, 'POST');
          expect(request.headers.value('origin'), origin.origin);
          expect(
            jsonDecode(await utf8.decoder.bind(request).join()),
            path.endsWith('/mute')
                ? {'username': 'Friend', 'muted': true}
                : {'username': 'Friend', 'blocked': false},
          );
          await _json(response, privacy!);
        } else if (path == '/api/direct-messages/privacy') {
          expect(request.headers.value('origin'), origin.origin);
          if (request.method == 'POST') {
            final fields = jsonDecode(await utf8.decoder.bind(request).join());
            expect(fields, {'allowSharedServerDMs': false});
            allowNonFriends = false;
          } else {
            expect(request.method, 'GET');
          }
          await _json(response, {
            'allowSharedServerDMs': allowNonFriends,
            'disableIncomingFriendRequests': true,
          });
        } else if (path == '/api/companion/preferences') {
          expect(request.headers.value('origin'), origin.origin);
          final changed = request.method == 'PATCH';
          if (changed) {
            expect(jsonDecode(await utf8.decoder.bind(request).join()), {
              'name': 'Misty',
            });
          } else {
            expect(request.method, 'GET');
          }
          await _json(response, {
            'preferences': changed ? {'name': 'Misty'} : null,
            'cosmetics': {'ownedAccessories': []},
          });
        } else if (path == '/api/calls/missed' && expireSession) {
          await _json(response, {
            'error': 'Please sign in again.',
          }, status: HttpStatus.unauthorized);
        } else if (path == '/api/calls/missed') {
          expect(request.method, 'GET');
          await _json(response, {
            'calls': [
              {'id': 'call_fixture'},
            ],
          });
        } else if (path == '/api/auth/logout') {
          expect(request.method, 'POST');
          loggedOut = true;
          await _json(response, {'ok': true});
        } else if (path == '/') {
          final socket = await WebSocketTransformer.upgrade(request);
          sockets.add(socket);
          socket.add(
            jsonEncode({
              ..._snapshot,
              'messageReporting': allowReports,
              'groupMessageReporting': groupReport,
              'userReporting': userReport,
              'serverReporting': serverReport,
              'messageReview': reviewer,
              'revokeOtherSessions': revokeSessions,
              if (privacy != null) 'messagingPrivacy': privacy,
            }),
          );
          socket.listen((event) {
            final command = jsonDecode(event as String) as MineCordRecord;
            commands.add(command);
            switch (command['type']) {
              case 'hello':
                socket.add(
                  jsonEncode({
                    ..._snapshot,
                    'messageReporting': allowReports,
                    'groupMessageReporting': groupReport,
                    'userReporting': userReport,
                    'serverReporting': serverReport,
                    'messageReview': reviewer,
                    'revokeOtherSessions': revokeSessions,
                    if (privacy != null) 'messagingPrivacy': privacy,
                  }),
                );
              case 'app_visibility':
                expect(command.keys, unorderedEquals(['type', 'visible']));
                expect(command['visible'], isA<bool>());
              case 'dm_history':
                socket.add(
                  jsonEncode({
                    'type': 'dm_history',
                    'username': command['username'],
                    'messages': _history,
                  }),
                );
              case 'dm_read':
                socket.add(
                  jsonEncode({
                    'type': 'dm_unread',
                    'username': command['username'],
                    'count': 0,
                  }),
                );
              case 'history':
                socket.add(
                  jsonEncode({
                    'type': 'history',
                    'scope': command['scope'],
                    'messages': _history,
                  }),
                );
              case 'group_dm_history':
                socket.add(
                  jsonEncode({
                    'type': 'group_dm_history',
                    'group': (_snapshot['groupDms'] as List).single,
                    'messages': _history,
                  }),
                );
              case 'group_dm_read':
                socket.add(
                  jsonEncode({
                    'type': 'group_dm_unread',
                    'groupId': command['groupId'],
                    'count': 0,
                  }),
                );
              case 'dm' || 'message' || 'group_dm_message':
                final id = command['clientMessageId'] as String;
                expect(RegExp(r'^[1-9][0-9]{0,14}$').hasMatch(id), isTrue);
                socket.add(jsonEncode(_ack('9999', ok: true)));
                if (!lastSend.isCompleted) lastSend.complete((socket, id));
                if (!holdSend) {
                  socket.add(jsonEncode(_ack(id, ok: !rejectSend)));
                }
              default:
                fail('Unexpected command: ${command['type']}');
            }
          });
        } else {
          fail('Unexpected route: $path');
        }
      }
    });
  });

  tearDown(() async {
    api.close();
    await Future.wait(sockets.map((socket) => socket.close()));
    await server.close(force: true);
  });

  test(
    'reports only a message identifier when the server advertises support',
    () async {
      final http = api as HttpMineCordApi;
      await api.login('tester', 'fixture-password');
      await api.fetchFriends();
      Future<void> report() => http.reportMessage(
        channel: false,
        scope: 'friend',
        messageId: 'msg_1',
        reason: 'spam',
        description: 'Synthetic note',
      );
      expect(http.canReportMessage, isFalse);
      await expectLater(report(), throwsA(isA<MineCordException>()));
      expect(postedReports, isEmpty);

      allowReports = true;
      await api.fetchFriends();
      expect(http.canReportMessage, isTrue);
      await report();
      expect(postedReports, [
        {
          'kind': 'dm',
          'scope': 'friend',
          'messageId': 'msg_1',
          'reason': 'spam',
          'description': 'Synthetic note',
        },
      ]);
      rejectReport = true;
      await expectLater(report(), throwsA(isA<MineCordException>()));
      await api.logout();
      expect(http.canReportMessage, isFalse);
    },
  );

  test(
    'reports exact group and account targets with independent capabilities',
    () async {
      final client = api as HttpMineCordApi;
      await client.login('tester', 'fixture-password');
      groupReport = true;
      await client.fetchFriends();
      expect(client.canReportUser, isFalse);
      await expectLater(
        client.reportUser('friend', 'spam', ''),
        throwsA(isA<MineCordException>()),
      );
      await client.reportGroupMessage('g1', 'msg_1', 'spam', '');
      groupReport = false;
      userReport = true;
      await client.fetchFriends();
      expect(client.canReportGroupMessage, isFalse);
      await expectLater(
        client.reportGroupMessage('g1', 'msg_1', 'spam', ''),
        throwsA(isA<MineCordException>()),
      );
      await client.reportUser('friend', 'harassment', 'Synthetic note');
      expect(postedReports, [
        {
          'kind': 'group',
          'scope': 'g1',
          'messageId': 'msg_1',
          'reason': 'spam',
        },
        {
          'kind': 'user',
          'subjectUsername': 'friend',
          'reason': 'harassment',
          'description': 'Synthetic note',
        },
      ]);
      await client.logout();
      expect(client.canReportUser, isFalse);
      expect(client.reportingUsername, isNull);
    },
  );

  test('forwards a scoped, content-free authenticated removal frame', () async {
    final client = api as HttpMineCordApi;
    await client.login('tester', 'fixture-password');
    await client.fetchFriends();
    final deleted = client.events.firstWhere(
      (event) => event['type'] == 'message_deleted',
    );
    const frame = {
      'type': 'message_deleted',
      'scope': 'gdm:g1',
      'messageId': 'msg_1',
    };
    sockets.single.add(jsonEncode(frame));
    expect(await deleted, frame);
  });

  test(
    'account-private block and mute status reconcile from a new socket',
    () async {
      final client = api as HttpMineCordApi;
      await client.login('tester', 'fixture-password');
      await client.fetchFriends();
      expect(client.contactPrivacy, isNull);
      await expectLater(
        client.setContactMuted('Friend', true),
        throwsA(isA<MineCordException>()),
      );
      privacy = {
        'allowSharedServerDMs': true,
        'disableIncomingFriendRequests': false,
        'blockedUsers': ['Friend'],
        'mutedUsers': <String>[],
      };
      await client.fetchFriends();
      expect(client.contactPrivacy!.blocks('friend'), isTrue);
      privacy = {
        ...privacy!,
        'mutedUsers': ['Friend'],
      };
      expect(
        (await client.setContactMuted('Friend', true)).mutes('friend'),
        isTrue,
      );
      final changed = client.contactPrivacyChanges.firstWhere(
        (p) => !p.blocks('Friend'),
      );
      privacy = {...privacy!, 'blockedUsers': <String>[]};
      sockets.single.add(
        jsonEncode({
          'type': 'messaging_privacy_updated',
          'messagingPrivacy': privacy,
        }),
      );
      expect((await changed).mutes('Friend'), isTrue);
      final reconnected = client.contactPrivacyChanges.firstWhere(
        (p) => p.blocks('Friend') && !p.mutes('Friend'),
      );
      privacy = {
        ...privacy!,
        'mutedUsers': <String>[],
        'blockedUsers': ['Friend'],
      };
      await sockets.single.close();
      await reconnected.timeout(const Duration(seconds: 8));
      expect(sockets, hasLength(2));
      await client.logout();
      expect(client.contactPrivacy, isNull);
    },
  );

  test(
    'server reporting and native review use independent current capabilities',
    () async {
      final client = api as HttpMineCordApi;
      await client.login('tester', 'fixture-password');
      serverReport = true;
      await client.fetchFriends();
      await client.reportServer('srv_fixture', 'spam', '');
      expect(postedReports, [
        {'kind': 'server', 'scope': 'srv_fixture', 'reason': 'spam'},
      ]);
      await expectLater(
        client.fetchModerationReports(),
        throwsA(isA<MineCordException>()),
      );
      expect(reviewReads, 0);
      reviewer = true;
      await client.fetchFriends();
      final report = (await client.fetchModerationReports()).single;
      expect(
        (report.id, report.subject, report.evidence, report.canRemove),
        (_reviewId, 'srv_fixture', null, false),
      );
      await client.resolveModerationReport(report.id, ReviewDecision.dismissed);
      wrongReceipt = true;
      await expectLater(
        client.resolveModerationReport(report.id, ReviewDecision.reviewed),
        throwsA(isA<MineCordException>()),
      );
      expect(reviewWrites, [
        {'decision': 'dismissed'},
        {'decision': 'reviewed'},
      ]);
      reviewer = false;
      await client.fetchFriends();
      await expectLater(
        client.fetchModerationReports(),
        throwsA(isA<MineCordException>()),
      );
      expect(reviewReads, 1);
    },
  );

  test(
    'signs out other devices only on capable server and confirmed receipt',
    () async {
      final client = api as HttpMineCordApi;
      await client.login('tester', 'fixture-password');
      await client.fetchFriends();
      await expectLater(
        client.revokeOtherSessions(),
        throwsA(isA<MineCordException>()),
      );
      expect(revokedSiblingRequests, 0);
      revokeSessions = true;
      await client.fetchFriends();
      expect(client.canRevokeOtherSessions, isTrue);
      rejectSessionRevocation = true;
      await expectLater(
        client.revokeOtherSessions(),
        throwsA(isA<MineCordException>()),
      );
      rejectSessionRevocation = false;
      await client.revokeOtherSessions();
      expect(revokedSiblingRequests, 2);
      expect((await client.session())?['username'], 'tester');
      await client.logout();
      expect(client.canRevokeOtherSessions, isFalse);
    },
  );

  test(
    'server-driven sign-out immediately clears the revoked native session',
    () async {
      final client = api as HttpMineCordApi;
      await client.login('tester', 'fixture-password');
      await client.fetchFriends();
      final expired = client.events.firstWhere(
        (event) => event['type'] == 'session_expired',
      );
      await sockets.single.close(1008, 'Session signed out on another device.');
      await expired.timeout(const Duration(seconds: 5));
      expect(await client.session(), isNull);
      expect(client.chatSocketReady, isFalse);
    },
  );

  test(
    'activity updates and friend removal arrive on the authenticated socket',
    () async {
      final client = api as HttpMineCordApi;
      final activity = FriendActivityController();
      final event = client.events.listen(activity.acceptFrame);
      addTearDown(activity.dispose);
      addTearDown(event.cancel);
      final account = await api.login('tester', 'fixture-password');
      activity.startSession(account['username'] as String);
      await client.fetchDirectory();
      Future<void> injectFrame(MineCordRecord frame) async {
        final delivered = client.events.firstWhere(
          (received) => received['type'] == frame['type'],
        );
        sockets.single.add(jsonEncode(frame));
        await delivered;
      }

      const fixtureActivity = {
        'type': 'activity_update',
        'username': 'friend',
        'activity': {'game': 'eaglercraft', 'active': true},
      };
      await injectFrame(fixtureActivity);
      expect(activity.titleFor('friend'), 'Eaglercraft');
      await injectFrame({
        'type': 'friend_status',
        'user': 'friend',
        'status': 'removed',
      });
      expect(activity.titleFor('friend'), isNull);
      await injectFrame({
        'type': 'friend_status',
        'user': 'friend',
        'status': 'accepted',
      });
      await injectFrame(fixtureActivity);
      expect(activity.titleFor('friend'), 'Eaglercraft');

      final disconnect = client.events.firstWhere(
        (frame) => frame['type'] == 'call_transport_disconnected',
      );
      await sockets.single.close();
      await disconnect;
      expect(activity.titleFor('friend'), isNull);
    },
  );

  test(
    'native callback exchanges through the same session transport as password login',
    () async {
      final client = api as HttpMineCordApi;
      var seed = 0;
      final flow = NativeOAuthHandoff<MineCordRecord>(
        client: NativeOAuthClient.standalone,
        openBrowser: (_) async {},
        exchange: client.exchangeBrowserSignIn,
        randomForTest: (length) => List.filled(length, ++seed),
        sha256Digest: (bytes) => sha256.convert(bytes).bytes,
      );
      expect(await client.supportsBrowserSignIn(), true);
      final start = await flow.begin(
        NativeOAuthProvider.microsoft,
        open: false,
      );
      final callback = Uri(
        scheme: NativeOAuthClient.standalone.scheme,
        host: 'oauth',
        path: '/complete',
        queryParameters: {
          'state': start!.queryParameters['client_state']!,
          'code': 'AwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwM',
        },
      );
      final result = await flow.handleCallback(callback.toString());
      expect(result.status, NativeOAuthCallbackStatus.signedIn);
      expect(result.account, _me);
      expect(await client.session(), _me);
    },
  );

  test(
    'group chat uses the existing socket with durable send and read replies',
    () async {
      final native = api as HttpMineCordApi;
      await native.login('tester', 'fixture-password');
      final groups = native.groups;
      final directory = await groups.directory();
      expect(directory.groups.single.name, 'Camp group');
      expect(directory.unread, {'g1': 1});
      expect(await groups.history('g1'), _history);
      await groups.markRead('g1');
      await groups.send('g1', 'hello, group');
      expect(commands.last['type'], 'group_dm_message');
      expect(commands.last['clientMessageId'], isNotEmpty);
      expect(sockets, hasLength(1));
    },
  );

  test(
    'native pets use signed-in PATCH without replacing preferences',
    () async {
      final native = api as HttpMineCordApi;
      await expectLater(
        native.fetchCompanion(),
        throwsA(isA<MineCordException>()),
      );
      await api.login('tester', 'fixture-password');
      expect((await native.fetchCompanion())['preferences'], isNull);
      expect((await native.updateCompanion({'name': 'Misty'}))['preferences'], {
        'name': 'Misty',
      });
    },
  );

  test(
    'native Inbox receives unsolicited events and server read acknowledgments',
    () async {
      final native = api as HttpMineCordApi;
      await api.login('tester', 'fixture-password');
      final ready = native.events.firstWhere(
        (event) => event['type'] == 'ready',
      );
      await api.fetchFriends();
      expect((await ready)['type'], 'ready');
      final incoming = native.events.firstWhere(
        (event) => event['type'] == 'dm',
      );
      sockets.single.add(
        jsonEncode({
          'type': 'dm',
          'message': {'id': 'incoming', 'from': 'friend', 'to': 'tester'},
          'unread': 1,
        }),
      );
      expect((await incoming)['unread'], 1);
      final read = native.events.firstWhere(
        (event) => event['type'] == 'dm_unread',
      );
      await native.markDirectRead('friend');
      expect((await read)['count'], 0);
      expect(await native.fetchMissedCalls(), [
        {'id': 'call_fixture'},
      ]);
    },
  );

  test(
    'native visibility is deduplicated on the authenticated socket',
    () async {
      final client = api as HttpMineCordApi;
      client.setAppVisible(false);
      expect(sockets, isEmpty);
      await client.login('tester', 'fixture-password');
      await client.fetchFriends();
      client.setAppVisible(true);
      client.setAppVisible(true);
      await client.fetchFriends();
      final seen = commands
          .where((event) => event['type'] == 'app_visibility')
          .map((event) => event['visible'])
          .toList();
      expect(seen, [false, true]);
      await client.logout();
      client.setAppVisible(false);
      expect(
        commands.where((event) => event['type'] == 'app_visibility'),
        hasLength(2),
      );
    },
  );

  test('privacy uses the authenticated same-origin HTTP contract', () async {
    final privacy = api as MessagingPrivacyApi;
    await expectLater(
      privacy.fetchMessagingPrivacy(),
      throwsA(isA<MineCordException>()),
    );
    await api.login('tester', 'fixture-password');
    expect(
      (await privacy.fetchMessagingPrivacy()).disableNonFriendDMs,
      isFalse,
    );
    final saved = await privacy.updateMessagingPrivacy(
      const MessagingPrivacyPatch.disableNonFriendDMs(true),
    );
    expect(saved.disableNonFriendDMs, isTrue);
    expect(saved.disableIncomingFriendRequests, isTrue);
  });

  test(
    'loads the native directory with one fresh authenticated ready request',
    () async {
      await api.login('tester', 'fixture-password');
      final client = api as HttpMineCordApi;
      final directory = await client.fetchDirectory();
      expect(directory.friends.first['username'], 'friend');
      expect(directory.servers.single['id'], 'srv_fixture');
      expect(commands.where((value) => value['type'] == 'hello'), hasLength(1));
      await client.fetchDirectory();
      expect(commands.where((value) => value['type'] == 'hello'), hasLength(2));
    },
  );

  test(
    'uses actual auth and WebSocket contracts for friends, servers, chat and logout',
    () async {
      expect(await api.session(), isNull);
      expect(await api.login(' tester ', 'fixture-password'), _me);
      expect(await api.session(), _me);
      final friends = await api.fetchFriends();
      expect(friends.map((record) => record['username']), [
        'friend',
        'oldPeer',
      ]);
      expect(friends.map((record) => record['isFriend']), [true, false]);
      expect(friends.first['displayName'], 'Friend');
      expect((await api.fetchServers()).single['id'], 'srv_fixture');
      expect(await api.fetchDirectMessages('friend'), _history);
      expect(
        await api.fetchChannelMessages('srv_fixture', 'general'),
        _history,
      );
      expect(await api.sendDirectMessage('friend', 'from standalone'), isNull);
      expect(commands.last['to'], 'friend');
      expect(commands.last['includeSavedItem'], isTrue);
      await api.sendChannelMessage('srv_fixture', 'general', 'again');
      expect(commands.last['scope'], 'srv_fixture:general');
      await api.logout();
      expect(loggedOut, isTrue);
      expect(await api.session(), isNull);
      await expectLater(api.fetchServers(), throwsA(isA<MineCordException>()));
    },
  );

  test(
    'only a matching confirmation (including rejection) completes a send',
    () async {
      await api.login('tester', 'fixture-password');
      holdSend = true;
      var confirmed = false;
      final send = api.sendDirectMessage('friend', 'check ack').then((_) {
        confirmed = true;
      });
      final (socket, id) = await lastSend.future;
      await Future<void>.delayed(const Duration(milliseconds: 30));
      expect(confirmed, isFalse);
      socket.add(jsonEncode(_ack(id, ok: true)));
      await send;
      expect(confirmed, isTrue);
      holdSend = false;
      rejectSend = true;
      await expectLater(
        api.sendDirectMessage('friend', 'test rejection'),
        throwsA(predicate((error) => error.toString() == 'Permission denied.')),
      );
    },
  );

  test('validates the persisted DM row carried by the send ack', () async {
    await api.login('tester', 'fixture-password');
    holdSend = true;
    final send = api.sendDirectMessage('friend', 'sent text');
    final (socket, id) = await lastSend.future;
    final stored = {
      'id': 'dm_fixture',
      'from': 'tester',
      'to': 'Friend',
      'text': 'sent text',
      'at': 123,
    };
    socket.add(jsonEncode({..._ack(id, ok: true), 'savedItem': stored}));
    expect(await send, stored);
  });

  test(
    'expired online session closes once and permits a fresh sign-in',
    () async {
      await api.login('tester', 'fixture-password');
      final client = api as HttpMineCordApi;
      final expired = client.events.firstWhere(
        (event) => event['type'] == 'session_expired',
      );
      expireSession = true;
      await expectLater(
        client.fetchMissedCalls(),
        throwsA(isA<MineCordException>()),
      );
      expect(await expired, {'type': 'session_expired', 'banned': false});
      expect(await client.session(), isNull);
      expect(loggedOut, isFalse);
      expireSession = false;
      expect(await client.login('tester', 'fixture-password'), _me);
      expect(await client.session(), _me);
    },
  );

  test(
    'register captures the 201 session and submits explicit consent',
    () async {
      final account = api as AccountOnboardingApi;
      await expectLater(
        account.acceptCommunityGuidelines('tester'),
        throwsA(isA<MineCordException>()),
      );
      final newAccount = await account.registerAccount(
        'tester',
        'fixture-password',
      );
      expect(newAccount['requiresGuidelines'], isTrue);
      final onboarded = await account.acceptCommunityGuidelines('tester');
      expect(onboarded['requiresGuidelines'], isFalse);
      expect(await api.session(), _me);
    },
  );

  test('native password change uses the authenticated account route', () async {
    final account = api as AccountPasswordApi;
    await expectLater(
      account.changePassword('fixture-password', 'replacement-only'),
      throwsA(isA<MineCordException>()),
    );
    await api.login('tester', 'fixture-password');
    await account.changePassword('fixture-password', 'replacement-only');
    expect(await api.session(), _me);
  });

  test(
    'credentialed HTTP and WebSocket requests do not follow redirects',
    () async {
      await api.login('tester', 'fixture-password');
      redirectHttp = true;
      await expectLater(api.session(), throwsA(isA<MineCordException>()));
      redirectSocket = true;
      await expectLater(api.fetchServers(), throwsA(isA<MineCordException>()));
      expect(redirectTargetReached, isFalse);
    },
  );

  test('test constructor rejects non-loopback and non-origin addresses', () {
    for (final url in [
      'https://127.0.0.1',
      'http://localhost',
      'http://192.168.1.20',
      'http://127.0.0.1/alternate',
      'http://user@127.0.0.1',
      'http://127.0.0.1/?redirect=foo',
    ]) {
      expect(
        () => HttpMineCordApi.loopbackForTest(Uri.parse(url)),
        throwsArgumentError,
      );
    }
  });
}

MineCordRecord _ack(String id, {required bool ok}) => {
  'type': 'message_send_result',
  'clientMessageId': id,
  'ok': ok,
  if (!ok) 'error': 'Permission denied.',
};
