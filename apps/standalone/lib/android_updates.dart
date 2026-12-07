import 'package:flutter/services.dart';

class AndroidUpdate {
  const AndroidUpdate(this.version, this.build);
  final String version;
  final int build;
}

/// A foreground-only gate: a failed check may recover on a later resume
/// without polling or repeated requests during a network outage.
class AndroidUpdateCheckCadence {
  Duration? _lastAttempt;
  bool _lastSucceeded = false;

  bool claim(Duration elapsed, {bool manual = false}) {
    final previous = _lastAttempt;
    final interval = _lastSucceeded
        ? const Duration(hours: 8)
        : const Duration(minutes: 5);
    if (!manual && previous != null && elapsed - previous < interval) {
      return false;
    }
    _lastAttempt = elapsed;
    _lastSucceeded = false;
    return true;
  }

  void finishSuccessfully(Duration elapsed) {
    _lastAttempt = elapsed;
    _lastSucceeded = true;
  }
}

class AndroidUpdates {
  const AndroidUpdates({
    this.channel = const MethodChannel('net.minecord/android-updates'),
  });
  final MethodChannel channel;

  Future<bool> available() async {
    try {
      return await channel.invokeMethod<bool>('available') == true;
    } on PlatformException {
      return false;
    } on MissingPluginException {
      return false;
    }
  }

  Future<AndroidUpdate?> check() async {
    final response = await channel.invokeMapMethod<String, dynamic>('check');
    if (response?['status'] == 'current') return null;
    final version = response?['version'];
    final code = response?['code'];
    if (response?['status'] == 'available' &&
        version is String &&
        RegExp(r'^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$').hasMatch(version) &&
        code is int &&
        code > 0) {
      return AndroidUpdate(version, code);
    }
    throw PlatformException(code: 'unverified-update');
  }

  Future<bool> download(AndroidUpdate candidate) async {
    final result = await channel.invokeMapMethod<String, dynamic>(
      'download',
      candidate.build,
    );
    return result?['status'] == 'verified' &&
        result?['code'] == candidate.build;
  }

  Future<String> install(AndroidUpdate candidate) async =>
      await channel.invokeMethod<String>('installVerified', candidate.build) ??
      'failed';

  Future<bool> openPermissionSettings() async =>
      await channel.invokeMethod<bool>('openPermissionSettings') == true;
}
