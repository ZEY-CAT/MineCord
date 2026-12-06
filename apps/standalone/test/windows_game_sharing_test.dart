import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/windows_game_sharing.dart';

Future<void> settle() => Future<void>.delayed(Duration.zero);

void main() {
  test(
    'nothing detected before opt in; publishes and clears only edition',
    () async {
      var calls = 0;
      var result = 'java';
      final writes = <String?>[];
      final sharing = WindowsGameSharing(
        detect: () async {
          calls++;
          return result;
        },
        publish: (game) async {
          writes.add(game);
          return true;
        },
      );
      await sharing.refresh();
      expect(calls, 0);
      sharing.enable();
      await settle();
      expect(writes, ['java']);
      result = 'not-an-edition';
      await sharing.refresh();
      expect(writes, ['java']);
      result = 'bedrock';
      await sharing.refresh();
      await sharing.stop();
      await sharing.refresh();
      expect(sharing.enabled, false);
      expect(writes, ['java', 'bedrock', null]);
    },
  );

  test('opt out during detection prevents publishing a late result', () async {
    final detection = Completer<String?>();
    final writes = <String?>[];
    final sharing = WindowsGameSharing(
      detect: () => detection.future,
      publish: (game) async {
        writes.add(game);
        return true;
      },
    );
    sharing.enable();
    final stopped = sharing.stop();
    detection.complete('bedrock');
    await stopped;
    expect(writes, isEmpty);
  });

  test(
    'opt out waits for in-flight publication, then clears session',
    () async {
      final sent = Completer<bool>();
      final writes = <String?>[];
      final sharing = WindowsGameSharing(
        detect: () async => 'java',
        publish: (game) async {
          writes.add(game);
          return game == null ? true : sent.future;
        },
      );
      sharing.enable();
      await settle();
      final stopped = sharing.stop();
      sent.complete(true);
      await stopped;
      expect(writes, ['java', null]);
      expect(sharing.enabled, false);
    },
  );

  test('server revoking permission disables subsequent scans', () async {
    var stopped = 0;
    var scans = 0;
    final sharing = WindowsGameSharing(
      detect: () async {
        scans++;
        return 'java';
      },
      publish: (_) async => false,
      onServerStop: () => stopped++,
    );
    sharing.enable();
    await settle();
    await sharing.refresh();
    expect(scans, 1);
    expect(stopped, 1);
    expect(sharing.enabled, false);
  });
}
