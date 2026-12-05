import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/messaging_privacy.dart';
import 'package:minecord_standalone/messaging_privacy_screen.dart';

class _Fixture implements MessagingPrivacyApi {
  MessagingPrivacy settings = const MessagingPrivacy(
    disableNonFriendDMs: false,
    disableIncomingFriendRequests: false,
  );
  final updates = <Map<String, dynamic>>[];
  bool failLoad = false;
  Completer<MessagingPrivacy>? pending;

  @override
  Future<MessagingPrivacy> fetchMessagingPrivacy() async {
    if (failLoad) throw StateError('fixture offline');
    return settings;
  }

  @override
  Future<MessagingPrivacy> updateMessagingPrivacy(
    MessagingPrivacyPatch patch,
  ) async {
    final json = patch.toJson();
    updates.add(json);
    final delayed = pending;
    if (delayed != null) {
      return settings = await delayed.future;
    }
    return settings = MessagingPrivacy.fromJson({
      'allowSharedServerDMs': !settings.disableNonFriendDMs,
      'disableIncomingFriendRequests': settings.disableIncomingFriendRequests,
      ...json,
    });
  }
}

const _dmTitle = 'Disable DMs from non-friends';
const _requestsTitle = 'Disable incoming friend requests';

Finder _toggle(String title) =>
    find.ancestor(of: find.text(title), matching: find.byType(SwitchListTile));

SwitchListTile _value(WidgetTester tester, String title) =>
    tester.widget<SwitchListTile>(_toggle(title));

Future<void> _show(WidgetTester tester, _Fixture fixture) async {
  await tester.binding.setSurfaceSize(const Size(390, 800));
  addTearDown(() => tester.binding.setSurfaceSize(null));
  await tester.pumpWidget(
    MaterialApp(home: MessagingPrivacyScreen(api: fixture)),
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('phone loads and saves both switches independently', (
    tester,
  ) async {
    final fixture = _Fixture();
    await _show(tester, fixture);
    expect(_value(tester, _dmTitle).value, isFalse);
    expect(_value(tester, _requestsTitle).value, isFalse);
    await tester.tap(find.text(_dmTitle));
    await tester.pumpAndSettle();
    expect(fixture.updates, [
      {'allowSharedServerDMs': false},
    ]);
    expect(_value(tester, _dmTitle).value, isTrue);
    expect(_value(tester, _requestsTitle).value, isFalse);
    await tester.tap(find.text(_requestsTitle));
    await tester.pumpAndSettle();
    expect(fixture.updates.last, {'disableIncomingFriendRequests': true});
    expect(_value(tester, _dmTitle).value, isTrue);
    expect(_value(tester, _requestsTitle).value, isTrue);
  });

  testWidgets(
    'waits for server confirmation; errors leave the old values visible',
    (tester) async {
      final fixture = _Fixture()..pending = Completer<MessagingPrivacy>();
      await _show(tester, fixture);
      await tester.tap(find.text(_dmTitle));
      await tester.pump();
      expect(_value(tester, _dmTitle).value, isFalse);
      expect(_value(tester, _dmTitle).onChanged, isNull);
      expect(_value(tester, _requestsTitle).onChanged, isNull);
      fixture.pending!.completeError(StateError('fixture write failure'));
      await tester.pumpAndSettle();
      expect(
        find.text('Could not confirm this change. Refresh to check.'),
        findsOneWidget,
      );
      expect(_value(tester, _dmTitle).value, isFalse);
      expect(_value(tester, _requestsTitle).value, isFalse);
      expect(_value(tester, _dmTitle).onChanged, isNotNull);
    },
  );

  testWidgets('failed load does not invent a preference and allows retry', (
    tester,
  ) async {
    final fixture = _Fixture()..failLoad = true;
    await _show(tester, fixture);
    expect(find.text(_dmTitle), findsNothing);
    expect(find.text(_requestsTitle), findsNothing);
    fixture.failLoad = false;
    fixture.settings = const MessagingPrivacy(
      disableNonFriendDMs: true,
      disableIncomingFriendRequests: false,
    );
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();
    expect(_value(tester, _dmTitle).value, isTrue);
    expect(_value(tester, _requestsTitle).value, isFalse);
  });
}
