import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/account_onboarding.dart';
import 'package:minecord_standalone/minecord_api.dart';

final class _OnboardingApi implements AccountOnboardingApi {
  String? confirmed;

  @override
  Future<MineCordRecord> acceptCommunityGuidelines(String username) async {
    confirmed = username;
    return {'username': username};
  }

  @override
  Future<MineCordRecord> registerAccount(String username, String password) =>
      throw UnimplementedError();
}

void main() {
  testWidgets('rules are available before agreement and do not grant consent', (
    tester,
  ) async {
    final api = _OnboardingApi();
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: NativeCommunityOnboarding(
            api: api,
            username: 'tester',
            canChooseUsername: false,
            onComplete: (_) {},
            onSignOut: () {},
          ),
        ),
      ),
    );
    final agree = find.widgetWithText(FilledButton, 'Agree and continue');
    expect(tester.widget<FilledButton>(agree).onPressed, isNull);
    await tester.tap(find.text('Read the community rules'));
    await tester.pumpAndSettle();

    expect(find.text('Community rules'), findsOneWidget);
    expect(find.text('Respect other players'), findsOneWidget);
    expect(find.text('Protect private information'), findsOneWidget);

    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(api.confirmed, isNull);
    expect(tester.widget<FilledButton>(agree).onPressed, isNull);
    await tester.tap(find.byType(Checkbox));
    await tester.pumpAndSettle();
    await tester.tap(agree);
    await tester.pumpAndSettle();
    expect(api.confirmed, 'tester');
  });
}
