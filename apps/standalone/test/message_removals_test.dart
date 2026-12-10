import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/message_removals.dart';

void main() {
  test(
    'accepts only exact scopes and rejects resurfacing from stale history',
    () {
      final removed = MessageRemovals();
      final direct = directMessageScope('Tester', 'Friend');
      expect(direct, 'dm:friend::tester');
      const frame = {
        'type': 'message_deleted',
        'scope': 'dm:friend::tester',
        'messageId': 'msg1',
      };
      expect(removed.accept(frame, 'gdm:fixture'), isNull);
      expect(removed.contains(direct, 'msg1'), isFalse);
      expect(removed.accept(frame, direct), 'msg1');
      expect(removed.contains(direct, 'msg1'), isTrue);
      expect(removed.contains('gdm:fixture', 'msg1'), isFalse);
      expect(removed.accept({...frame, 'messageId': ''}, direct), isNull);
      removed.clear();
      expect(removed.contains(direct, 'msg1'), isFalse);
    },
  );
}
