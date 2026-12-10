import 'moderation_review.dart';
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'group_chat.dart';
import 'messaging_privacy.dart';
import 'minecord_presence.dart';
import 'minecraft_hub.dart';
import 'native_calls.dart';
import 'native_oauth.dart';
import 'native_online_flappy.dart';
import 'native_online_paintball.dart';
import 'native_online_tic_tac_toe.dart';
import 'native_online_snake.dart';
import 'native_multiplayer.dart';
import 'native_quests.dart';
import 'native_shop.dart';

typedef MineCordRecord = Map<String, dynamic>;

abstract interface class MineCordApi {
  Future<MineCordRecord> login(String username, String password);
  Future<MineCordRecord?> session();
  Future<void> logout();
  Future<List<MineCordRecord>> fetchFriends();
  Future<List<MineCordRecord>> fetchServers();
  Future<List<MineCordRecord>> fetchDirectMessages(String peerId);
  Future<List<MineCordRecord>> fetchChannelMessages(
    String serverId,
    String channelId,
  );
  Future<MineCordRecord?> sendDirectMessage(String peerId, String text);
  Future<MineCordRecord?> sendChannelMessage(
    String serverId,
    String channelId,
    String text,
  );
  void close();
}

abstract interface class AccountOnboardingApi {
  Future<MineCordRecord> registerAccount(String username, String password);
  Future<MineCordRecord> acceptCommunityGuidelines(String username);
}

abstract interface class AccountPasswordApi {
  Future<void> changePassword(String currentPassword, String newPassword);
}

abstract interface class AccountSessionApi {
  bool get canRevokeOtherSessions;
  Future<void> revokeOtherSessions();
}

abstract interface class MessageReportingApi {
  bool get canReportMessage;
  Future<void> reportMessage({
    required bool channel,
    required String scope,
    required String messageId,
    required String reason,
    required String description,
  });
}

abstract interface class ExtendedReportingApi {
  bool get canReportGroupMessage;
  bool get canReportUser;
  String? get reportingUsername;
  Future<void> reportGroupMessage(
    String scope,
    String messageId,
    String reason,
    String description,
  );
  Future<void> reportUser(String username, String reason, String description);
}

final class MineCordException implements Exception {
  const MineCordException(this.message);
  final String message;

  @override
  String toString() => message;
}

