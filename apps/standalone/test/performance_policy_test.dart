import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/performance_policy.dart';

void main() {
  test('modes decrease visible pet wakeups and default safely', () {
    Duration? interval(MineCordPerformanceMode mode) => mode.petFrameInterval(
      foreground: true,
      reducedMotion: false,
      animatedPose: true,
      enabled: true,
    );
    expect(
      MineCordPerformanceMode.parse('missing'),
      MineCordPerformanceMode.balanced,
    );
    expect(
      interval(MineCordPerformanceMode.performance),
      const Duration(milliseconds: 80),
    );
    expect(
      interval(MineCordPerformanceMode.balanced),
      const Duration(milliseconds: 33),
    );
    expect(
      interval(MineCordPerformanceMode.quality),
      const Duration(milliseconds: 17),
    );
  });

  test(
    'system reduced motion, background, and static poses stop pet ticks',
    () {
      for (final mode in MineCordPerformanceMode.values) {
        for (final decision in [
          (true, true, true, true),
          (false, false, true, true),
          (true, false, false, true),
          (true, false, true, false),
        ]) {
          expect(
            mode.petFrameInterval(
              foreground: decision.$1,
              reducedMotion: decision.$2,
              animatedPose: decision.$3,
              enabled: decision.$4,
            ),
            isNull,
          );
        }
      }
    },
  );
}
