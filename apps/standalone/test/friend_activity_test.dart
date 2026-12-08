import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/friend_activity.dart';
import 'package:minecord_standalone/minecord_api.dart';

const _eagler = {
  'game': 'eaglercraft',
  'active': true,
  'serverName': 'never expose this',
  'playerName': 'never expose this either',
};

MineCordRecord _ready({Object? activities, String self = 'tester'}) => {
  'type': 'ready',
  'me': {'username': self},
  'friends': ['buddy', 'tester'],
  'dmPeers': ['stranger'],
  'activities': activities,
};

MineCordRecord _update(Object? activity, {String user = 'buddy'}) => {
  'type': 'activity_update',
  'username': user,
  'activity': activity,
};

void main() {
  late FriendActivityController model;
  setUp(() {
    model = FriendActivityController();
    model.startSession('Tester');
  });
  tearDown(() => model.dispose());

  testWidgets(
    'native directory row shows only a title, removes it on privacy change, and opens chat',
    (tester) async {
      var chatsOpened = 0;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: FriendConversationTile(
              activity: model,
              username: 'buddy',
              name: 'Buddy',
              selected: false,
              onTap: () => chatsOpened++,
            ),
          ),
        ),
      );
      expect(find.text('Playing Eaglercraft'), findsNothing);
      model.acceptFrame(_ready(activities: {'buddy': _eagler}));
      await tester.pump();
      expect(find.text('Playing Eaglercraft'), findsOneWidget);
      expect(find.textContaining('never expose'), findsNothing);
      await tester.tap(find.text('Playing Eaglercraft'));
      expect(chatsOpened, 1);
      model.acceptFrame(_update(null));
      await tester.pump();
      expect(find.text('Playing Eaglercraft'), findsNothing);
      expect(find.text('Buddy'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
    },
    variant: TargetPlatformVariant({
      TargetPlatform.android,
      TargetPlatform.iOS,
    }),
  );

  test(
    'only the recipient-filtered active accepted friend gets a game title',
    () {
      model.acceptFrame(_update(_eagler));
      expect(model.titleFor('buddy'), isNull);
      model.acceptFrame(
        _ready(
          activities: {
            'buddy': _eagler,
            'tester': _eagler,
            'stranger': _eagler,
          },
        ),
      );
      expect(model.titleFor('Buddy'), 'Eaglercraft');
      expect(model.titleFor('tester'), isNull);
      expect(model.titleFor('stranger'), isNull);
      model.acceptFrame(_update(_eagler, user: 'stranger'));
      expect(model.titleFor('stranger'), isNull);
    },
  );

  test(
    'removal, disconnect, and session switch clear old activity immediately',
    () {
      model.acceptFrame(_ready(activities: {'buddy': _eagler}));
      model.acceptFrame({
        'type': 'friend_status',
        'user': 'buddy',
        'status': 'removed',
      });
      model.acceptFrame(_update(_eagler));
      expect(model.titleFor('buddy'), isNull);

      model.acceptFrame({
        'type': 'friend_status',
        'user': 'buddy',
        'status': 'accepted',
      });
      model.acceptFrame(_update(_eagler));
      expect(model.titleFor('buddy'), 'Eaglercraft');

      model.acceptFrame({'type': 'call_transport_disconnected'});
      model.acceptFrame(_update(_eagler));
      expect(model.titleFor('buddy'), isNull);

      model.acceptFrame(_ready(activities: {'buddy': _eagler}));
      expect(model.titleFor('buddy'), 'Eaglercraft');
      model.startSession(null);
      model.acceptFrame(_ready(activities: {'buddy': _eagler}));
      expect(model.titleFor('buddy'), isNull);
      model.startSession('new_account');
      model.acceptFrame(_ready(activities: {'buddy': _eagler}));
      expect(model.titleFor('buddy'), isNull);
    },
  );

  test(
    'privacy changes, unknown or manual games, older snapshots fail closed',
    () {
      var changes = 0;
      model.addListener(() => changes++);
      model.acceptFrame(_ready(activities: {'buddy': _eagler}));
      // Polling/heartbeat data carrying the same title must not rebuild the row.
      model.acceptFrame(_update({..._eagler, 'lastSeenAt': 101}));
      expect(changes, 1);

      for (final entry in [
        null,
        {'game': 'eaglercraft', 'active': false},
        {'game': 'eaglercraft'},
        {'game': 'eaglercraft', 'active': true, 'manual': true},
        {'game': 'unverified_console', 'active': true},
      ]) {
        model.acceptFrame(_update(entry));
        expect(model.titleFor('buddy'), isNull);
        model.acceptFrame(_update(_eagler));
      }
      model.acceptFrame(_ready());
      expect(model.titleFor('buddy'), isNull);
    },
  );
}
