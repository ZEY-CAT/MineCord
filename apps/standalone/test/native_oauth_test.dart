import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/native_oauth.dart';

const _state = 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE';
const _verifier = 'AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI';
const _challenge = 'bB1ju9q0N8VDaMu9iIaohqea2XcpfiZe6_H19fAVM7k';
const _code = 'AwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwM';
const _complete = 'minecord://oauth/complete?state=$_state&code=$_code';

class _Fixture {
  _Fixture({NativeOAuthClient client = NativeOAuthClient.legacy}) {
    flow = NativeOAuthHandoff<String>(
      client: client,
      randomForTest: (size) => List.filled(size, ++seed),
      clockForTest: () => time,
      sha256Digest: (bytes) async {
        final verifier = ascii.decode(bytes);
        final known = {
          _verifier: _challenge,
          'BAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQ':
              'T2o7tabHLReFa-FfYudH74jfgTnww4QRyFARZMHBvdg',
        };
        final digest = known[verifier];
        if (digest == null) throw StateError('Unexpected digest fixture.');
        return base64Url.decode('$digest=');
      },
      openBrowser: (uri) async {
        launches.add(uri);
        if (launchFails) throw StateError('private launcher diagnostics');
      },
      exchange: (request) async {
        exchanges.add(request.toJson());
        if (transferFailure != null) throw transferFailure!;
        return pendingExchange == null
            ? 'Test account'
            : await pendingExchange!.future;
      },
    );
  }

  int seed = 0;
  bool launchFails = false;
  DateTime time = DateTime.utc(2026, 12, 5, 20);
  NativeOAuthExchangeFailure? transferFailure;
  Completer<String>? pendingExchange;
  final launches = <Uri>[];
  final exchanges = <Map<String, dynamic>>[];
  late final NativeOAuthHandoff<String> flow;
}

