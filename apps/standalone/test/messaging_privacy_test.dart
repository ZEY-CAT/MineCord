import 'package:minecord_standalone/messaging_privacy.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test(
    'maps server switches independently and rejects incomplete payloads',
    () {
      final open = MessagingPrivacy.fromJson({
        'allowSharedServerDMs': true,
        'disableIncomingFriendRequests': false,
      });
      expect(open.disableNonFriendDMs, isFalse);
      expect(open.disableIncomingFriendRequests, isFalse);

      final closed = MessagingPrivacy.fromJson({
        'allowSharedServerDMs': false,
        'disableIncomingFriendRequests': true,
      });
      expect(closed.disableNonFriendDMs, isTrue);
      expect(closed.disableIncomingFriendRequests, isTrue);
      expect(
        () => MessagingPrivacy.fromJson({'allowSharedServerDMs': true}),
        throwsFormatException,
      );
    },
  );

  test(
    'serializes only the selected preference, inverting only DM privacy',
    () {
      expect(const MessagingPrivacyPatch.disableNonFriendDMs(true).toJson(), {
        'allowSharedServerDMs': false,
      });
      expect(const MessagingPrivacyPatch.disableNonFriendDMs(false).toJson(), {
        'allowSharedServerDMs': true,
      });
      expect(
        const MessagingPrivacyPatch.disableIncomingFriendRequests(
          true,
        ).toJson(),
        {'disableIncomingFriendRequests': true},
      );
      expect(
        const MessagingPrivacyPatch.disableIncomingFriendRequests(
          false,
        ).toJson(),
        {'disableIncomingFriendRequests': false},
      );
    },
  );
}
