import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/native_quests.dart';
import 'package:minecord_standalone/native_quests_screen.dart';

Map<String, dynamic> quest(String id) => {
  'id': id,
  'title': id == 'hunt' ? 'Treasure hunt' : 'Build',
  'description': 'Find the marker.',
  'rewardCredits': 80,
  'imageUrl': 'https://third-party.invalid/quest.png',
};

void main() {
  test('parses bounded quest metadata, not owner-only data', () async {
    final api = NativeQuests(
      load: () async => (
        200,
        {
          'quests': [
            {...quest('hunt'), 'canClaim': true},
            {...quest('build'), 'claimedReward': 30},
          ],
          'canFindApprovalAccount': true,
        },
      ),
    );
    final result = await api.fetch();
    expect(result.map((q) => q.id), ['hunt', 'build']);
    expect(result.first.available, isTrue);
    expect(result.last.claimedReward, 30);
    expect(result.last.available, isFalse);
  });

  test('refuses duplicates, wrong types and ambiguous claims', () async {
    for (final rows in [
      [quest('hunt'), quest('hunt')],
      [
        {...quest('hunt'), 'rewardCredits': -2},
      ],
      [
        {...quest('hunt'), 'canClaim': true, 'claimedReward': 20},
      ],
      [
        {...quest('hunt'), 'canClaim': 'true'},
      ],
    ]) {
      final api = NativeQuests(load: () async => (200, {'quests': rows}));
      await expectLater(api.fetch(), throwsA(isA<NativeQuestError>()));
    }
  });

  testWidgets('loads real response shape and retries transient failure', (
    tester,
  ) async {
    var loads = 0;
    final api = NativeQuests(
      load: () async {
        loads++;
        return loads == 1
            ? (503, <String, dynamic>{'error': 'private provider message'})
            : (
                200,
                <String, dynamic>{
                  'quests': [
                    {...quest('hunt'), 'canClaim': true},
                  ],
                },
              );
      },
    );
    await tester.pumpWidget(MaterialApp(home: NativeQuestsScreen(quests: api)));
    await tester.pumpAndSettle();
    expect(find.text('Quests are unavailable on this server.'), findsOneWidget);
    expect(find.text('private provider message'), findsNothing);
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();
    expect(find.text('Treasure hunt'), findsOneWidget);
    expect(find.text('Reward: 80 MineCreds'), findsOneWidget);
    expect(find.text('Reward available to claim'), findsOneWidget);
    expect(find.text('Claim'), findsNothing);
    expect(find.byType(Image), findsNothing);
    expect(loads, 2);
  });
}
