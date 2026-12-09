import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/native_calls.dart';
import 'package:minecord_standalone/native_remote_ice.dart';

CallFrame _candidate(String label, {String? generation, bool inline = false}) =>
    {
      'candidate': 'candidate:$label${inline ? ' ufrag $generation' : ''}',
      'sdpMid': '0',
      'sdpMLineIndex': 0,
      if (generation != null && !inline) 'usernameFragment': generation,
    };

void main() {
  test(
    'a rejected early or live candidate never prevents later TURN candidates',
    () async {
      final attempted = <String>[];
      final accepted = <String>[];
      final ice = NativeRemoteIce((candidate) async {
        final label = candidate['candidate'] as String;
        attempted.add(label);
        if (label.contains('stale'))
          throw StateError('plugin rejected candidate');
        accepted.add(label);
      });
      await ice.receive(_candidate('stale-early'));
      await ice.receive(_candidate('relay-early', generation: 'first'));
      expect(attempted, isEmpty);
      await ice.remoteDescriptionApplied('v=0\r\na=ice-ufrag:first\r\n');
      await ice.receive(_candidate('stale-live'));
      await ice.receive(_candidate('relay-live', generation: 'first'));
      expect(attempted, [
        'candidate:stale-early',
        'candidate:relay-early',
        'candidate:stale-live',
        'candidate:relay-live',
      ]);
      expect(accepted, ['candidate:relay-early', 'candidate:relay-live']);
    },
  );

  test(
    'restart queues early new ICE, drops previous traffic and honors multiple media ufrags',
    () async {
      final added = <String>[];
      final ice = NativeRemoteIce((candidate) async {
        added.add(candidate['candidate'] as String);
      });
      await ice.remoteDescriptionApplied('v=0\r\na=ice-ufrag:old\r\n');
      await ice.receive(
        _candidate('new-audio', generation: 'newA', inline: true),
      );
      await ice.receive(_candidate('unrelated', generation: 'unknown'));
      await ice.receive(_candidate('new-video', generation: 'newV'));
      await ice.receive(_candidate('still-current', generation: 'old'));
      expect(added, ['candidate:still-current']);
      await ice.remoteDescriptionApplied(
        'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=ice-ufrag:newA\r\n'
        'm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=ice-ufrag:newV\r\n',
      );
      await ice.receive(_candidate('retired', generation: 'old', inline: true));
      await ice.receive(_candidate('current-relay', generation: 'newV'));
      expect(added, [
        'candidate:still-current',
        'candidate:new-audio ufrag newA',
        'candidate:new-video',
        'candidate:current-relay',
      ]);
    },
  );

  test(
    'queue is bounded and close stops a drain before the next candidate',
    () async {
      final added = <CallFrame>[];
      final first = Completer<void>();
      final ice = NativeRemoteIce((candidate) async {
        added.add(candidate);
        if (added.length == 1) await first.future;
      });
      for (var i = 0; i < 140; i++) {
        await ice.receive(_candidate('candidate-$i'));
      }
      final drain = ice.remoteDescriptionApplied('v=0\r\n');
      expect(added, hasLength(1));
      ice.close();
      first.complete();
      await drain;
      await ice.receive(_candidate('after close'));
      expect(added, hasLength(1));

      final count = <CallFrame>[];
      final bounded = NativeRemoteIce(
        (candidate) async => count.add(candidate),
      );
      for (var i = 0; i < 140; i++) {
        await bounded.receive(_candidate('candidate-$i'));
      }
      await bounded.remoteDescriptionApplied('v=0\r\n');
      expect(count, hasLength(128));
    },
  );
}
