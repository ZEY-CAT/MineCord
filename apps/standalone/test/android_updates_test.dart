import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/android_updates.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const bridge = MethodChannel('net.minecord/android-updates');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  const service = AndroidUpdates(channel: bridge);

  tearDown(() => messenger.setMockMethodCallHandler(bridge, null));

  test('unconfigured preview has no update availability', () async {
    messenger.setMockMethodCallHandler(bridge, (_) async => false);
    expect(await service.available(), false);
  });

  test(
    'check, download, and installer launch are separate operations',
    () async {
      final calls = <MethodCall>[];
      messenger.setMockMethodCallHandler(bridge, (call) async {
        calls.add(call);
        return switch (call.method) {
          'available' => true,
          'check' => {'status': 'available', 'version': '1.1.0', 'code': 412},
          'download' => {'status': 'verified', 'code': 412},
          'installVerified' => 'permission',
          'openPermissionSettings' => true,
          _ => null,
        };
      });
      expect(await service.available(), true);
      final update = (await service.check())!;
      expect(update.version, '1.1.0');
      expect(await service.download(update), true);
      expect(calls.map((call) => call.method), [
        'available',
        'check',
        'download',
      ]);
      expect(await service.install(update), 'permission');
      expect(await service.openPermissionSettings(), true);
      expect(calls[2].arguments, 412);
      expect(calls[3].arguments, 412);
    },
  );

  test('reject malformed native values and mismatched download code', () async {
    messenger.setMockMethodCallHandler(
      bridge,
      (call) async => call.method == 'check'
          ? {'status': 'available', 'version': 'not a version', 'code': 412}
          : {'status': 'verified', 'code': 413},
    );
    await expectLater(service.check(), throwsA(isA<PlatformException>()));
    expect(await service.download(const AndroidUpdate('1.1.0', 412)), false);
  });
}
