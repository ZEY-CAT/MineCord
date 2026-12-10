import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/server_timeout_snapshot.dart';

void main() {
  test(
    'applies exact private server state and removes expired or revoked records',
    () {
      final state = ServerTimeoutSnapshot();
      final now = DateTime(2026, 1, 1);
      final end = now.add(const Duration(minutes: 5));
      state.replace({'one': end.millisecondsSinceEpoch}, now);
      expect(state.active('one', now), end);
      expect(state.active('other', now), isNull);
      expect(state.active('one', end), isNull);
      state.update('one', null, now);
      expect(state.active('one', now), isNull);
      state.update('other', 'malformed', now);
      expect(state.active('other', now), isNull);
      state.update('one', end.millisecondsSinceEpoch, now);
      state.replace({}, now);
      expect(state.active('one', now), isNull);
    },
  );
}
