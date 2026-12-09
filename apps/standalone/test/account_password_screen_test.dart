import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/account_password_screen.dart';
import 'package:minecord_standalone/minecord_api.dart';

class FixturePasswordApi implements AccountPasswordApi {
  final done = Completer<void>();
  final calls = <(String, String)>[];

  @override
  Future<void> changePassword(String currentPassword, String newPassword) {
    calls.add((currentPassword, newPassword));
    return done.future;
  }
}

void main() {
  testWidgets('requires a matching replacement and waits for the server', (
    tester,
  ) async {
    final api = FixturePasswordApi();
    await tester.pumpWidget(MaterialApp(home: AccountPasswordScreen(api: api)));
    final fields = find.byType(TextField);
    for (var i = 0; i < 3; i++) {
      expect(tester.widget<TextField>(fields.at(i)).obscureText, isTrue);
    }
    await tester.enterText(fields.at(0), 'fixture-password');
    await tester.enterText(fields.at(1), 'replacement-only');
    await tester.enterText(fields.at(2), 'different-password');
    final submit = find.widgetWithText(FilledButton, 'Change password');
    await tester.tap(submit);
    await tester.pump();
    expect(api.calls, isEmpty);
    expect(find.text('The new passwords don’t match.'), findsOneWidget);
    await tester.enterText(fields.at(2), 'replacement-only');
    await tester.tap(submit);
    await tester.pump();
    expect(api.calls, [('fixture-password', 'replacement-only')]);
    expect(find.text('Changing password…'), findsOneWidget);
    expect(find.textContaining('Password changed.'), findsNothing);
    api.done.complete();
    await tester.pumpAndSettle();
    expect(find.textContaining('Password changed.'), findsOneWidget);
    for (var i = 0; i < 3; i++) {
      expect(tester.widget<TextField>(fields.at(i)).controller!.text, isEmpty);
    }
  });
}
