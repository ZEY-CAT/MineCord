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
  testWidgets('recovers a completed quest automatically from a lost reply', (
    tester,
  ) async {
    var loads = 0;
    var evaluations = 0;
    var badge = false;
    final api = NativeQuests(
      load: () async {
        loads++;
        final credited = evaluations > 0;
        return (
          200,
          {
            'autoClaims': true,
            'hasNewRewards': credited,
            'quests': [
              {
                ...quest('hunt'),
                'completionStatus': credited ? 'rewarded' : 'completed',
                if (credited) ...{
                  'claimedReward': 80,
                  'autoCredited': true,
                  'newReward': true,
                },
              },
            ],
          },
        );
      },
      evaluateRewards: () async {
        evaluations++;
        throw StateError('Connection dropped after commit');
      },
      submitClaim: (_) async => throw StateError('Unexpected manual claim'),
    );
    expect((await api.fetchDirectory()).hasNewRewards, isFalse);
    expect(evaluations, 0);
    await tester.pumpWidget(
      MaterialApp(
        home: NativeQuestsScreen(
          quests: api,
          onBadgeChanged: (value) => badge = value,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(evaluations, 1);
    expect(loads, 3);
    expect(badge, isTrue);
    expect(find.text('Credited automatically: 80 MineCreds'), findsOneWidget);
    expect(find.text('Claim'), findsNothing);
    await tester.tap(find.byTooltip('Refresh quests'));
    await tester.pumpAndSettle();
    expect(evaluations, 1);
    expect(loads, 4);
  });

  test('never reconciles pending, unsupported or zero-credit quests', () async {
    var loads = 0;
    var evaluations = 0;
    final api = NativeQuests(
      load: () async {
        loads++;
        return (
          200,
          {
            'autoClaims': true,
            'quests': [
              {...quest('hunt'), 'completionStatus': 'pending'},
              {...quest('build'), 'completionStatus': 'unsupported'},
              {
                ...quest('zero'),
                'completionStatus': 'completed',
                'rewardCredits': 0,
              },
            ],
          },
        );
      },
      evaluateRewards: () async => evaluations++,
    );
    expect((await api.openDirectory()).hasNewRewards, isFalse);
    expect(loads, 1);
    expect(evaluations, 0);
  });

  test('does not return old quest status when the session expires', () async {
    var attempted = false;
    final api = NativeQuests(
      load: () async => attempted
          ? (401, <String, dynamic>{})
          : (
              200,
              {
                'autoClaims': true,
                'quests': [
                  {...quest('hunt'), 'completionStatus': 'completed'},
                ],
              },
            ),
      evaluateRewards: () async => attempted = true,
    );
    await expectLater(
      api.openDirectory(),
      throwsA(
        isA<NativeQuestError>().having(
          (error) => error.signInRequired,
          'sign-in required',
          isTrue,
        ),
      ),
    );
  });

  test(
    'automatic contract fails closed and keeps verified reward evidence',
    () async {
      var writes = 0;
      final api = NativeQuests(
        load: () async => (
          200,
          {
            'autoClaims': true,
            'hasNewRewards': true,
            'quests': [
              {
                ...quest('hunt'),
                'completionStatus': 'rewarded',
                'claimedReward': 80,
                'autoCredited': true,
                'newReward': true,
              },
              {...quest('build'), 'canClaim': true},
              {
                ...quest('bad'),
                'completionStatus': 'completed',
                'autoCredited': true,
                'newReward': true,
              },
              {
                ...quest('other'),
                'completionStatus': 'unexpected',
                'canClaim': true,
              },
            ],
          },
        ),
        submitClaim: (_) async {
          writes++;
          return (503, <String, dynamic>{});
        },
      );
      final directory = await api.fetchDirectory();
      expect(directory.autoClaims, isTrue);
      expect(directory.hasNewRewards, isTrue);
      expect(directory.unseenRewardIds, ['hunt']);
      expect(directory.quests[0].autoCredited, isTrue);
      expect(directory.quests[1].available, isFalse);
      expect(directory.quests[2].autoCredited, isFalse);
      expect(
        directory.quests[3].completionStatus,
        NativeQuestCompletion.unknown,
      );
      await expectLater(
        api.claim(directory.quests[1]),
        throwsA(isA<NativeQuestError>()),
      );
      expect(writes, 0);
    },
  );

  testWidgets('shows server reward and badge without a manual claim', (
    tester,
  ) async {
    final api = NativeQuests(
      load: () async => (
        200,
        {
          'autoClaims': true,
          'hasNewRewards': true,
          'quests': [
            {
              ...quest('hunt'),
              'completionStatus': 'rewarded',
              'claimedReward': 80,
              'autoCredited': true,
              'newReward': true,
            },
            {
              ...quest('build'),
              'completionStatus': 'unsupported',
              'canClaim': true,
            },
          ],
        },
      ),
      submitClaim: (_) async => throw StateError('Unexpected manual claim'),
    );
    await tester.pumpWidget(MaterialApp(home: NativeQuestsScreen(quests: api)));
    await tester.pumpAndSettle();
    expect(find.text('!'), findsOneWidget);
    expect(find.text('Credited automatically: 80 MineCreds'), findsOneWidget);
    expect(
      find.text('Automatic verification is not configured for this quest.'),
      findsOneWidget,
    );
    expect(find.text('Claim'), findsNothing);
  });

  test(
    'validates claimed reward, balance, quest ID and replay status',
    () async {
      final sent = <String>[];
      var status = 201;
      var reply = <String, dynamic>{
        'questId': 'hunt',
        'claimedReward': 80,
        'balance': 1080,
        'replayed': false,
      };
      final api = NativeQuests(
        load: () async => (
          200,
          {
            'quests': [
              {...quest('hunt'), 'canClaim': true},
              quest('build'),
            ],
          },
        ),
        submitClaim: (id) async {
          sent.add(id);
          return (status, reply);
        },
      );
      final quests = await api.fetch();
      await expectLater(
        api.claim(quests.last),
        throwsA(isA<NativeQuestError>()),
      );
      expect(sent, isEmpty);
      final receipt = await api.claim(quests.first);
      expect(
        (receipt.questId, receipt.reward, receipt.balance, receipt.replayed),
        ('hunt', 80, 1080, false),
      );
      final base = reply;
      for (final bad in [
        {...base, 'questId': 'build'},
        {...base, 'balance': 70},
        {...base, 'claimedReward': 10},
        {...base, 'replayed': true},
      ]) {
        reply = bad;
        await expectLater(
          api.claim(quests.first),
          throwsA(isA<NativeQuestError>()),
        );
      }
      status = 200;
      reply = {...base, 'replayed': true};
      expect((await api.claim(quests.first)).replayed, isTrue);
      expect(sent, List.filled(6, 'hunt'));
    },
  );

  testWidgets('claim needs confirmation and a lost reply only reloads status', (
    tester,
  ) async {
    var loads = 0;
    var claims = 0;
    final api = NativeQuests(
      load: () async {
        loads++;
        return (
          200,
          {
            'quests': [
              {...quest('hunt'), 'canClaim': true},
            ],
          },
        );
      },
      submitClaim: (id) async {
        claims++;
        throw StateError('Lost confirmation');
      },
    );
    await tester.pumpWidget(MaterialApp(home: NativeQuestsScreen(quests: api)));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Claim'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(claims, 0);
    expect(loads, 1);
    await tester.tap(find.text('Claim'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Confirm claim'));
    await tester.pumpAndSettle();
    expect(claims, 1);
    expect(loads, 2);
    expect(
      find.text('Claim was not confirmed. Check the refreshed quest status.'),
      findsOneWidget,
    );
    expect(find.text('Claim'), findsNothing);
    expect(find.text('Claim confirmed: 80 MineCreds.'), findsNothing);
  });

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
