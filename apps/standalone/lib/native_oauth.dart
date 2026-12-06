import 'dart:async';
import 'dart:convert';
import 'dart:math';

enum NativeOAuthProvider { google, microsoft, github }

enum NativeOAuthClient {
  legacy('minecord'),
  standalone('com.onrender.minecord-8vg2');

  const NativeOAuthClient(this.scheme);
  final String scheme;
}

enum NativeOAuthStartFailure { busy, preparing, openingBrowser }

final class NativeOAuthStartException implements Exception {
  const NativeOAuthStartException(this.reason);

  final NativeOAuthStartFailure reason;

  @override
  String toString() => switch (reason) {
    NativeOAuthStartFailure.busy => 'A secure sign-in is already in progress.',
    NativeOAuthStartFailure.preparing => 'Could not prepare secure sign-in.',
    NativeOAuthStartFailure.openingBrowser => 'Could not open the browser.',
  };
}

enum NativeOAuthCallbackStatus {
  ignored,
  signedIn,
  cancelled,
  providerFailed,
  accountBanned,
  invalidResponse,
  expired,
  exchangeFailed,
}

final class NativeOAuthCallbackResult<T extends Object> {
  const NativeOAuthCallbackResult._(this.status, [this.account]);

  final NativeOAuthCallbackStatus status;
  final T? account;
}

/// Failure reported by the app's trusted, fixed-origin exchange transport.
enum NativeOAuthExchangeFailure implements Exception { expired, banned, failed }

/// Give this only to the existing authenticated-session transport. Do not log
/// the object, the callback, or its JSON; the code and verifier are secrets.
final class NativeOAuthExchangeRequest {
  const NativeOAuthExchangeRequest._(this._code, this._state, this._verifier);

  static const path = '/api/auth/native/exchange';

  final String _code;
  final String _state;
  final String _verifier;

  Map<String, dynamic> toJson() => {
    'code': _code,
    'state': _state,
    'verifier': _verifier,
  };
}

typedef NativeOAuthBrowser = Future<void> Function(Uri authorizationUrl);
typedef NativeOAuthExchange<T extends Object> =
    Future<T> Function(NativeOAuthExchangeRequest request);
typedef NativeOAuthDigest = FutureOr<List<int>> Function(List<int> asciiBytes);
typedef NativeOAuthRandom = List<int> Function(int length);

/// Runs the existing MineCord native OAuth protocol with its S256 PKCE
/// handoff. Instantiate once for a sign-in screen and forward OS link events
/// to [handleCallback]. Platform registration and browser launch are separate
/// concerns. A process restart intentionally loses pending state rather than
/// sharing or storing a verifier on disk.
final class NativeOAuthHandoff<T extends Object> {
  NativeOAuthHandoff({
    required NativeOAuthBrowser openBrowser,
    required NativeOAuthExchange<T> exchange,
    required NativeOAuthDigest sha256Digest,
    this.client = NativeOAuthClient.legacy,
    NativeOAuthRandom? randomForTest,
    DateTime Function()? clockForTest,
  }) : _openBrowser = openBrowser,
       _exchange = exchange,
       _sha256Digest = sha256Digest,
       _random = randomForTest ?? _secureBytes,
       _clock = clockForTest ?? DateTime.now;

  static const _origin = 'minecord-8vg2.onrender.com';
  static const _maxAge = Duration(minutes: 10);
  static final _secretShape = RegExp(r'^[A-Za-z0-9_-]{43}$');
  final NativeOAuthClient client;
  late final RegExp _callbackShape = RegExp(
    '^${RegExp.escape(client.scheme)}://oauth/(complete|error)\\?',
  );
  final NativeOAuthBrowser _openBrowser;
  final NativeOAuthExchange<T> _exchange;
  final NativeOAuthDigest _sha256Digest;
  final NativeOAuthRandom _random;
  final DateTime Function() _clock;
  _Pending? _pending;
  Object? _preparing;
  bool _exchanging = false;

  static List<int> _secureBytes(int length) {
    final source = Random.secure();
    return List<int>.generate(length, (_) => source.nextInt(256));
  }

  static String _base64Url32(List<int> bytes) {
    if (bytes.length != 32 || bytes.any((byte) => byte < 0 || byte > 255)) {
      throw const NativeOAuthStartException(NativeOAuthStartFailure.preparing);
    }
    return base64Url.encode(bytes).replaceAll('=', '');
  }

  static bool _sameState(String candidate, String expected) {
    if (candidate.length != expected.length) return false;
    var diff = 0;
    for (var i = 0; i < expected.length; i++) {
      diff |= candidate.codeUnitAt(i) ^ expected.codeUnitAt(i);
    }
    return diff == 0;
  }

  _Pending? _activePending() {
    final pending = _pending;
    if (pending == null) return null;
    final age = _clock().difference(pending.createdAt);
    if (age.isNegative || age >= _maxAge) {
      _pending = null;
      return null;
    }
    return pending;
  }

  /// True while the callback is being exchanged for a session. Do not start
  /// another authentication method or dispose of its transport while true.
  bool get isExchanging => _exchanging;

  bool get hasPendingSignIn => _preparing != null || _activePending() != null;

