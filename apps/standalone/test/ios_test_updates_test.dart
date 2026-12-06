import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/ios_test_updates.dart';

Map<String, dynamic> candidate(
  String tag, {
  bool draft = false,
  bool prerelease = true,
  String asset = 'MineCord-standalone-device-UNSIGNED.ipa',
  String state = 'uploaded',
}) => {
  'tag_name': tag,
  'draft': draft,
  'prerelease': prerelease,
  'html_url': 'https://not-minecord.invalid/',
  'assets': [
    {
      'name': asset,
      'state': state,
      'browser_download_url': 'https://not-minecord.invalid/payload',
    },
  ],
};

void main() {
  test(
    'selects the highest newer public tester build with the exact IPA asset',
    () {
      final found = IosTestUpdates.pick([
        candidate('ios-test-22'),
        candidate('ios-test-21'),
        candidate('ios-test-65', draft: true),
        candidate('ios-test-75', prerelease: false),
        candidate('v2.0.0'),
        candidate('ios-test-01'),
        candidate('ios-test-+95'),
        candidate('ios-test-95', asset: 'some-app.ipa'),
        candidate('ios-test-96', state: 'new'),
      ], 20);
      expect(found?.build, 22);
      expect(
        found?.releasePage.toString(),
        'https://github.com/ZEY-CAT/MineCord/releases/tag/ios-test-22',
      );
    },
  );

  test('ignores older, equal, oversized or malformed payloads', () {
    expect(
      IosTestUpdates.pick([
        candidate('ios-test-2'),
        candidate('ios-test-3'),
      ], 3),
      isNull,
    );
    expect(
      IosTestUpdates.pick(List.filled(21, candidate('ios-test-9')), 3),
      isNull,
    );
    expect(IosTestUpdates.pick({'tag_name': 'ios-test-9'}, 3), isNull);
    expect(IosTestUpdates.pick([candidate('ios-test-9')], 0), isNull);
  });
}
