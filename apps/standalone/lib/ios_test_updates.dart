import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';

class IosTestUpdate {
  const IosTestUpdate(this.build, this.releasePage);
  final int build;
  final Uri releasePage;
}

/// A completed check can have no candidate. Null check result means the
/// native foreground cadence skipped the check, not that the app is current.
class IosTestUpdateCheck {
  const IosTestUpdateCheck(this.candidate);
  final IosTestUpdate? candidate;
}

/// Notice-only support for explicitly built tester IPAs. The public iPhone and
/// iPad release is the web app. This does not download or run an executable.
class IosTestUpdates {
  const IosTestUpdates({
    this.channel = const MethodChannel('net.minecord/ios-test-updates'),
    this.loadReleases,
  });

  final MethodChannel channel;
  final Future<Object?> Function()? loadReleases;
  static final _tag = RegExp(r'^ios-test-([1-9][0-9]{0,8})$');
  static final _pageOrigin = Uri.https(
    'github.com',
    '/ZEY-CAT/MineCord/releases/tag/',
  );

  static IosTestUpdate? pick(Object? response, int installedBuild) {
    if (installedBuild <= 0 || response is! List || response.length > 20)
      return null;
    IosTestUpdate? latest;
    for (final entry in response) {
      if (entry is! Map ||
          entry['draft'] != false ||
          entry['prerelease'] != true)
        continue;
      final tagName = entry['tag_name'];
      if (tagName is! String) continue;
      final match = _tag.firstMatch(tagName);
      if (match == null) continue;
      final build = int.tryParse(match.group(1)!);
      if (build == null ||
          build <= installedBuild ||
          (latest?.build ?? 0) >= build)
        continue;
      final assets = entry['assets'];
      if (assets is! List ||
          !assets.any(
            (asset) =>
                asset is Map &&
                asset['name'] == 'MineCord-standalone-device-UNSIGNED.ipa' &&
                asset['state'] == 'uploaded',
          ))
        continue;
      // Construct the link from the trusted repository and validated tag.
      // Never trust GitHub's returned URL fields or arbitrary release text.
      latest = IosTestUpdate(
        build,
        _pageOrigin.replace(path: _pageOrigin.path + tagName),
      );
    }
    return latest;
  }

  Future<IosTestUpdateCheck?> check({bool manual = false}) async {
    final installed = await channel.invokeMethod<int>('claimCheck', manual);
    if (installed == null || installed <= 0) {
      if (manual) throw PlatformException(code: 'tester-build-unavailable');
      return null;
    }
    final data = await (loadReleases ?? _loadReleases)();
    if (data is! List || data.length > 20) {
      throw const FormatException('Invalid tester release list');
    }
    return IosTestUpdateCheck(pick(data, installed));
  }

  Future<Object?> _loadReleases() async {
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 8);
    try {
      return await (() async {
        final request = await client.getUrl(
          Uri.https('api.github.com', '/repos/ZEY-CAT/MineCord/releases', {
            'per_page': '20',
          }),
        );
        request.followRedirects = false;
        request.headers.set(
          HttpHeaders.acceptHeader,
          'application/vnd.github+json',
        );
        request.headers.set(HttpHeaders.userAgentHeader, 'MineCord-iOS-tester');
        final response = await request.close();
        if (response.statusCode != 200)
          throw const HttpException('Tester release list unavailable');
        const limit = 1024 * 1024;
        final bytes = <int>[];
        await for (final chunk in response) {
          if (bytes.length + chunk.length > limit)
            throw const FormatException('Tester release list too large');
          bytes.addAll(chunk);
        }
        return jsonDecode(utf8.decode(bytes));
      })().timeout(const Duration(seconds: 12));
    } finally {
      client.close(force: true);
    }
  }

  Future<void> open(IosTestUpdate update) async =>
      channel.invokeMethod<void>('openRelease', update.build);
}