  /// Abandon the browser attempt before exchange. An accepted callback is
  /// committed to one exchange; cancelling then cannot undo a server session.
  bool cancelPending() {
    if (_exchanging) return false;
    _preparing = null;
    _pending = null;
    return true;
  }

  Future<Uri?> begin(NativeOAuthProvider provider, {bool open = true}) async {
    if (hasPendingSignIn || _exchanging) {
      throw const NativeOAuthStartException(NativeOAuthStartFailure.busy);
    }
    final preparation = Object();
    _preparing = preparation;
    late final _Pending attempt;
    late final String challenge;
    try {
      final state = _base64Url32(_random(32));
      final verifier = _base64Url32(_random(32));
      if (_sameState(state, verifier)) {
        throw const NativeOAuthStartException(
          NativeOAuthStartFailure.preparing,
        );
      }
      challenge = _base64Url32(
        await _sha256Digest(List<int>.unmodifiable(ascii.encode(verifier))),
      );
      if (!identical(_preparing, preparation)) return null;
      attempt = _Pending(state, verifier, _clock());
      _pending = attempt;
    } catch (_) {
      if (identical(_preparing, preparation)) {
        throw const NativeOAuthStartException(
          NativeOAuthStartFailure.preparing,
        );
      }
      return null;
    } finally {
      if (identical(_preparing, preparation)) _preparing = null;
    }

    final url = Uri.https(_origin, '/auth/${provider.name}', {
      'native': '1',
      if (client == NativeOAuthClient.standalone) 'native_client': 'standalone',
      'client_state': attempt.state,
      'code_challenge': challenge,
    });
    if (!open) return url;
    try {
      await _openBrowser(url);
    } catch (_) {
      if (identical(_pending, attempt)) {
        _pending = null;
        throw const NativeOAuthStartException(
          NativeOAuthStartFailure.openingBrowser,
        );
      }
      // Do not show launch errors for an attempt already cancelled or accepted.
    }
    return identical(_pending, attempt) ? url : null;
  }

  /// Only processes exact registered MineCord links. Malformed, unrelated,
  /// expired, or duplicate link deliveries never run an exchange.
  Future<NativeOAuthCallbackResult<T>> handleCallback(String rawLink) async {
    final pending = _activePending();
    final ignored = NativeOAuthCallbackResult<T>._(
      NativeOAuthCallbackStatus.ignored,
    );
    if (pending == null ||
        _exchanging ||
        rawLink.length > 2048 ||
        !_callbackShape.hasMatch(rawLink)) {
      return ignored;
    }
    final link = Uri.tryParse(rawLink);
    if (link == null ||
        link.scheme != client.scheme ||
        link.authority != 'oauth' ||
        link.hasFragment) {
      return ignored;
    }
    final resultField = switch (link.path) {
      '/complete' => 'code',
      '/error' => 'error',
      _ => null,
    };
    if (resultField == null) return ignored;
    Map<String, List<String>> fields;
    try {
      fields = link.queryParametersAll;
    } on FormatException {
      return ignored;
    } on ArgumentError {
      return ignored;
    }
    final state = fields['state'];
    final result = fields[resultField];
    if (fields.length != 2 ||
        state?.length != 1 ||
        result?.length != 1 ||
        !_sameState(state!.single, pending.state)) {
      return ignored;
    }
    final value = result!.single;
    if (resultField == 'code' && !_secretShape.hasMatch(value)) return ignored;

    // Consume before awaiting any transport work to reject simultaneous and
    // replayed deep links, whether the exchange succeeds or fails.
    _pending = null;
    if (resultField == 'error') {
      return NativeOAuthCallbackResult<T>._(switch (value) {
        'cancelled' => NativeOAuthCallbackStatus.cancelled,
        'account_banned' => NativeOAuthCallbackStatus.accountBanned,
        'invalid_response' => NativeOAuthCallbackStatus.invalidResponse,
        'expired' => NativeOAuthCallbackStatus.expired,
        _ => NativeOAuthCallbackStatus.providerFailed,
      });
    }
    _exchanging = true;
    try {
      final account = await _exchange(
        NativeOAuthExchangeRequest._(value, pending.state, pending.verifier),
      );
      return NativeOAuthCallbackResult<T>._(
        NativeOAuthCallbackStatus.signedIn,
        account,
      );
    } on NativeOAuthExchangeFailure catch (error) {
      return NativeOAuthCallbackResult<T>._(switch (error) {
        NativeOAuthExchangeFailure.expired => NativeOAuthCallbackStatus.expired,
        NativeOAuthExchangeFailure.banned =>
          NativeOAuthCallbackStatus.accountBanned,
        NativeOAuthExchangeFailure.failed =>
          NativeOAuthCallbackStatus.exchangeFailed,
      });
    } catch (_) {
      return NativeOAuthCallbackResult<T>._(
        NativeOAuthCallbackStatus.exchangeFailed,
      );
    } finally {
      _exchanging = false;
    }
  }
}

final class _Pending {
  const _Pending(this.state, this.verifier, this.createdAt);

  final String state;
  final String verifier;
  final DateTime createdAt;
}