void main() {
  test('standalone copy mode does not open; ignores legacy return', () async {
    final fixture = _Fixture(client: NativeOAuthClient.standalone);
    final start = await fixture.flow.begin(
      NativeOAuthProvider.google,
      open: false,
    );
    expect(start?.queryParameters['native_client'], 'standalone');
    expect(fixture.launches, isEmpty);
    expect(start?.queryParameters.containsValue(_verifier), false);
    expect(
      (await fixture.flow.handleCallback(_complete)).status,
      NativeOAuthCallbackStatus.ignored,
    );
    final uri = _complete.replaceFirst(
      'minecord:',
      'com.onrender.minecord-8vg2:',
    );
    expect(
      (await fixture.flow.handleCallback(uri)).status,
      NativeOAuthCallbackStatus.signedIn,
    );
    expect(fixture.exchanges, hasLength(1));
  });

  test(
    'launches only fixed HTTPS sign-in and sends S256, not the verifier',
    () async {
      for (final provider in NativeOAuthProvider.values) {
        final fixture = _Fixture();
        await fixture.flow.begin(provider);
        final uri = fixture.launches.single;
        expect(uri.scheme, 'https');
        expect(uri.host, 'minecord-8vg2.onrender.com');
        expect(uri.path, '/auth/${provider.name}');
        expect(uri.queryParameters, {
          'native': '1',
          'client_state': _state,
          'code_challenge': _challenge,
        });
        expect(uri.toString(), isNot(contains(_verifier)));
        expect(NativeOAuthExchangeRequest.path, '/api/auth/native/exchange');
      }
    },
  );

  test(
    'rejects mismatched routes, malformed links, and mismatched state',
    () async {
      final fixture = _Fixture();
      await fixture.flow.begin(NativeOAuthProvider.microsoft);
      for (final link in [
        'https://oauth/complete?state=$_state&code=$_code',
        'minecord://oauth.example/complete?state=$_state&code=$_code',
        'minecord://oauth:443/complete?state=$_state&code=$_code',
        'minecord://user@oauth/complete?state=$_state&code=$_code',
        'minecord://oauth/return?state=$_state&code=$_code',
        'minecord://oauth/%63omplete?state=$_state&code=$_code',
        'minecord://oauth/complete?state=$_state&code=$_code#fragment',
        'minecord://oauth/complete?state=random&code=$_code',
        'minecord://oauth/complete?state=$_state&code=$_code&code=$_code',
        'minecord://oauth/complete?state=$_state&code=bad',
        'minecord://oauth/complete?state=$_state&code=%FF',
      ]) {
        expect(
          (await fixture.flow.handleCallback(link)).status,
          NativeOAuthCallbackStatus.ignored,
          reason: link,
        );
      }
      expect(fixture.exchanges, isEmpty);
      final valid = await fixture.flow.handleCallback(_complete);
      expect(valid.status, NativeOAuthCallbackStatus.signedIn);
      expect(valid.account, 'Test account');
      expect(fixture.exchanges.single, {
        'code': _code,
        'state': _state,
        'verifier': _verifier,
      });
    },
  );

  test(
    'accepts a correlated callback once even while exchange is in flight',
    () async {
      final fixture = _Fixture()..pendingExchange = Completer<String>();
      await fixture.flow.begin(NativeOAuthProvider.google);
      final completion = fixture.flow.handleCallback(_complete);
      expect(fixture.flow.isExchanging, isTrue);
      expect(fixture.flow.cancelPending(), isFalse);
      await expectLater(
        fixture.flow.begin(NativeOAuthProvider.github),
        throwsA(isA<NativeOAuthStartException>()),
      );
      expect(
        (await fixture.flow.handleCallback(_complete)).status,
        NativeOAuthCallbackStatus.ignored,
      );
      fixture.pendingExchange!.complete('Fixture session');
      expect((await completion).account, 'Fixture session');
      expect(
        (await fixture.flow.handleCallback(_complete)).status,
        NativeOAuthCallbackStatus.ignored,
      );
      expect(fixture.exchanges, hasLength(1));
    },
  );

  test(
    'expiry and clock rollback both discard pending authorization',
    () async {
      for (final delta in [
        const Duration(minutes: 10),
        const Duration(seconds: -1),
      ]) {
        final fixture = _Fixture();
        await fixture.flow.begin(NativeOAuthProvider.google);
        fixture.time = fixture.time.add(delta);
        expect(
          (await fixture.flow.handleCallback(_complete)).status,
          NativeOAuthCallbackStatus.ignored,
        );
        expect(fixture.flow.hasPendingSignIn, isFalse);
        expect(fixture.exchanges, isEmpty);
      }
    },
  );

  test(
    'provider error link consumes its state and cannot be replayed',
    () async {
      final fixture = _Fixture();
      await fixture.flow.begin(NativeOAuthProvider.microsoft);
      final value = await fixture.flow.handleCallback(
        'minecord://oauth/error?error=cancelled&state=$_state',
      );
      expect(value.status, NativeOAuthCallbackStatus.cancelled);
      expect(
        (await fixture.flow.handleCallback(_complete)).status,
        NativeOAuthCallbackStatus.ignored,
      );
      expect(fixture.exchanges, isEmpty);
    },
  );

  test(
    'transport failure consumes callback without leaking diagnostics',
    () async {
      final fixture = _Fixture()
        ..transferFailure = NativeOAuthExchangeFailure.expired;
      await fixture.flow.begin(NativeOAuthProvider.microsoft);
      final failed = await fixture.flow.handleCallback(_complete);
      expect(failed.status, NativeOAuthCallbackStatus.expired);
      expect(failed.account, isNull);
      expect(
        (await fixture.flow.handleCallback(_complete)).status,
        NativeOAuthCallbackStatus.ignored,
      );
      expect(fixture.exchanges, hasLength(1));
    },
  );

  test(
    'failed launch clears pending state and retry has independent state',
    () async {
      final fixture = _Fixture()..launchFails = true;
      await expectLater(
        fixture.flow.begin(NativeOAuthProvider.google),
        throwsA(
          isA<NativeOAuthStartException>().having(
            (error) => error.toString(),
            'safe message',
            'Could not open the browser.',
          ),
        ),
      );
      expect(fixture.flow.hasPendingSignIn, isFalse);
      fixture.launchFails = false;
      await fixture.flow.begin(NativeOAuthProvider.google);
      expect(
        fixture.launches.last.queryParameters['client_state'],
        isNot(_state),
      );
      expect(
        (await fixture.flow.handleCallback(_complete)).status,
        NativeOAuthCallbackStatus.ignored,
      );
      expect(fixture.flow.cancelPending(), isTrue);
      expect(fixture.flow.hasPendingSignIn, isFalse);
    },
  );
}