/// Native transport for the hosted MineCord service. No browser or WebView.
/// The HttpOnly session is kept only in memory for this first client slice.
final class HttpMineCordApi
    implements
        MineCordApi,
        MinecraftHubApi,
        MinecraftWorldSaveApi,
        MinecraftWorldShareApi,
        MinecraftLinkApi,
        MessagingPrivacyApi,
        MessagingContactPrivacyApi,
        AccountPasswordApi,
        AccountOnboardingApi,
        AccountSessionApi,
        MessageReportingApi,
        ExtendedReportingApi,
        NativeModerationApi,
        NativeCallTransport,
        NativeGroupCallTransport {
  HttpMineCordApi()
    : _origin = Uri.https('minecord-8vg2.onrender.com'),
      _loopback = false,
      _timeout = const Duration(seconds: 20);

  /// Fixture and isolated local integration tests only. There is deliberately
  /// no production constructor that accepts a runtime-selected authentication origin.
  HttpMineCordApi.loopbackForTest(Uri origin, {Duration? timeout})
    : _origin = _validateLoopback(origin),
      _loopback = true,
      _timeout = timeout ?? const Duration(seconds: 5);

  static Uri _validateLoopback(Uri origin) {
    final address = InternetAddress.tryParse(origin.host);
    if (origin.scheme != 'http' ||
        address == null ||
        !address.isLoopback ||
        origin.userInfo.isNotEmpty ||
        (origin.path.isNotEmpty && origin.path != '/') ||
        origin.hasQuery ||
        origin.hasFragment) {
      throw ArgumentError(
        'The test origin must be a literal HTTP loopback address.',
      );
    }
    return origin;
  }

  final Uri _origin;
  final bool _loopback;
  final Duration _timeout;
  final HttpClient _http = HttpClient();
  final _events = StreamController<MineCordRecord>.broadcast();
  Stream<MineCordRecord> get events => _events.stream;
  bool _messageReporting = false,
      _groupReporting = false,
      _userReporting = false;
  bool _serverReporting = false, _reviewReports = false;

  @override
  String? reportingUsername;
  bool _canRevokeSiblingSessions = false;
  @override
  bool get canRevokeOtherSessions =>
      _canRevokeSiblingSessions && _socket?.readyState == WebSocket.open;

  @override
  Future<void> revokeOtherSessions() {
    final session = _sessionCookie;
    return _enqueue(() async {
      if (session == null || !identical(session, _sessionCookie))
        throw _signedOut;
      if (!canRevokeOtherSessions) {
        throw const MineCordException(
          'Managing other sign-ins is unavailable.',
        );
      }
      final (status, result) = await _request(
        'POST',
        '/api/auth/sessions/revoke-others',
      );
      if (status != HttpStatus.ok ||
          result['ok'] != true ||
          !identical(session, _sessionCookie)) {
        throw const MineCordException(
          'MineCord could not confirm the sign-outs.',
        );
      }
    });
  }

  @override
  bool get canReportServer =>
      _serverReporting && _socket?.readyState == WebSocket.open;
  @override
  bool get canReviewReports =>
      _reviewReports && _socket?.readyState == WebSocket.open;
  @override
  Stream<void> get moderationChanges => events
      .where(
        (frame) => const {
          'ready',
          'session_expired',
          'call_transport_disconnected',
        }.contains(frame['type']),
      )
      .map<void>((_) {});

  @override
  Future<void> reportServer(
    String serverId,
    String reason,
    String description,
  ) => _submitReport(
    () => canReportServer,
    {'kind': 'server', 'scope': serverId},
    reason,
    description,
  );

  @override
  Future<List<ModerationReport>> fetchModerationReports() {
    final session = _sessionCookie;
    return _enqueue(() async {
      if (session == null ||
          !identical(session, _sessionCookie) ||
          !canReviewReports) {
        throw const MineCordException('Moderation review is unavailable.');
      }
      final (status, body) = await _request('GET', '/api/moderation/reports');
      if (!identical(session, _sessionCookie) ||
          !canReviewReports ||
          status != HttpStatus.ok ||
          body['reports'] is! List) {
        throw const MineCordException('Could not load the review queue.');
      }
      final reports = body['reports'] as List;
      if (reports.length > 50)
        throw const MineCordException('Invalid review queue.');
      return List.unmodifiable(
        reports.map((record) {
          if (record is! MineCordRecord)
            throw const FormatException('Invalid moderation report.');
          return ModerationReport.fromJson(record);
        }),
      );
    });
  }

  @override
  Future<void> resolveModerationReport(
    String reportId,
    ReviewDecision decision,
  ) {
    final session = _sessionCookie;
    return _enqueue(() async {
      if (session == null ||
          !identical(session, _sessionCookie) ||
          !canReviewReports ||
          !ModerationReport.validId(reportId)) {
        throw const MineCordException('Moderation review is unavailable.');
      }
      final (status, body) = await _request(
        'POST',
        '/api/moderation/reports/$reportId/resolve',
        body: {'decision': decision.name},
      );
      if (!identical(session, _sessionCookie) ||
          !canReviewReports ||
          status != HttpStatus.ok ||
          body['reportId'] != reportId ||
          body['status'] != decision.name) {
        throw const MineCordException(
          'MineCord could not confirm the review decision.',
        );
      }
    });
  }

  @override
  bool get canReportGroupMessage =>
      _groupReporting && _socket?.readyState == WebSocket.open;
  @override
  bool get canReportUser =>
      _userReporting && _socket?.readyState == WebSocket.open;

  @override
  bool get canReportMessage =>
      _messageReporting && _socket?.readyState == WebSocket.open;

  @override
  Future<void> reportMessage({
    required bool channel,
    required String scope,
    required String messageId,
    required String reason,
    required String description,
  }) => _submitReport(
    () => canReportMessage,
    {
      'kind': channel ? 'channel' : 'dm',
      'scope': scope,
      'messageId': messageId,
    },
    reason,
    description,
  );

  @override
  Future<void> reportGroupMessage(
    String scope,
    String messageId,
    String reason,
    String description,
  ) => _submitReport(
    () => canReportGroupMessage,
    {'kind': 'group', 'scope': scope, 'messageId': messageId},
    reason,
    description,
  );

  @override
  Future<void> reportUser(String username, String reason, String description) =>
      _submitReport(
        () => canReportUser,
        {'kind': 'user', 'subjectUsername': username},
        reason,
        description,
      );

  Future<void> _submitReport(
    bool Function() enabled,
    MineCordRecord target,
    String reason,
    String description,
  ) {
    final session = _sessionCookie;
    return _enqueue(() async {
      if (session == null || !identical(session, _sessionCookie))
        throw _signedOut;
      if (!enabled()) {
        throw const MineCordException('Reporting is unavailable here.');
      }
      final (status, body) = await _request(
        'POST',
        '/api/moderation/reports',
        body: {
          ...target,
          'reason': reason,
          if (description.isNotEmpty) 'description': description,
        },
      );
      if ((status != HttpStatus.ok && status != HttpStatus.created) ||
          body['reportId'] is! String ||
          (body['reportId'] as String).isEmpty ||
          !const {
            'pending',
            'reviewed',
            'dismissed',
            'removed',
          }.contains(body['status'])) {
        _fail(body, 'MineCord could not confirm the report.');
      }
    });
  }

  static const _callTypes = {
    'ready',
    'incoming_call',
    'call_left',
    'call_member_joined',
    'call_member_left',
    'call_signal',
    'call_declined',
    'call_state_sync',
    'call_cancelled',
    'call_ended',
    'call_transport_disconnected',
  };

  @override
  Stream<CallFrame> get callFrames =>
      events.where((frame) => _callTypes.contains(frame['type']));
  Future<void> _operations = Future.value();
  Cookie? _sessionCookie;
  WebSocket? _socket;
  bool get chatSocketReady =>
      !_closed &&
      _socketReadyAt != null &&
      _socket?.readyState == WebSocket.open;
  Timer? _reconnectTimer;
  int _reconnectAttempt = 0;
  DateTime? _socketReadyAt;
  bool? _appVisible;
  bool? _lastSentAppVisibility;
  static const _reconnectDelays = <Duration>[
    Duration(seconds: 2),
    Duration(seconds: 5),
    Duration(seconds: 10),
    Duration(seconds: 20),
    Duration(seconds: 40),
  ];
  bool _callLeaveSupported = false;
  bool _onlineSnakeSync = false;
  bool _onlineFlappySync = false;
  bool _onlinePaintballSync = false;
  bool _onlineTicTacToe = false;

  @override
  bool get groupCallsSupported =>
      _socket?.readyState == WebSocket.open && _callLeaveSupported;
  Completer<MineCordRecord>? _pending;
  bool Function(MineCordRecord)? _accept;
  bool _acceptUntaggedErrors = false;
  bool _closed = false;
  int _nextMessage = 0;

  static const _unavailable = MineCordException(
    'Could not connect to MineCord.',
  );
  static const _signedOut = MineCordException('Sign in to MineCord first.');
  static const _protocol = MineCordException(
    'MineCord returned an unexpected response.',
  );

  Future<T> _enqueue<T>(Future<T> Function() action) {
    final result = _operations.then((_) {
      if (_closed) throw _unavailable;
      return action();
    });
    _operations = result.then<void>(
      (_) {},
      onError: (Object _, StackTrace _) {},
    );
    return result;
  }

  static MineCordRecord _record(Object? value) {
    if (value is! Map<String, dynamic>) throw _protocol;
    return value;
  }

  static List<MineCordRecord> _records(Object? value) {
    if (value is! List) throw _protocol;
    return List.unmodifiable(value.map(_record));
  }

  static List<String> _strings(Object? value) {
    if (value is! List) throw _protocol;
    return value.whereType<String>().toList(growable: false);
  }

  void _expireSession(Cookie expected, {bool banned = false}) {
    if (!identical(_sessionCookie, expected)) return;
    _sessionCookie = null;
    _disconnect();
    if (!_events.isClosed) {
      _events.add({'type': 'session_expired', 'banned': banned});
    }
  }

  Future<(int, MineCordRecord)> _request(
    String method,
    String path, {
    MineCordRecord? body,
    bool acceptSession = false,
    int sessionResponseStatus = HttpStatus.ok,
    bool optionalEndpoint = false,
  }) async {
    final uri = _origin.replace(path: path);
    HttpClientRequest? activeRequest;
    var expired = false;
    Future<(int, MineCordRecord)> perform() async {
      final request = activeRequest = await _http.openUrl(method, uri);
      if (expired || _closed) {
        request.abort();
        throw _unavailable;
      }
      request.followRedirects = false;
      request.headers.set(HttpHeaders.acceptHeader, 'application/json');
      request.headers.set('origin', _origin.origin);
      final session = _sessionCookie;
      if (session != null) request.cookies.add(session);
      if (body != null) {
        request.headers.contentType = ContentType.json;
        request.write(jsonEncode(body));
      }
      final response = await request.close();
      if (response.statusCode >= 300 && response.statusCode < 400) {
        await response.drain<void>();
        throw _protocol;
      }
      if (optionalEndpoint &&
          (response.statusCode == HttpStatus.notFound ||
              response.statusCode == HttpStatus.notImplemented)) {
        await response.drain<void>();
        return (response.statusCode, <String, dynamic>{});
      }
      // These endpoints return only small envelopes, not chat history.
      const limit = 256 * 1024;
      final bytes = <int>[];
      await for (final data in response) {
        if (expired || _closed) throw _unavailable;
        if (bytes.length + data.length > limit) throw _protocol;
        bytes.addAll(data);
      }
      final value = _record(jsonDecode(utf8.decode(bytes)));
      // Match the server's sign-in-required/ban envelopes, not an arbitrary
      // feature-specific 401 (for example an expired provider handoff).
      if (session != null &&
          ((response.statusCode == HttpStatus.unauthorized &&
                  (path == '/api/auth/me' ||
                      value['error'] == 'Please sign in again.')) ||
              (response.statusCode == HttpStatus.forbidden &&
                  value['code'] == 'account_banned'))) {
        _expireSession(session, banned: value['code'] == 'account_banned');
      }
      if (acceptSession && response.statusCode == sessionResponseStatus) {
        final cookies = response.cookies.where(
          (cookie) =>
              cookie.name == 'mc_session' &&
              RegExp(r'^[A-Za-z0-9_-]{43}$').hasMatch(cookie.value) &&
              (_loopback || cookie.secure) &&
              cookie.httpOnly &&
              (cookie.domain == null || cookie.domain!.isEmpty) &&
              cookie.path == '/',
        );
        if (cookies.length != 1) throw _protocol;
        // Don't send Cookie attributes back as part of the request.
        _sessionCookie = Cookie('mc_session', cookies.single.value);
      }
      return (response.statusCode, value);
    }

    try {
      return await perform().timeout(
        _timeout,
        onTimeout: () {
          expired = true;
          activeRequest?.abort();
          throw _unavailable;
        },
      );
    } on IOException {
      throw _unavailable;
    } on FormatException {
      throw _protocol;
    }
  }

  Never _fail(MineCordRecord response, String fallback) {
    final error = response['error'] ?? response['message'];
    throw MineCordException(
      error is String && error.isNotEmpty ? error : fallback,
    );
  }

  @override
  Future<MineCordRecord> login(String username, String password) =>
      _enqueue(() async {
        if (_sessionCookie != null) {
          throw const MineCordException('Sign out before changing accounts.');
        }
        try {
          final (status, response) = await _request(
            'POST',
            '/api/auth/login',
            body: {'username': username.trim(), 'password': password},
            acceptSession: true,
          );
          if (status != HttpStatus.ok) _fail(response, 'Could not sign in.');
          final user = _record(response['user']);
          if (user['username'] is! String) throw _protocol;
          return user;
        } catch (_) {
          _sessionCookie = null;
          rethrow;
        }
      });

  Future<bool> supportsBrowserSignIn() async {
    try {
      final (status, result) = await _request(
        'GET',
        '/api/auth/native/capabilities',
      );
      return status == HttpStatus.ok &&
          result['standaloneBrowserSignIn'] == true;
    } catch (_) {
      return false;
    }
  }

  Future<MineCordRecord> exchangeBrowserSignIn(
    NativeOAuthExchangeRequest request,
  ) => _enqueue(() async {
    if (_sessionCookie != null) throw NativeOAuthExchangeFailure.failed;
    try {
      final (status, result) = await _request(
        'POST',
        NativeOAuthExchangeRequest.path,
        body: request.toJson(),
        acceptSession: true,
      );
      if (status == HttpStatus.unauthorized) {
        throw NativeOAuthExchangeFailure.expired;
      }
      if (status == HttpStatus.forbidden &&
          result['code'] == 'account_banned') {
        throw NativeOAuthExchangeFailure.banned;
      }
      if (status != HttpStatus.ok) throw NativeOAuthExchangeFailure.failed;
      final user = _record(result['user']);
      if (user['username'] is! String) throw _protocol;
      return user;
    } catch (_) {
      _sessionCookie = null;
      rethrow;
    }
  });

  @override
  Future<MineCordRecord?> session() => _enqueue(() async {
    if (_sessionCookie == null) return null;
    final (status, response) = await _request('GET', '/api/auth/me');
    if (status == HttpStatus.unauthorized || status == HttpStatus.forbidden) {
      _sessionCookie = null;
      _disconnect();
      return null;
    }
    if (status != HttpStatus.ok)
      _fail(response, 'Could not verify your session.');
    return _record(response['user']);
  });

  @override
  Future<void> logout() => _enqueue(() async {
    try {
      if (_sessionCookie == null) return;
      final (status, response) = await _request('POST', '/api/auth/logout');
      if (status != HttpStatus.ok)
        _fail(response, 'Could not revoke the server session.');
    } finally {
      _sessionCookie = null;
      _disconnect();
    }
  });

  final _contactPrivacyChanges = StreamController<MessagingPrivacy>.broadcast();
  MessagingPrivacy? _contactPrivacy;
  @override
  MessagingPrivacy? get contactPrivacy => _contactPrivacy;
  @override
  Stream<MessagingPrivacy> get contactPrivacyChanges =>
      _contactPrivacyChanges.stream;

  MessagingPrivacy _acceptPrivacy(MineCordRecord body) {
    final settings = MessagingPrivacy.fromJson(body);
    _contactPrivacy = settings;
    if (!_contactPrivacyChanges.isClosed) _contactPrivacyChanges.add(settings);
    return settings;
  }

  @override
  Future<MessagingPrivacy> setContactBlocked(String username, bool blocked) =>
      _setContactPreference('block', {
        'username': username,
        'blocked': blocked,
      });

  @override
  Future<MessagingPrivacy> setContactMuted(String username, bool muted) =>
      _setContactPreference('mute', {'username': username, 'muted': muted});

  Future<MessagingPrivacy> _setContactPreference(
    String method,
    MineCordRecord body,
  ) {
    final session = _sessionCookie;
    return _enqueue(() async {
      if (session == null || !identical(session, _sessionCookie))
        throw _signedOut;
      if (method == 'mute' && _contactPrivacy?.mutedUsers == null) {
        throw const MineCordException('Muting is unavailable here.');
      }
      final (status, result) = await _request(
        'POST',
        '/api/direct-messages/$method',
        body: body,
      );
      if (status != HttpStatus.ok)
        _fail(result, 'Could not confirm this privacy change.');
      return _acceptPrivacy(result);
    });
  }

  @override
  Future<MessagingPrivacy> fetchMessagingPrivacy() => _enqueue(() async {
    if (_sessionCookie == null) throw _signedOut;
    final (status, body) = await _request(
      'GET',
      '/api/direct-messages/privacy',
    );
    if (status != HttpStatus.ok)
      _fail(body, 'Could not load messaging privacy.');
    return _acceptPrivacy(body);
  });

  @override
  Future<MessagingPrivacy> updateMessagingPrivacy(
    MessagingPrivacyPatch patch,
  ) => _enqueue(() async {
    if (_sessionCookie == null) throw _signedOut;
    final (status, body) = await _request(
      'POST',
      '/api/direct-messages/privacy',
      body: patch.toJson(),
    );
    if (status != HttpStatus.ok)
      _fail(body, 'Could not save messaging privacy.');
    return _acceptPrivacy(body);
  });

  @override
  Future<MineCordRecord> registerAccount(String username, String password) =>
      _enqueue(() async {
        if (_sessionCookie != null) {
          throw const MineCordException('Sign out before creating an account.');
        }
        final (status, body) = await _request(
          'POST',
          '/api/auth/register',
          body: {'username': username, 'password': password},
          acceptSession: true,
          sessionResponseStatus: HttpStatus.created,
        );
        if (status != HttpStatus.created)
          _fail(body, 'Could not create your account.');
        return _record(body['user']);
      });

  @override
  Future<MineCordRecord> acceptCommunityGuidelines(String username) =>
      _enqueue(() async {
        if (_sessionCookie == null) throw _signedOut;
        final (status, body) = await _request(
          'POST',
          '/api/onboarding/complete',
          body: {'username': username, 'acceptedGuidelines': true},
        );
        if (status == HttpStatus.conflict &&
            body['code'] == 'onboarding_complete') {
          final (meStatus, me) = await _request('GET', '/api/auth/me');
          if (meStatus == HttpStatus.ok) {
            final existing = _record(me['user']);
            if (existing['requiresGuidelines'] == false) return existing;
          }
        }
        if (status != HttpStatus.ok)
          _fail(body, 'Could not confirm the community rules.');
        final profile = _record(body['user']);
        if (profile['requiresGuidelines'] != false) throw _protocol;
        _disconnect();
        return profile;
      });

  @override
  Future<void> changePassword(String currentPassword, String newPassword) =>
      _enqueue(() async {
        if (_sessionCookie == null) throw _signedOut;
        if (currentPassword.isEmpty ||
            currentPassword.length > 200 ||
            newPassword.length < 8 ||
            newPassword.length > 200 ||
            currentPassword == newPassword) {
          throw const MineCordException(
            'Enter a different password of 8–200 characters.',
          );
        }
        final (status, result) = await _request(
          'POST',
          '/api/auth/password/change',
          body: {
            'currentPassword': currentPassword,
            'newPassword': newPassword,
          },
        );
        if (status != HttpStatus.ok || result['ok'] != true) {
          _fail(result, 'MineCord could not confirm the password change.');
        }
      });

  GroupChat get groups => GroupChat(
    events: events,
    reporting: this,
    nextMessageId: () => (++_nextMessage).toString(),
    exchange:
        (
          command,
          matches, {
          required timeoutMessage,
          required acceptUntaggedErrors,
        }) => _enqueue(
          () => _exchange(
            command,
            matches,
            timeoutMessage: timeoutMessage,
            acceptUntaggedErrors: acceptUntaggedErrors,
          ),
        ),
  );

  MineCordPresenceApi get presence => MineCordPresenceApi(
    (method, path, {body}) => _enqueue(() {
      if (_sessionCookie == null) throw _signedOut;
      return _request(method, path, body: body);
    }),
  );

  NativeQuests get quests {
    final session = _sessionCookie;
    void requireSameSession() {
      if (session == null || !identical(_sessionCookie, session)) {
        throw _signedOut;
      }
    }

    return NativeQuests(
      load: () => _enqueue(() {
        requireSameSession();
        return _request('GET', '/api/quests', optionalEndpoint: true);
      }),
      evaluateRewards: () => _enqueue(() async {
        requireSameSession();
        await _request('POST', '/api/quests/evaluate', optionalEndpoint: true);
      }),
      submitClaim: (questId) => _enqueue(() {
        requireSameSession();
        return _request(
          'POST',
          '/api/quests/claim',
          body: {'questId': questId},
        );
      }),
      markRewardsSeen: (questIds) => _enqueue(() {
        requireSameSession();
        return _request(
          'POST',
          '/api/quests/rewards/seen',
          body: {'questIds': questIds},
        );
      }),
    );
  }

  NativeShop get shop {
    final session = _sessionCookie;
    void requireSameSession() {
      if (session == null || !identical(_sessionCookie, session)) {
        throw _signedOut;
      }
    }

    return NativeShop(
      load: () => _enqueue(() {
        requireSameSession();
        return _request('GET', '/api/shop');
      }),
      setEquipped: (itemId, equipped) => _enqueue(() {
        requireSameSession();
        return _request(
          'POST',
          '/api/shop/equip',
          body: {'itemId': itemId, 'equipped': equipped},
        );
      }),
      submitPurchase: (request) => _enqueue(() {
        requireSameSession();
        return _request(
          'POST',
          '/api/shop/purchase',
          body: request.toJson(),
          optionalEndpoint: true,
        );
      }),
    );
  }

  @override
  Future<List<MinecraftWorld>> fetchMinecraftWorlds() => _readMinecraft(
    '/api/games/worlds/discover',
    'worlds',
    MinecraftWorld.parse,
  );

  @override
  Future<MinecraftWorld> saveMinecraftWorld(MinecraftWorldDraft draft) {
    final session = _sessionCookie;
    return _enqueue(() async {
      if (session == null || !identical(_sessionCookie, session)) {
        throw _signedOut;
      }
      final (status, response) = await _request(
        'POST',
        '/api/games/servers',
        body: {
          'edition': draft.edition.name,
          'name': draft.name,
          'address': draft.host,
          if (draft.port != null) 'port': draft.port,
        },
        optionalEndpoint: true,
      );
      if (status == HttpStatus.unauthorized || status == HttpStatus.forbidden) {
        throw _signedOut;
      }
      final record = response['server'];
      final saved = record is MineCordRecord
          ? MinecraftWorld.parse(record)
          : null;
      if (status != HttpStatus.created ||
          saved == null ||
          !draft.matches(saved)) {
        throw const MineCordException(
          'Save wasn’t confirmed. Refresh worlds before retrying.',
        );
      }
      return saved;
    });
  }

  @override
  Future<List<String>> fetchMinecraftShareFriends() => _enqueue(() async {
    if (_sessionCookie == null) throw _signedOut;
    final records = _directoryFriends(await _ready());
    final names =
        records
            .where((row) => row['isFriend'] == true && row['isBot'] != true)
            .map((row) => row['username'])
            .whereType<String>()
            .where(_validShareFriend.hasMatch)
            .toSet()
            .toList()
          ..sort((a, b) => a.toLowerCase().compareTo(b.toLowerCase()));
    return List.unmodifiable(names);
  });

  static final _validShareFriend = RegExp(r'^[A-Za-z0-9_-]{3,24}$');

  @override
  Future<bool> shareMinecraftBookmark(MinecraftWorld world, String username) {
    final session = _sessionCookie;
    return _enqueue(() async {
      if (session == null || !identical(_sessionCookie, session)) {
        throw _signedOut;
      }
      final id = world.bookmarkId;
      if (id == null || !_validShareFriend.hasMatch(username)) {
        throw const MineCordException(
          'Choose a saved world and an accepted friend.',
        );
      }
      final (status, response) = await _request(
        'POST',
        '/api/games/servers/$id/share-bookmark',
        body: {'username': username},
        optionalEndpoint: true,
      );
      final existing = response['alreadyShared'];
      if (response['shared'] != true ||
          !((status == HttpStatus.ok && existing == true) ||
              (status == HttpStatus.created && existing == false))) {
        throw const MineCordException('Sharing was not confirmed.');
      }
      return existing == true;
    });
  }

  @override
  Future<List<MinecraftLinkedAccount>> fetchMinecraftAccounts() =>
      _readMinecraft(
        '/api/games/accounts',
        'accounts',
        MinecraftLinkedAccount.parse,
      );

  Future<List<T>> _readMinecraft<T extends Object>(
    String path,
    String key,
    T? Function(MineCordRecord) parse,
  ) => _enqueue(() async {
    if (_sessionCookie == null) throw _signedOut;
    final (status, response) = await _request(
      'GET',
      path,
      optionalEndpoint: true,
    );
    if (status == HttpStatus.notFound || status == HttpStatus.notImplemented) {
      throw const MineCordException(
        'This MineCord server does not support this feature yet.',
      );
    }
    if (status == HttpStatus.unauthorized || status == HttpStatus.forbidden) {
      throw const MineCordException('Sign in again to view this section.');
    }
    if (status != HttpStatus.ok) {
      throw const MineCordException(
        'This Minecraft section could not be loaded. Try refreshing.',
      );
    }
    return List<T>.unmodifiable(
      _records(response[key]).map(parse).whereType<T>(),
    );
  });

  static const _minecraftLinkApi = '/api/games/accounts/native-link';

  @override
  Future<bool> supportsMinecraftLink() => _enqueue(() async {
    if (_sessionCookie == null) return false;
    try {
      final (status, response) = await _request(
        'GET',
        _minecraftLinkApi,
        optionalEndpoint: true,
      );
      return status == HttpStatus.ok && response['available'] == true;
    } on MineCordException {
      return false;
    }
  });

  @override
  Future<Uri> prepareMinecraftLink(MinecraftEdition edition) =>
      _enqueue(() async {
        if (_sessionCookie == null) throw _signedOut;
        if (edition == MinecraftEdition.eaglercraft) {
          throw const MineCordException(
            'Choose Java or Bedrock for secure linking.',
          );
        }
        final (status, response) = await _request(
          'POST',
          _minecraftLinkApi,
          body: {'edition': edition.name},
          optionalEndpoint: true,
        );
        final ticket = response['ticket'];
        if (status != HttpStatus.created ||
            ticket is! String ||
            !RegExp(r'^[-_A-Za-z0-9]{43}$').hasMatch(ticket)) {
          throw const MineCordException(
            'Could not prepare secure Minecraft linking. Try again.',
          );
        }
        return _origin.replace(
          path: '/auth/minecraft/native-link',
          queryParameters: {'ticket': ticket},
        );
      });

  Future<MineCordRecord> fetchCompanion() => _companion('GET');

  Future<MineCordRecord> updateCompanion(MineCordRecord patch) =>
      _companion('PATCH', patch);

  Future<MineCordRecord> _companion(String method, [MineCordRecord? body]) =>
      _enqueue(() async {
        if (_sessionCookie == null) throw _signedOut;
        final (status, response) = await _request(
          method,
          '/api/companion/preferences',
          body: body,
        );
        if (status != HttpStatus.ok)
          _fail(response, 'Could not sync your companion.');
        return response;
      });

  Future<List<MineCordRecord>> fetchMissedCalls() => _enqueue(() async {
    if (_sessionCookie == null) throw _signedOut;
    final (status, body) = await _request('GET', '/api/calls/missed');
    if (status != HttpStatus.ok) _fail(body, 'Could not load missed calls.');
    return _records(body['calls']);
  });

  @override
  Future<List<CallFrame>> callIceServers() => _enqueue(() async {
    if (_sessionCookie == null) throw _signedOut;
    final (status, response) = await _request('GET', '/api/rtc-config');
    final servers = response['iceServers'];
    if (status != HttpStatus.ok || servers is! List || servers.length > 32) {
      throw const NativeCallException('Could not load call relay settings.');
    }
    final results = <CallFrame>[];
    final validUrl = RegExp(
      r'^(stuns?|turns?):[^\s@/#]{1,500}$',
      caseSensitive: false,
    );
    for (final row in servers) {
      if (row is! CallFrame) continue;
      final raw = row['urls'];
      final urls = switch (raw) {
        String url => [url],
        List urls when urls.length <= 20 => urls.whereType<String>().toList(),
        _ => <String>[],
      };
      final username = row['username'];
      final credential = row['credential'];
      final authenticated =
          username is String &&
          username.isNotEmpty &&
          username.length <= 512 &&
          credential is String &&
          credential.isNotEmpty &&
          credential.length <= 512;
      final safe = urls
          .where(
            (url) =>
                validUrl.hasMatch(url) &&
                (!url.toLowerCase().startsWith('turn') || authenticated),
          )
          .toList();
      if (safe.isNotEmpty) {
        results.add({
          'urls': safe,
          if (authenticated) 'username': username,
          if (authenticated) 'credential': credential,
        });
      }
    }
    return List.unmodifiable(results);
  });

  @override
  Future<CallFrame> startPrivateCall(String peer, NativeCallMedia media) =>
      _callRequest(
        {
          'type': 'call_start',
          'to': peer,
          'callType': 'private',
          'privateOnly': true,
          'mediaType': media.name,
        },
        (frame) =>
            frame['type'] == 'call_started' &&
            frame['invited'] is List &&
            (frame['invited'] as List).any(
              (name) =>
                  name is String && name.toLowerCase() == peer.toLowerCase(),
            ),
      );

  @override
  Future<CallFrame> acceptPrivateCall(String callId) => _callRequest({
    'type': 'call_accept',
    'callId': callId,
    'privateOnly': true,
  }, (frame) => frame['type'] == 'call_accepted' && frame['callId'] == callId);

  @override
  Future<CallFrame> startGroupCall(List<String> peers, NativeCallMedia media) =>
      _callRequest(
        {
          'type': 'call_start',
          'to': peers,
          'callType': 'group',
          'mediaType': media.name,
        },
        (frame) =>
            frame['type'] == 'call_started' &&
            frame['typeName'] == 'group' &&
            frame['invited'] is List &&
            (frame['invited'] as List).isNotEmpty &&
            (frame['invited'] as List).every(peers.contains),
        groupOnly: true,
      );

  @override
  Future<CallFrame> acceptGroupCall(String callId) => _callRequest(
    {'type': 'call_accept', 'callId': callId},
    (frame) =>
        frame['type'] == 'call_accepted' &&
        frame['typeName'] == 'group' &&
        frame['callId'] == callId,
    groupOnly: true,
  );

  Future<CallFrame> _callRequest(
    CallFrame frame,
    bool Function(CallFrame) matches, {
    bool groupOnly = false,
  }) => _enqueue(() async {
    try {
      if (groupOnly) {
        // Do not reconnect to accept an invitation from a previous socket, or
        // send a scoped group operation to an older deployment.
        if (!groupCallsSupported) {
          throw const NativeCallException(
            'Group calls are not available on this connection.',
          );
        }
      }
      return await _exchange(
        frame,
        matches,
        timeoutMessage: 'The call was not confirmed.',
      );
    } on MineCordException catch (error) {
      throw NativeCallException(error.message);
    }
  });

  @override
  Future<void> sendCallFrame(CallFrame frame) => _enqueue(() async {
    // Hanging up a call on a dead socket must not reopen a session.
    final socket = _socket;
    if (_sessionCookie == null ||
        socket == null ||
        socket.readyState != WebSocket.open)
      throw _unavailable;
    final allowed = {
      'call_decline',
      'call_end',
      'call_media',
      'call_signal',
      if (groupCallsSupported) 'call_leave',
    };
    if (!allowed.contains(frame['type'])) throw _protocol;
    socket.add(jsonEncode(frame));
  });

  late final multiplayer = NativeMultiplayer(
    events: events,
    fetchFriends: fetchFriends,
    exchange: (request, matches) => _enqueue(
      () => _exchange(
        request,
        matches,
        timeoutMessage:
            'The server did not confirm the game action. It was not retried.',
      ),
    ),
    leave: (gameId) => _enqueue(() async {
      final socket = _socket;
      if (!chatSocketReady || socket == null) throw _unavailable;
      socket.add(jsonEncode({'type': 'game_leave', 'gameId': gameId}));
    }),
  );

  late final onlineSnake = NativeOnlineSnake(
    events: events,
    fetchFriends: fetchFriends,
    supportsSync: () => chatSocketReady && _onlineSnakeSync,
    exchange: (request, matches) => _enqueue(
      () => _exchange(
        request,
        matches,
        timeoutMessage: 'The server did not confirm the Snake request.',
      ),
    ),
    send: (frame) async {
      final socket = _socket;
      if (!chatSocketReady || socket == null) throw _unavailable;
      // Real-time turns must not queue behind history or reopen an old match.
      socket.add(jsonEncode(frame));
    },
  );

  late final onlineFlappy = NativeOnlineFlappy(
    events: events,
    fetchFriends: fetchFriends,
    supportsSync: () => chatSocketReady && _onlineFlappySync,
    exchange: (request, matches) => _enqueue(
      () => _exchange(
        request,
        matches,
        timeoutMessage: 'The server did not confirm the Flappy request.',
      ),
    ),
    send: (frame) async {
      final socket = _socket;
      if (!chatSocketReady || socket == null) throw _unavailable;
      // Real-time turns must not queue behind history or reopen an old match.
      socket.add(jsonEncode(frame));
    },
  );

  late final onlinePaintball = NativeOnlinePaintball(
    events: events,
    fetchFriends: fetchFriends,
    supportsSync: () => chatSocketReady && _onlinePaintballSync,
    exchange: (request, matches) => _enqueue(
      () => _exchange(
        request,
        matches,
        timeoutMessage: 'The server did not confirm the Paintball request.',
      ),
    ),
    send: (frame) async {
      final socket = _socket;
      if (!chatSocketReady || socket == null) throw _unavailable;
      // Real-time turns must not queue behind history or reopen an old match.
      socket.add(jsonEncode(frame));
    },
  );

  late final onlineTicTacToe = NativeOnlineTicTacToe(
    events: events,
    fetchFriends: fetchFriends,
    supportsSync: () => chatSocketReady && _onlineTicTacToe,
    exchange: (request, matches) => _enqueue(
      () => _exchange(
        request,
        matches,
        timeoutMessage: 'The server did not confirm the Tic-tac-toe request.',
      ),
    ),
    send: (frame) async {
      final socket = _socket;
      if (!chatSocketReady || socket == null) throw _unavailable;
      // Real-time turns must not queue behind history or reopen an old match.
      socket.add(jsonEncode(frame));
    },
  );

  Future<void> markDirectRead(String peer) => _enqueue(() async {
    await _connect();
    final socket = _socket;
    if (socket == null) throw _unavailable;
    socket.add(jsonEncode({'type': 'dm_read', 'username': peer}));
  });

  void setAppVisible(bool visible) {
    _appVisible = visible;
    _sendAppVisibility();
  }

  void _sendAppVisibility() {
    final socket = _socket;
    final visible = _appVisible;
    if (_closed ||
        _sessionCookie == null ||
        visible == null ||
        _socketReadyAt == null ||
        socket == null ||
        socket.readyState != WebSocket.open ||
        _lastSentAppVisibility == visible) {
      return;
    }
    try {
      socket.add(jsonEncode({'type': 'app_visibility', 'visible': visible}));
      _lastSentAppVisibility = visible;
    } on StateError {
      // A socket close will reset the marker. Do not reconnect for presence.
    }
  }

  Future<void> _connect({bool background = false}) async {
    if (_socket?.readyState == WebSocket.open) return;
    if (!background) _reconnectAttempt = 0;
    _disconnect(keepRetryBudget: background);
    final session = _sessionCookie;
    if (session == null) throw _signedOut;
    final target = _origin.replace(path: '/');
    final address = target.replace(scheme: _loopback ? 'ws' : 'wss');
    // Uri.replace otherwise keeps the default port of the old scheme, both
    // protocols share their defaults; explicit fixture ports are preserved.
    var expired = false;
    WebSocket socket;
    try {
      socket =
          await WebSocket.connect(
                address.toString(),
                customClient: _SingleUpgradeClient(_http, target),
                headers: {
                  'origin': _origin.origin,
                  HttpHeaders.cookieHeader: 'mc_session=${session.value}',
                },
              )
              .then((connection) {
                if (expired || _closed) {
                  unawaited(connection.close());
                  throw _unavailable;
                }
                return connection;
              })
              .timeout(
                _timeout,
                onTimeout: () {
                  expired = true;
                  throw _unavailable;
                },
              );
    } on WebSocketException catch (error) {
      if (error.httpStatusCode == HttpStatus.unauthorized ||
          error.httpStatusCode == HttpStatus.forbidden) {
        _expireSession(session);
        throw _signedOut;
      }
      throw _unavailable;
    } on IOException {
      throw _unavailable;
    }
    _socket = socket;
    final ready = Completer<MineCordRecord>();
    _pending = ready;
    _accept = (response) => response['type'] == 'ready';
    socket.pingInterval = const Duration(seconds: 25);
    socket.listen(
      (event) {
        if (_socket != socket || event is! String) return;
        try {
          final response = jsonDecode(event);
          if (response is! MineCordRecord) return;
          if (response['type'] == 'ready' ||
              response['type'] == 'messaging_privacy_updated') {
            final privacy = response['messagingPrivacy'];
            if (privacy is MineCordRecord) {
              try {
                _acceptPrivacy(privacy);
              } on FormatException {
                // A malformed snapshot cannot overwrite a confirmed setting.
              }
            }
          }
          if (response['type'] == 'ready') {
            _messageReporting = response['messageReporting'] == true;
            _groupReporting = response['groupMessageReporting'] == true;
            _userReporting = response['userReporting'] == true;
            _serverReporting = response['serverReporting'] == true;
            _reviewReports = response['messageReview'] == true;
            _canRevokeSiblingSessions = response['revokeOtherSessions'] == true;
            final me = response['me'];
            reportingUsername = me is MineCordRecord && me['username'] is String
                ? me['username'] as String
                : null;
            _callLeaveSupported = response['callLeaveSupported'] == true;
            _onlineSnakeSync = response['onlineSnakeSync'] == true;
            _onlineFlappySync = response['onlineFlappySync'] == true;
            _onlinePaintballSync = response['onlinePaintballSync'] == true;
            _onlineTicTacToe = response['onlineTicTacToe'] == true;
            if (_onlineTicTacToe)
              socket.add(jsonEncode({'type': 'tic_tac_toe_ready'}));
          }
          if (!_events.isClosed &&
              (_callTypes.contains(response['type']) ||
                  const {
                    'ready',
                    'dm',
                    'dm_unread',
                    'message_deleted',
                    'server_timeout_updated',
                    'activity_update',
                    'friend_status',
                    'profile_ping',
                    'group_dm_created',
                    'group_dm_updated',
                    'group_dm_left',
                    'group_dm_message',
                    'group_dm_unread',
                    'game_invite',
                    'game_state',
                    'game_invite_declined',
                    'game_leave',
                    'snake_unavailable',
                    'flappy_unavailable',
                    'paintball_unavailable',
                    'tic_tac_toe_unavailable',
                    'tic_tac_toe_peer_connection',
                    'quest_reward',
                    'message',
                  }.contains(response['type']))) {
            _events.add(response);
          }
          final pending = _pending;
          if (pending == null || pending.isCompleted) return;
          if ((_acceptUntaggedErrors &&
                  response['type'] == 'error' &&
                  !response.containsKey('code')) ||
              _accept!(response)) {
            pending.complete(response);
          }
        } on FormatException {
          // Ignore invalid unsolicited frames.
        }
      },
      onDone: () {
        if (_socket != socket) return;
        if (socket.closeCode == 1008 &&
            const {
              'Sign in required.',
              'Session signed out on another device.',
            }.contains(socket.closeReason)) {
          _expireSession(session);
        } else {
          _disconnect(retry: true);
        }
      },
      onError: (Object _) {
        if (_socket == socket) _disconnect(retry: true);
      },
    );
    try {
      await ready.future.timeout(_timeout);
      if (_socket != socket) throw _unavailable;
      _socketReadyAt = DateTime.now();
      _sendAppVisibility();
      if (_onlineTicTacToe && !_events.isClosed) {
        _events.add({'type': 'tic_tac_toe_transport_ready'});
      }
      if (background && !_events.isClosed) {
        _events.add({'type': 'chat_transport_reconnected'});
      }
    } on TimeoutException {
      _disconnect(retry: true);
      throw _unavailable;
    } finally {
      if (_pending == ready) {
        _pending = null;
        _accept = null;
        _acceptUntaggedErrors = false;
      }
    }
  }

  Future<MineCordRecord> _exchange(
    MineCordRecord outgoing,
    bool Function(MineCordRecord) matches, {
    String timeoutMessage = 'MineCord did not respond. Try again.',
    bool acceptUntaggedErrors = true,
  }) async {
    await _connect();
    final pending = Completer<MineCordRecord>();
    _pending = pending;
    _accept = matches;
    _acceptUntaggedErrors = acceptUntaggedErrors;
    try {
      _socket!.add(jsonEncode(outgoing));
      final response = await pending.future.timeout(_timeout);
      if (response['type'] == 'error')
        _fail(response, 'MineCord rejected the request.');
      return response;
    } on TimeoutException {
      // History replies are not tagged with unique request IDs. Never let
      // a delayed reply on this socket satisfy the next request.
      _disconnect(retry: true);
      throw MineCordException(timeoutMessage);
    } finally {
      if (_pending == pending) {
        _pending = null;
        _accept = null;
        _acceptUntaggedErrors = false;
      }
    }
  }

  Future<MineCordRecord> _ready() =>
      _exchange({'type': 'hello'}, (response) => response['type'] == 'ready');

  Future<({List<MineCordRecord> friends, List<MineCordRecord> servers})>
  fetchDirectory() => _enqueue(() async {
    final ready = await _ready();
    return (
      friends: _directoryFriends(ready),
      servers: _records(ready['servers']),
    );
  });

  @override
  Future<List<MineCordRecord>> fetchFriends() =>
      _enqueue(() async => _directoryFriends(await _ready()));

  List<MineCordRecord> _directoryFriends(MineCordRecord ready) {
    final members = _record(ready['members']);
    final accepted = _strings(ready['friends']).toSet();
    final names = {...accepted, ..._strings(ready['dmPeers'])};
    return List.unmodifiable(
      names.map((name) {
        final profile = members[name];
        return <String, dynamic>{
          if (profile is MineCordRecord) ...profile,
          'username': name,
          'displayName':
              profile is MineCordRecord && profile['displayName'] is String
              ? profile['displayName']
              : name,
          'isFriend': accepted.contains(name),
        };
      }),
    );
  }

  @override
  Future<List<MineCordRecord>> fetchServers() =>
      _enqueue(() async => _records((await _ready())['servers']));

  @override
  Future<List<MineCordRecord>> fetchDirectMessages(String peerId) => _enqueue(
    () async {
      final response = await _exchange(
        {'type': 'dm_history', 'username': peerId},
        (event) =>
            event['type'] == 'dm_history' &&
            event['username'] is String &&
            (event['username'] as String).toLowerCase() == peerId.toLowerCase(),
      );
      return _records(response['messages']);
    },
  );

  @override
  Future<List<MineCordRecord>> fetchChannelMessages(
    String serverId,
    String channelId,
  ) => _enqueue(() async {
    final scope = '$serverId:$channelId';
    final response = await _exchange({
      'type': 'history',
      'scope': scope,
    }, (event) => event['type'] == 'history' && event['scope'] == scope);
    return _records(response['messages']);
  });

  Future<MineCordRecord?> _sendMessage(
    MineCordRecord outgoing,
    String text,
  ) async {
    if (text.trim().isEmpty || text.length > 2000) {
      throw const MineCordException(
        'Enter a message of up to 2,000 characters.',
      );
    }
    final id = (++_nextMessage).toString();
    final response = await _exchange(
      {
        ...outgoing,
        'text': text,
        'clientMessageId': id,
        'includeSavedItem': true,
      },
      (event) =>
          event['type'] == 'message_send_result' &&
          event['clientMessageId'] == id,
      timeoutMessage:
          'Delivery is unconfirmed. Refresh this chat before retrying.',
      acceptUntaggedErrors: false,
    );
    if (response['ok'] != true)
      _fail(response, 'MineCord could not save the message.');
    // Older servers still acknowledge persistence, but omit the stored row.
    final item = response['savedItem'];
    if (item case {
      'id': final String id,
      'from': final String from,
      'text': final String text,
      'at': int _,
    } when id.isNotEmpty && from.isNotEmpty && text.isNotEmpty) {
      if (outgoing['type'] == 'dm' &&
          (item is! MineCordRecord ||
              item['to'] is! String ||
              (item['to'] as String).toLowerCase() !=
                  (outgoing['to'] as String).toLowerCase())) {
        return null;
      }
      if (item is MineCordRecord) return item;
    }
    return null;
  }

  @override
  Future<MineCordRecord?> sendDirectMessage(String peerId, String text) =>
      _enqueue(() => _sendMessage({'type': 'dm', 'to': peerId}, text));

  @override
  Future<MineCordRecord?> sendChannelMessage(
    String serverId,
    String channelId,
    String text,
  ) => _enqueue(
    () => _sendMessage({
      'type': 'message',
      'scope': '$serverId:$channelId',
    }, text),
  );

  void _scheduleReconnect() {
    final expectedSession = _sessionCookie;
    if (_closed ||
        expectedSession == null ||
        _reconnectTimer != null ||
        _reconnectAttempt >= _reconnectDelays.length) {
      return;
    }
    final delay = _reconnectDelays[_reconnectAttempt++];
    _reconnectTimer = Timer(delay, () {
      _reconnectTimer = null;
      unawaited(
        _enqueue(() async {
          if (!identical(_sessionCookie, expectedSession)) return;
          try {
            // Only re-open the authenticated event connection. Never retry a
            // send, refresh a failed request, or rejoin a call or conversation.
            await _connect(background: true);
          } on MineCordException {
            if (identical(_sessionCookie, expectedSession)) {
              _scheduleReconnect();
            }
          }
        }).catchError((Object _) {}),
      );
    });
  }

  void _disconnect({bool retry = false, bool keepRetryBudget = false}) {
    _messageReporting = _groupReporting = _userReporting = _serverReporting =
        _reviewReports = false;
    reportingUsername = null;
    _canRevokeSiblingSessions = false;
    if (!retry && !keepRetryBudget) _contactPrivacy = null;
    _reconnectTimer?.cancel();
    _reconnectTimer = null;
    final socket = _socket;
    final readyAt = _socketReadyAt;
    _socketReadyAt = null;
    _lastSentAppVisibility = null;
    _socket = null;
    if ((!retry && !keepRetryBudget) ||
        (readyAt != null &&
            DateTime.now().difference(readyAt) > const Duration(minutes: 1))) {
      _reconnectAttempt = 0;
    }
    _callLeaveSupported = false;
    final pending = _pending;
    // Set state synchronously before closing so stale socket callbacks are ignored.
    _pending = null;
    _accept = null;
    _acceptUntaggedErrors = false;
    if (pending != null && !pending.isCompleted) {
      pending.completeError(
        const MineCordException(
          'MineCord disconnected. Refresh the conversation before retrying.',
        ),
      );
    }
    if (socket != null) {
      if (!_closed && !_events.isClosed) {
        _events.add({'type': 'call_transport_disconnected'});
      }
      unawaited(socket.close());
    }
    if (retry) _scheduleReconnect();
  }

  @override
  void close() {
    _closed = true;
    _sessionCookie = null;
    _disconnect();
    _http.close(force: true);
    unawaited(_events.close());
    unawaited(_contactPrivacyChanges.close());
  }
}

/// dart:io's WebSocket handshake normally allows HTTP redirects. Pin it to
/// the same service root and disable redirect following before cookies attach.
final class _SingleUpgradeClient implements HttpClient {
  _SingleUpgradeClient(this.client, this.target);
  final HttpClient client;
  final Uri target;

  @override
  Future<HttpClientRequest> openUrl(String method, Uri url) async {
    if (method != 'GET' ||
        url.scheme != target.scheme ||
        url.host != target.host ||
        url.port != target.port ||
        url.path != target.path ||
        url.userInfo.isNotEmpty ||
        url.query.isNotEmpty ||
        url.fragment.isNotEmpty) {
      throw HttpMineCordApi._protocol;
    }
    // dart:io reconstructs the handshake URL with empty query/fragment
    // markers, so use our exact validated target for the HTTP request.
    final request = await client.openUrl(method, target);
    request.followRedirects = false;
    return request;
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
