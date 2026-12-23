import 'dart:async';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'chat_timeline.dart';
import 'account_onboarding.dart';
import 'community_rules_screen.dart';
import 'report_message_dialog.dart';
import 'account_password_screen.dart';
import 'native_message_alerts.dart';
import 'android_updates.dart';
import 'conversation_search.dart';

import 'friend_activity.dart';
import 'group_chat_screen.dart';
import 'ios_test_updates.dart';
import 'minecord_api.dart';
import 'minecord_presence.dart';
import 'minecraft_hub.dart';
import 'minecraft_hub_screen.dart';
import 'messaging_privacy.dart';
import 'moderation_review.dart';
import 'moderation_review_screen.dart';
import 'server_timeout_snapshot.dart';
import 'message_removals.dart';
import 'messaging_privacy_screen.dart';
import 'native_call_panel.dart';
import 'native_call_webrtc.dart';
import 'native_calls.dart';
import 'native_multiplayer_screen.dart';
import 'native_online_flappy.dart';
import 'native_online_flappy_screen.dart';
import 'native_online_paintball.dart';
import 'native_online_paintball_screen.dart';
import 'native_online_snake.dart';
import 'native_online_snake_screen.dart';
import 'native_oauth.dart';
import 'native_quests_screen.dart';
import 'native_shop_screen.dart';
import 'native_flappy_screen.dart';
import 'native_local_player.dart';
import 'native_paintball_screen.dart';
import 'native_snake_screen.dart';
import 'native_tic_tac_toe_screen.dart';
import 'native_online_tic_tac_toe.dart';
import 'native_online_tic_tac_toe_screen.dart';
import 'notifications.dart';
import 'pet_screen.dart';
import 'performance_policy.dart';
import 'performance_settings.dart';
import 'windows_desktop_settings.dart';
import 'windows_game_sharing.dart';
import 'winter_appearance.dart';

void main() => runApp(MineCordApp(api: HttpMineCordApi()));

class MineCordApp extends StatefulWidget {
  const MineCordApp({super.key, required this.api, this.appearanceStore});
  final MineCordApi api;
  final WinterAppearanceStore? appearanceStore;

  @override
  State<MineCordApp> createState() => _MineCordAppState();
}

class _MineCordAppState extends State<MineCordApp> with WidgetsBindingObserver {
  final username = TextEditingController();
  final password = TextEditingController();
  final composer = TextEditingController();
  final drafts = <_Thread, String>{};
  Map<String, dynamic>? account;
  List<_Thread> direct = [], channels = [];
  List<Map<String, dynamic>> history = [];
  _Thread? selected;
  ({_Thread thread, String text})? _pendingSend;
  String? status;
  bool loading = false, signingIn = false, sending = false, showingChat = false;
  bool loadingDirectory = false, openingDirect = false;
  bool _historyReady = false;
  final _removedMessages = MessageRemovals();
  final _serverTimeouts = ServerTimeoutSnapshot();
  Timer? _timeoutBanner;

  String _scope(_Thread thread) => thread.serverId != null
      ? '${thread.serverId}:${thread.id}'
      : directMessageScope(label(account?['username']), thread.id);

  int generation = 0, historyRequest = 0;
  int _questBadgeRequest = 0;
  bool _newQuestRewards = false;
  final _performanceStore = MineCordPerformanceStore();
  MineCordPerformanceMode _performanceMode = MineCordPerformanceMode.balanced;
  bool _foreground = true;
  int _performanceRevision = 0;
  Future<void> _performanceWrites = Future<void>.value();
  ThemeMode mode = ThemeMode.system;
  late final _appearanceStore =
      widget.appearanceStore ?? WinterAppearanceStore();
  WinterAppearance _appearance = classicAppearance;
  int _appearanceRevision = 0;
  Future<void> _appearanceWrites = Future<void>.value();
  final _themes = {
    for (final theme in MineCordAppearance.values)
      theme: (
        light: theme.theme(Brightness.light),
        dark: theme.theme(Brightness.dark),
      ),
  };
  NativeInboxController? inbox;
  final friendActivity = FriendActivityController();
  NativeMessageAlerts? messageAlerts;
  AndroidUpdates? androidUpdates;
  bool updateEnabled = false, updateBusy = false, updateVerified = false;
  AndroidUpdate? androidUpdate;
  final _updateClock = Stopwatch()..start();
  final _androidUpdateCadence = AndroidUpdateCheckCadence();
  IosTestUpdates? iosTestUpdates;
  IosTestUpdate? iosTestUpdate;
  bool iosUpdateBusy = false;
  NativeCallController? nativeCalls;
  NativeMultiplayerController? multiplayer;
  NativeOnlineSnakeController? onlineSnake;
  NativeOnlineFlappyController? onlineFlappy;
  NativeOnlinePaintballController? onlinePaintball;
  NativeOnlineTicTacToeController? onlineTicTacToe;
  Map<String, String> acceptedCallPeers = {};
  bool requestingAlerts = false;
  WindowsGameSharing? gameSharing;
  bool changingGameSharing = false;
  static const browserChannel = MethodChannel('net.minecord/browser-auth');
  NativeOAuthHandoff<MineCordRecord>? browserAuth;
  bool browserAvailable = false, browserAwaiting = false;
  Uri? pendingBrowserUrl;
  int browserAttempt = 0;
  StreamSubscription<MineCordRecord>? events;
  StreamSubscription<MessagingPrivacy>? _contactPrivacyEvents;
  bool _contactPrivacySaving = false;
  final navigator = GlobalKey<NavigatorState>();
  HttpMineCordApi? get transport =>
      api is HttpMineCordApi ? api as HttpMineCordApi : null;
  MessageReportingApi? get reporting =>
      api is MessageReportingApi ? api as MessageReportingApi : null;

  NativeModerationApi? get moderation =>
      api is NativeModerationApi ? api as NativeModerationApi : null;

  @override
  void initState() {
    super.initState();
    unawaited(_readPerformanceMode());
    unawaited(_readAppearance());
    final client = transport;
    if (client == null) return;
    WidgetsBinding.instance.addObserver(this);
    final initialLifecycle = WidgetsBinding.instance.lifecycleState;
    if (initialLifecycle != null) {
      _foreground = initialLifecycle == AppLifecycleState.resumed;
      client.setAppVisible(initialLifecycle == AppLifecycleState.resumed);
    }
    if (defaultTargetPlatform == TargetPlatform.android) {
      messageAlerts = NativeMessageAlerts();
      final updater = androidUpdates = const AndroidUpdates();
      unawaited(
        updater.available().then((available) {
          if (!mounted || !available) return;
          setState(() => updateEnabled = true);
          unawaited(checkAndroidUpdate());
        }),
      );
    }
    if (defaultTargetPlatform == TargetPlatform.windows ||
        defaultTargetPlatform == TargetPlatform.macOS) {
      messageAlerts = NativeMessageAlerts(platformChecksMinimized: true);
    }
    if (defaultTargetPlatform == TargetPlatform.iOS) {
      messageAlerts = NativeMessageAlerts();
    }
    final platform = defaultTargetPlatform;
    // Keep native calling opt-in until device permissions and media are verified.
    if (const bool.fromEnvironment('MINECORD_PREVIEW_NATIVE_CALLS') &&
        (platform == TargetPlatform.android ||
            platform == TargetPlatform.iOS ||
            platform == TargetPlatform.macOS ||
            platform == TargetPlatform.windows ||
            platform == TargetPlatform.linux)) {
      nativeCalls = NativeCallController(
        client,
        WebRtcCallPeer.create,
        createGroupMedia: WebRtcGroupCapture.create,
      );
    }
    if (platform == TargetPlatform.iOS &&
        const bool.fromEnvironment('MINECORD_IOS_TEST_UPDATE_NOTICES')) {
      iosTestUpdates = const IosTestUpdates();
      unawaited(checkIosTestUpdate());
    }
    if (platform == TargetPlatform.windows) {
      const channel = MethodChannel('net.minecord/minecraft-presence');
      gameSharing = WindowsGameSharing(
        detect: () => channel.invokeMethod<String>('detect'),
        publish: client.presence.publishWindowsMinecraft,
        onServerStop: () {
          if (mounted && account != null) {
            setState(
              () => status =
                  'Windows Minecraft detection was stopped by your sharing settings.',
            );
          }
        },
      );
    }
    if (const {
      TargetPlatform.android,
      TargetPlatform.iOS,
      TargetPlatform.macOS,
      TargetPlatform.windows,
    }.contains(platform)) {
      browserAuth = NativeOAuthHandoff<MineCordRecord>(
        client: NativeOAuthClient.standalone,
        openBrowser: (url) async {
          final opened = await browserChannel.invokeMethod<bool>(
            'open',
            url.toString(),
          );
          if (opened != true) throw StateError('Could not open browser');
        },
        exchange: client.exchangeBrowserSignIn,
        sha256Digest: (bytes) => sha256.convert(bytes).bytes,
      );
      browserChannel.setMethodCallHandler((call) async {
        if (call.method == 'return' && call.arguments is String) {
          return receiveBrowserSignIn(call.arguments as String);
        }
        return false;
      });
      unawaited(checkBrowserSupport(client));
    }
    inbox = NativeInboxController(loadMissedCalls: client.fetchMissedCalls);
    events = client.events.listen(onMineCordEvent);
    _contactPrivacyEvents = client.contactPrivacyChanges.listen((_) {
      if (mounted && account != null && selected?.serverId == null) {
        setState(() {});
      }
    });
  }

  Future<void> checkBrowserSupport(HttpMineCordApi client) async {
    final supported = await client.supportsBrowserSignIn();
    if (mounted) setState(() => browserAvailable = supported);
  }

  void onMineCordEvent(MineCordRecord frame) {
    if (!mounted || account == null) return;
    if (frame['type'] == 'session_expired') {
      _clearAccount(
        busy: false,
        message: frame['banned'] == true
            ? 'This account cannot sign in.'
            : 'Your session ended. Sign in again to use online features.',
      );
      navigator.currentState?.popUntil((route) => route.isFirst);
      final sharing = gameSharing;
      if (sharing != null) unawaited(sharing.stop().catchError((Object _) {}));
      return;
    }
    if (frame['type'] == 'message_deleted') {
      final thread = selected;
      if (thread == null) return;
      final id = _removedMessages.accept(
        frame,
        _scope(thread),
        peer: thread.serverId == null ? thread.id : null,
      );
      if (id != null && history.any((item) => item['id'] == id)) {
        setState(
          () => history = history.where((item) => item['id'] != id).toList(),
        );
      }
      return;
    }
    if (frame['type'] == 'ready') {
      _serverTimeouts.replace(frame['serverTimeouts'], DateTime.now());
      _scheduleTimeoutBanner();
      // Availability may change when the server reconnects.
      setState(() {});
    } else if (frame['type'] == 'server_timeout_updated') {
      _serverTimeouts.update(
        frame['serverId'],
        frame['timeoutUntil'],
        DateTime.now(),
      );
      _scheduleTimeoutBanner();
      if (frame['serverId'] == selected?.serverId) setState(() {});
      return;
    }
    if (frame['type'] == 'quest_reward' && frame['hasNewRewards'] == true) {
      _questBadgeRequest++;
      setState(() => _newQuestRewards = true);
      return;
    }
    inbox?.acceptFrame(frame);
    friendActivity.acceptFrame(frame);
    messageAlerts?.acceptFrame(frame);
    final thread = selected;
    if (frame['type'] == 'chat_transport_reconnected') {
      // Fetch only history; leave the draft and pending sends untouched.
      if (thread != null) {
        unawaited(loadHistory(thread, quiet: true));
      }
      return;
    }
    final own = label(account?['username']).toLowerCase();
    if (frame['type'] == 'dm') {
      final message = frame['message'];
      if (message is! MineCordRecord) return;
      final from = label(message['from']);
      if (from.isEmpty ||
          from.toLowerCase() == own ||
          label(message['to']).toLowerCase() != own)
        return;
      if (!direct.any((item) => item.id.toLowerCase() == from.toLowerCase())) {
        setState(() => direct = [...direct, _Thread(from, from)]);
      }
      if (thread != null &&
          thread.serverId == null &&
          thread.id.toLowerCase() == from.toLowerCase()) {
        appendLive(message);
      }
    } else if (frame['type'] == 'message' &&
        thread?.serverId != null &&
        frame['scope'] == '${thread!.serverId}:${thread.id}') {
      final message = frame['item'];
      if (message is MineCordRecord) appendLive(message);
    }
  }

  void _scheduleTimeoutBanner() {
    _timeoutBanner?.cancel();
    final now = DateTime.now();
    final until = _serverTimeouts.active(selected?.serverId, now);
    if (until != null) {
      _timeoutBanner = Timer(until.difference(now), () {
        if (mounted && account != null) setState(() {});
      });
    }
  }

  void appendLive(MineCordRecord message) {
    final id = label(message['id']);
    final thread = selected;
    if (thread == null ||
        id.isEmpty ||
        _removedMessages.contains(_scope(thread), id) ||
        history.any((item) => item['id'] == id))
      return;
    setState(() => history = [...history, message]);
  }

  void markDirectRead(_Thread thread) {
    if (thread.serverId != null) return;
    unawaited(
      transport?.markDirectRead(thread.id).catchError((Object _) {}) ??
          Future<void>.value(),
    );
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final visible = state == AppLifecycleState.resumed;
    if (visible != _foreground) setState(() => _foreground = visible);
    final client = transport;
    client?.setAppVisible(visible);
    if (defaultTargetPlatform == TargetPlatform.android ||
        defaultTargetPlatform == TargetPlatform.iOS) {
      messageAlerts?.setBackground(state == AppLifecycleState.paused);
    }
    if (defaultTargetPlatform == TargetPlatform.iOS &&
        state == AppLifecycleState.paused) {
      nativeCalls?.end();
    }
    if (state == AppLifecycleState.resumed) {
      if (account != null && client != null && !client.chatSocketReady) {
        if (selected case final thread?) {
          if (!loading && !sending) unawaited(loadHistory(thread, quiet: true));
        } else {
          unawaited(loadDirectory());
        }
      }
      unawaited(checkAndroidUpdate());
      unawaited(checkIosTestUpdate());
    }
  }

  Future<void> _readAppearance() async {
    final revision = _appearanceRevision;
    try {
      final saved = await _appearanceStore.read();
      if (mounted && revision == _appearanceRevision && saved != _appearance) {
        setState(() => _appearance = saved);
      }
    } catch (_) {
      // The local settings directory may be unavailable; keep Classic.
    }
  }

  Future<void> _chooseAppearance() async {
    final chosen = await navigator.currentState?.push<WinterAppearance>(
      MaterialPageRoute(
        builder: (_) => WinterAppearanceScreen(selected: _appearance),
      ),
    );
    if (!mounted || chosen == null || chosen == _appearance) return;
    final revision = ++_appearanceRevision;
    setState(() => _appearance = chosen);
    _appearanceWrites = _appearanceWrites.then((_) async {
      try {
        await _appearanceStore.write(chosen);
      } catch (_) {
        if (mounted && revision == _appearanceRevision) {
          setState(
            () => status =
                'Appearance is active until MineCord closes, but could not be saved.',
          );
        }
      }
    });
  }

  Future<void> _readPerformanceMode() async {
    final revision = _performanceRevision;
    try {
      final saved = await _performanceStore.read();
      if (mounted &&
          revision == _performanceRevision &&
          saved != _performanceMode) {
        setState(() => _performanceMode = saved);
        unawaited(_applyDesktopPerformanceMode(saved));
      }
    } catch (_) {
      /* use Balanced if private settings are unavailable */
    }
  }

  Future<void> _applyDesktopPerformanceMode(
    MineCordPerformanceMode mode,
  ) async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.windows) return;
    try {
      await const MethodChannel(
        'net.minecord/performance',
      ).invokeMethod<void>('setMode', mode.name);
    } on MissingPluginException {
      // Older runners and tests have no separate desktop companion.
    } on PlatformException {
      // Keep the selected in-app mode even if the companion cannot update.
    }
  }

  Future<void> _choosePerformanceMode() async {
    final chosen = await navigator.currentState?.push<MineCordPerformanceMode>(
      MaterialPageRoute(
        builder: (_) => MineCordPerformanceScreen(selected: _performanceMode),
      ),
    );
    if (!mounted || chosen == null || chosen == _performanceMode) return;
    final revision = ++_performanceRevision;
    setState(() => _performanceMode = chosen);
    unawaited(_applyDesktopPerformanceMode(chosen));
    _performanceWrites = _performanceWrites.then((_) async {
      try {
        await _performanceStore.write(chosen);
      } catch (_) {
        if (mounted && revision == _performanceRevision) {
          setState(
            () => status =
                'Performance mode is active for this session, but could not be saved.',
          );
        }
      }
    });
  }

  Future<void> checkIosTestUpdate({bool manual = false}) async {
    final updater = iosTestUpdates;
    if (updater == null || iosUpdateBusy || !mounted) return;
    setState(() => iosUpdateBusy = true);
    try {
      final result = await updater.check(manual: manual);
      if (!mounted || result == null) return;
      setState(() {
        iosTestUpdate = result.candidate;
        if (manual && iosTestUpdate == null) {
          status = 'No newer iPhone or iPad test build was found.';
        }
      });
    } catch (_) {
      if (manual && mounted) {
        setState(() {
          iosTestUpdate = null;
          status = 'Could not check iPhone and iPad test builds.';
        });
      }
    } finally {
      if (mounted) setState(() => iosUpdateBusy = false);
    }
  }

  Future<void> showIosTestUpdate() async {
    final updater = iosTestUpdates;
    if (updater == null || iosUpdateBusy) return;
    // Recheck before presenting a cached notice: a prerelease may be
    // withdrawn after the last daily check.
    await checkIosTestUpdate(manual: true);
    final next = iosTestUpdate;
    final ctx = navigator.currentContext;
    if (!mounted || next == null || ctx == null || !ctx.mounted) return;
    final open = await showDialog<bool>(
      context: ctx,
      builder: (context) => AlertDialog(
        title: const Text('iPhone and iPad test build available'),
        content: const Text(
          'Open the GitHub preview to get the new IPA. To install it, use your usual signing and sideloading tool.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Later'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Open GitHub preview'),
          ),
        ],
      ),
    );
    if (open == true && mounted) await updater.open(next);
  }

  Future<void> checkAndroidUpdate({bool manual = false}) async {
    final updater = androidUpdates;
    if (!updateEnabled || updateBusy || updater == null) return;
    if (!_androidUpdateCadence.claim(_updateClock.elapsed, manual: manual)) {
      return;
    }
    setState(() => updateBusy = true);
    try {
      final next = await updater.check();
      _androidUpdateCadence.finishSuccessfully(_updateClock.elapsed);
      if (!mounted) return;
      setState(() {
        if (next?.build != androidUpdate?.build) updateVerified = false;
        androidUpdate = next;
        if (manual)
          status = next == null
              ? 'MineCord is up to date.'
              : 'MineCord ${next.version} is available.';
      });
    } catch (_) {
      if (mounted && manual)
        setState(() => status = 'Could not verify the update feed.');
    } finally {
      if (mounted) setState(() => updateBusy = false);
    }
  }

  Future<void> showAndroidUpdate() async {
    final updater = androidUpdates;
    if (updater == null || updateBusy) return;
    if (androidUpdate == null) await checkAndroidUpdate(manual: true);
    final next = androidUpdate;
    final context = navigator.currentContext;
    if (!mounted || next == null || context == null || !context.mounted) return;
    final allowed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('MineCord ${next.version}'),
        content: Text(
          updateVerified
              ? 'MineCord will verify the update again before Android asks to install it.'
              : 'Download this signed update? MineCord will not install it automatically.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Later'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(updateVerified ? 'Open Android installer' : 'Download'),
          ),
        ],
      ),
    );
    if (!mounted ||
        allowed != true ||
        updateBusy ||
        androidUpdate?.build != next.build)
      return;
    if (updateVerified &&
        (nativeCalls?.session != null ||
            sending ||
            composer.text.trim().isNotEmpty ||
            drafts.values.any((text) => text.trim().isNotEmpty))) {
      setState(
        () =>
            status = 'Finish your call or save your drafts before installing.',
      );
      return;
    }
    setState(() => updateBusy = true);
    try {
      if (!updateVerified) {
        final verified = await updater.download(next);
        if (!mounted) return;
        setState(() {
          updateVerified = verified;
          status = verified
              ? 'Update verified. Tap Updates to open the Android installer.'
              : 'The download could not be verified. Nothing was installed.';
        });
      } else {
        final result = await updater.install(next);
        if (!mounted) return;
        if (result == 'permission') {
          final ctx = navigator.currentContext;
          if (ctx == null || !ctx.mounted) return;
          final open = await showDialog<bool>(
            context: ctx,
            builder: (context) => AlertDialog(
              title: const Text('Allow installation from MineCord?'),
              content: const Text(
                'Android requires permission to install directly downloaded apps. You can change it in Android settings, then come back and try again.',
              ),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(context, false),
                  child: const Text('Cancel'),
                ),
                FilledButton(
                  onPressed: () => Navigator.pop(context, true),
                  child: const Text('Open Android settings'),
                ),
              ],
            ),
          );
          if (mounted && open == true) await updater.openPermissionSettings();
        } else if (result == 'changed' || result == 'unavailable') {
          setState(() {
            updateVerified = false;
            androidUpdate = null;
            status =
                'The staged update is no longer valid. Check for updates again.';
          });
        } else if (result == 'recheck-failed') {
          setState(() {
            status =
                'Could not recheck the signed update. Nothing was installed.';
          });
        } else if (result != 'opened') {
          setState(
            () => status =
                'Could not open the Android installer. MineCord has not been updated.',
          );
        }
      }
    } catch (_) {
      if (mounted)
        setState(
          () => status =
              'The update could not be completed. Nothing was installed.',
        );
    } finally {
      if (mounted) setState(() => updateBusy = false);
    }
  }

  Future<void> toggleMessageAlerts() async {
    final alerts = messageAlerts;
    if (alerts == null || requestingAlerts || account == null) return;
    if (alerts.enabled) {
      setState(alerts.disable);
      return;
    }
    final session = generation;
    setState(() => requestingAlerts = true);
    final allowed = await alerts.enable();
    if (!mounted || session != generation) return;
    setState(() {
      requestingAlerts = false;
      status = allowed
          ? 'Direct and group message alerts are on while MineCord stays connected.'
          : 'Message alerts are unavailable. Check your system notification settings.';
    });
  }

  Future<void> toggleWindowsGameSharing() async {
    final detector = gameSharing;
    final client = transport;
    if (detector == null ||
        client == null ||
        changingGameSharing ||
        account == null)
      return;
    final session = generation;
    setState(() => changingGameSharing = true);
    try {
      if (detector.enabled) {
        await detector.stop();
        if (mounted && generation == session) {
          setState(() => status = 'Windows Minecraft detection is off.');
        }
        return;
      }
      final supported = await client.presence.supportsWindowsMinecraft();
      final sharing = supported && (await client.presence.load()).enabled;
      if (!mounted || generation != session) return;
      if (!supported || !sharing) {
        setState(
          () => status = !supported
              ? 'This server does not support Windows Minecraft detection yet.'
              : 'Turn on Share game activity in Rich Presence first.',
        );
        return;
      }
      final context = navigator.currentContext;
      if (context == null || !context.mounted) return;
      final consent = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Detect Minecraft on this PC?'),
          content: const Text(
            'For this sign-in, MineCord can detect Minecraft Java or Bedrock while it runs. Only the edition is shared with accepted friends. It is hidden while you are Offline. You can turn detection off at any time.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Turn on detection'),
            ),
          ],
        ),
      );
      if (!mounted || generation != session || consent != true) return;
      detector.enable();
      setState(
        () => status = 'Windows Minecraft detection is on for this sign-in.',
      );
    } catch (_) {
      if (mounted && generation == session) {
        setState(() => status = 'Could not check game sharing. Try again.');
      }
    } finally {
      if (mounted && generation == session)
        setState(() => changingGameSharing = false);
    }
  }

  AccountSessionApi? get _accountSessions =>
      api is AccountSessionApi ? api as AccountSessionApi : null;

  Future<void> _revokeOtherSessions() async {
    final session = _accountSessions;
    final context = navigator.currentContext;
    final g = generation;
    if (session?.canRevokeOtherSessions != true ||
        context == null ||
        account == null)
      return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Sign out other devices?'),
        content: const Text(
          'MineCord will end your other sign-ins. You’ll stay signed in here.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Sign out other devices'),
          ),
        ],
      ),
    );
    if (!mounted || g != generation || confirmed != true || account == null)
      return;
    try {
      await session!.revokeOtherSessions();
      if (mounted && g == generation) {
        setState(() => status = 'Other devices signed out.');
      }
    } catch (_) {
      if (mounted && g == generation) {
        setState(
          () => status = 'MineCord couldn’t confirm the sign-outs. Try again.',
        );
      }
    }
  }

  void openAccountSettings(String section) {
    if (!mounted || account == null) return;
    final accountKey = ValueKey(
      label(account?['id'], label(account?['username'])),
    );
    if (section == 'winter-appearance') {
      unawaited(_chooseAppearance());
    } else if (section == 'performance') {
      unawaited(_choosePerformanceMode());
    } else if (section == 'windows-desktop' &&
        !kIsWeb &&
        defaultTargetPlatform == TargetPlatform.windows) {
      unawaited(
        navigator.currentState?.push<void>(
          MaterialPageRoute(builder: (_) => const WindowsDesktopSettings()),
        ),
      );
    } else if (section == 'game-detection') {
      unawaited(toggleWindowsGameSharing());
    } else if (section == 'message-alerts') {
      unawaited(toggleMessageAlerts());
    } else if (section == 'password' && api is AccountPasswordApi) {
      unawaited(
        navigator.currentState?.push<void>(
          MaterialPageRoute(
            builder: (_) => AccountPasswordScreen(
              key: accountKey,
              api: api as AccountPasswordApi,
            ),
          ),
        ),
      );
    } else if (section == 'revoke-other-sessions') {
      unawaited(_revokeOtherSessions());
    } else if (section == 'moderation-review') {
      final review = moderation;
      if (review?.canReviewReports != true) return;
      unawaited(
        navigator.currentState?.push<void>(
          MaterialPageRoute(
            builder: (_) =>
                ModerationReviewScreen(key: accountKey, api: review!),
          ),
        ),
      );
    } else if (section == 'community-rules') {
      final context = navigator.currentContext;
      if (context != null) unawaited(showCommunityRules(context));
    } else if (section == 'privacy' && api is MessagingPrivacyApi) {
      unawaited(
        navigator.currentState?.push<void>(
          MaterialPageRoute(
            builder: (_) => MessagingPrivacyScreen(
              key: accountKey,
              api: api as MessagingPrivacyApi,
            ),
          ),
        ),
      );
    } else if (section == 'minecraft' && api is MinecraftHubApi) {
      unawaited(
        navigator.currentState?.push<void>(
          MaterialPageRoute(
            builder: (_) => MinecraftHubScreen(
              key: accountKey,
              api: api as MinecraftHubApi,
            ),
          ),
        ),
      );
    } else if (section == 'quests' && transport != null) {
      final quests = transport!.quests;
      final activeGeneration = generation;
      unawaited(
        navigator.currentState?.push<void>(
          MaterialPageRoute(
            builder: (_) => NativeQuestsScreen(
              key: accountKey,
              quests: quests,
              onBadgeChanged: (remaining) {
                if (!mounted ||
                    activeGeneration != generation ||
                    account == null)
                  return;
                _questBadgeRequest++;
                setState(() => _newQuestRewards = remaining);
                unawaited(_refreshQuestBadge());
              },
            ),
          ),
        ),
      );
    } else if (section == 'shop' && transport != null) {
      final shop = transport!.shop;
      unawaited(
        navigator.currentState?.push<void>(
          MaterialPageRoute(
            builder: (_) => NativeShopScreen(key: accountKey, shop: shop),
          ),
        ),
      );
    } else if (section == 'pets' && transport != null) {
      final client = transport!;
      unawaited(
        navigator.currentState?.push<void>(
          MaterialPageRoute(
            builder: (_) => PetScreen(
              key: accountKey,
              load: client.fetchCompanion,
              save: client.updateCompanion,
            ),
          ),
        ),
      );
    } else if (section == 'presence' && transport != null) {
      final presence = transport!.presence;
      unawaited(
        navigator.currentState?.push<void>(
          MaterialPageRoute(
            builder: (_) => Scaffold(
              appBar: AppBar(title: const Text('Rich Presence')),
              body: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 640),
                  child: MineCordPresencePanel(
                    key: accountKey,
                    api: presence,
                    onSharingDisabled: () {
                      final detector = gameSharing;
                      if (detector != null) {
                        unawaited(
                          detector.stop().whenComplete(() {
                            if (mounted) setState(() {});
                          }),
                        );
                      }
                    },
                  ),
                ),
              ),
            ),
          ),
        ),
      );
    }
  }

  Future<void> findConversation(BuildContext context) async {
    final currentGeneration = generation;
    final groups = transport?.groups;
    final result = await showDialog<ConversationSearchEntry>(
      context: context,
      builder: (_) => ConversationSearchDialog(
        entries: [
          for (final thread in direct)
            ConversationSearchEntry(
              kind: ConversationSearchKind.direct,
              id: thread.id,
              title: thread.name,
              subtitle: '@${thread.id}',
            ),
          for (final thread in channels)
            ConversationSearchEntry(
              kind: ConversationSearchKind.channel,
              id: thread.id,
              title: thread.name,
              subtitle: thread.serverName,
              serverId: thread.serverId,
            ),
        ],
        loadGroups: groups == null
            ? null
            : () async {
                final directory = await groups.directory();
                if (!mounted ||
                    currentGeneration != generation ||
                    directory.username.toLowerCase() !=
                        label(account?['username']).toLowerCase()) {
                  return [];
                }
                return [
                  for (final group in directory.groups)
                    ConversationSearchEntry(
                      kind: ConversationSearchKind.group,
                      id: group.id,
                      title: group.name,
                      subtitle: 'Group chat',
                    ),
                ];
              },
      ),
    );
    if (!mounted ||
        currentGeneration != generation ||
        account == null ||
        result == null) {
      return;
    }
    switch (result.kind) {
      case ConversationSearchKind.direct:
        final directThread = direct
            .where((row) => row.id == result.id)
            .firstOrNull;
        if (directThread != null) open(directThread);
      case ConversationSearchKind.channel:
        final channel = channels
            .where(
              (row) => row.id == result.id && row.serverId == result.serverId,
            )
            .firstOrNull;
        if (channel != null) open(channel);
      case ConversationSearchKind.group:
        await openInboxGroup(result.id);
    }
  }

  void openInboxDirect(String peer) {
    final name = peer.toLowerCase();
    open(
      direct.where((thread) => thread.id.toLowerCase() == name).firstOrNull ??
          _Thread(peer, peer),
    );
  }

  Future<void> openInboxGroup(String groupId) async {
    final groups = transport?.groups;
    final active = generation;
    if (groups == null || account == null) return;
    try {
      final directory = await groups.directory();
      if (!mounted || active != generation || account == null) return;
      final target = directory.groups
          .where((group) => group.id == groupId)
          .firstOrNull;
      if (target == null) {
        setState(() => status = 'That group chat is no longer available.');
        return;
      }
      await navigator.currentState?.push<void>(
        MaterialPageRoute(
          builder: (_) => GroupConversationScreen(chat: groups, group: target),
        ),
      );
    } catch (_) {
      if (mounted && active == generation && account != null) {
        setState(
          () => status = 'Could not open that group chat. Try the group list.',
        );
      }
    }
  }

  MineCordApi get api => widget.api;

  @override
  void dispose() {
    _timeoutBanner?.cancel();
    unawaited(events?.cancel() ?? Future<void>.value());
    unawaited(_contactPrivacyEvents?.cancel() ?? Future<void>.value());
    friendActivity.dispose();
    if (transport != null) {
      WidgetsBinding.instance.removeObserver(this);
    }
    messageAlerts?.startSession(null);
    nativeCalls?.dispose();
    multiplayer?.dispose();
    onlineSnake?.dispose();
    onlineFlappy?.dispose();
    onlinePaintball?.dispose();
    onlineTicTacToe?.dispose();
    if (browserAuth != null) {
      browserChannel.setMethodCallHandler(null);
      browserAuth?.cancelPending();
      pendingBrowserUrl = null;
    }
    final detector = gameSharing;
    if (detector == null) {
      api.close();
    } else {
      unawaited(detector.stop().whenComplete(api.close));
    }
    inbox?.dispose();
    username.dispose();
    password.dispose();
    composer.dispose();
    super.dispose();
  }

  static String label(Object? value, [String fallback = '']) =>
      value is String && value.isNotEmpty ? value : fallback;

  static const browserProviders = [
    PopupMenuItem(
      value: NativeOAuthProvider.google,
      child: Text('Continue with Google'),
    ),
    PopupMenuItem(
      value: NativeOAuthProvider.microsoft,
      child: Text('Continue with Microsoft'),
    ),
    PopupMenuItem(
      value: NativeOAuthProvider.github,
      child: Text('Continue with GitHub'),
    ),
  ];

  Future<bool> enableWindowsBrowserSignIn() async {
    if (defaultTargetPlatform != TargetPlatform.windows) return true;
    try {
      return await browserChannel.invokeMethod<bool>('enableForSignIn') == true;
    } on MissingPluginException {
      return false;
    } on PlatformException {
      return false;
    }
  }

  Future<void> startBrowserSignIn(
    NativeOAuthProvider provider, {
    bool open = true,
  }) async {
    final flow = browserAuth;
    if (flow == null ||
        !browserAvailable ||
        signingIn ||
        browserAwaiting ||
        account != null)
      return;
    final attempt = ++browserAttempt;
    setState(() {
      browserAwaiting = true;
      pendingBrowserUrl = null;
      status = open
          ? 'Finish signing in in your browser, then return to MineCord.'
          : 'Preparing your browser sign-in link…';
    });
    try {
      final ready = await enableWindowsBrowserSignIn();
      if (!mounted || !browserAwaiting || attempt != browserAttempt) return;
      if (!ready) {
        setState(() {
          browserAwaiting = false;
          status =
              'Windows could not enable browser sign-in for this copy. Use password sign-in or MineCord in your browser.';
        });
        return;
      }
      final url = await flow.begin(provider, open: open);
      if (!mounted ||
          !browserAwaiting ||
          attempt != browserAttempt ||
          url == null) {
        return;
      }
      if (!open) await Clipboard.setData(ClipboardData(text: url.toString()));
      if (!mounted || !browserAwaiting || attempt != browserAttempt) return;
      setState(() {
        pendingBrowserUrl = url;
        if (!open)
          status =
              'Sign-in link copied. Open it in your browser on this device.';
      });
    } on NativeOAuthStartException catch (error) {
      if (!mounted || !browserAwaiting || attempt != browserAttempt) return;
      setState(() {
        status = error.toString();
        browserAwaiting = false;
        pendingBrowserUrl = null;
      });
    } on PlatformException {
      if (!mounted || !browserAwaiting || attempt != browserAttempt) return;
      flow.cancelPending();
      setState(() {
        status =
            'Could not copy the sign-in link. Try opening the browser instead.';
        browserAwaiting = false;
        pendingBrowserUrl = null;
      });
    }
  }

  void cancelBrowserSignIn() {
    if (browserAuth?.cancelPending() != true) return;
    browserAttempt++;
    setState(() {
      browserAwaiting = false;
      pendingBrowserUrl = null;
      status = null;
    });
  }

  Future<bool> receiveBrowserSignIn(String link) async {
    if (!mounted || !browserAwaiting || account != null || signingIn)
      return false;
    final flow = browserAuth;
    if (flow == null) return false;
    final attempt = browserAttempt;
    final result = await flow.handleCallback(link);
    if (!mounted ||
        attempt != browserAttempt ||
        !browserAwaiting ||
        result.status == NativeOAuthCallbackStatus.ignored)
      return false;
    setState(() {
      browserAwaiting = false;
      pendingBrowserUrl = null;
      status = switch (result.status) {
        NativeOAuthCallbackStatus.signedIn => null,
        NativeOAuthCallbackStatus.cancelled => 'Browser sign-in was cancelled.',
        NativeOAuthCallbackStatus.accountBanned =>
          'This account cannot sign in.',
        NativeOAuthCallbackStatus.expired =>
          'The return link expired. Start sign-in again.',
        _ => 'Could not finish browser sign-in. Try again.',
      };
    });
    if (result.account case final signedIn?) {
      generation++;
      unawaited(activateAccount(signedIn));
    }
    return true;
  }

  Future<void> openRegistration() async {
    if (api is! AccountOnboardingApi ||
        signingIn ||
        browserAwaiting ||
        account != null)
      return;
    final current = ++generation;
    final profile = await navigator.currentState?.push<MineCordRecord>(
      MaterialPageRoute(
        builder: (_) =>
            NativeRegistrationScreen(api: api as AccountOnboardingApi),
      ),
    );
    if (profile != null && mounted && current == generation) {
      await activateAccount(profile);
    }
  }

  Future<void> activateAccount(MineCordRecord result) async {
    password.clear();
    final waitingForRules =
        result['requiresGuidelines'] == true && api is AccountOnboardingApi;
    final username = label(result['username']);
    if (waitingForRules) {
      setState(() => account = result);
      return;
    }
    inbox?.startSession(username);
    friendActivity.startSession(username);
    nativeCalls?.setAccount(username);
    messageAlerts?.startSession(username);
    final client = transport;
    multiplayer?.dispose();
    onlineSnake?.dispose();
    onlineFlappy?.dispose();
    onlinePaintball?.dispose();
    onlineTicTacToe?.dispose();
    final desktop = const {
      TargetPlatform.windows,
      TargetPlatform.macOS,
      TargetPlatform.linux,
    }.contains(defaultTargetPlatform);
    setState(() {
      account = result;
      _newQuestRewards = false;
      multiplayer = client != null && desktop
          ? NativeMultiplayerController(client.multiplayer, username: username)
          : null;
      onlineSnake = client != null && desktop
          ? NativeOnlineSnakeController(client.onlineSnake, username: username)
          : null;
      onlineFlappy = client != null && desktop
          ? NativeOnlineFlappyController(
              client.onlineFlappy,
              username: username,
            )
          : null;
      onlinePaintball = client != null && desktop
          ? NativeOnlinePaintballController(
              client.onlinePaintball,
              username: username,
            )
          : null;
      onlineTicTacToe = client != null
          ? NativeOnlineTicTacToeController(
              client.onlineTicTacToe,
              username: username,
            )
          : null;
    });
    unawaited(_refreshQuestBadge());
    await loadDirectory();
  }

  Future<void> _refreshQuestBadge() async {
    final client = transport;
    if (client == null || account == null) return;
    final activeGeneration = generation;
    final request = ++_questBadgeRequest;
    try {
      final directory = await client.quests.fetchDirectory();
      if (!mounted ||
          generation != activeGeneration ||
          request != _questBadgeRequest)
        return;
      setState(
        () =>
            _newQuestRewards = directory.autoClaims && directory.hasNewRewards,
      );
    } catch (_) {
      // Keep the last server-confirmed badge until the next reward or refresh.
    }
  }

  Future<void> signIn() async {
    if (signingIn ||
        browserAwaiting ||
        username.text.trim().isEmpty ||
        password.text.isEmpty) {
      return;
    }
    final g = ++generation;
    _removedMessages.clear();
    _timeoutBanner?.cancel();
    _serverTimeouts.replace(null, DateTime.now());
    setState(() {
      signingIn = true;
      status = null;
    });
    try {
      final result = await api.login(username.text.trim(), password.text);
      if (!mounted || generation != g) return;
      await activateAccount(result);
    } catch (_) {
      if (mounted && generation == g) {
        setState(
          () => status =
              'Sign-in failed. Check your username, password, and connection.',
        );
      }
    } finally {
      if (mounted && generation == g) setState(() => signingIn = false);
    }
  }

  Future<void> loadDirectory() async {
    if (loadingDirectory || account == null) return;
    final g = generation;
    setState(() {
      loadingDirectory = true;
      status = null;
    });
    try {
      final snapshot = await transport?.fetchDirectory();
      final friends = snapshot?.friends ?? await api.fetchFriends();
      final servers = snapshot?.servers ?? await api.fetchServers();
      final nextDirect = <_Thread>[
        for (final f in friends)
          if (label(f['username']).isNotEmpty)
            _Thread(
              label(f['username']),
              label(f['displayName'], label(f['username'])),
            ),
      ];
      final nextChannels = <_Thread>[
        for (final s in servers)
          if (label(s['id']).isNotEmpty && s['channels'] is List)
            for (final c in s['channels'] as List)
              if (c is Map && label(c['id']).isNotEmpty && c['type'] != 'voice')
                _Thread(
                  label(c['id']),
                  label(c['name'], 'Channel'),
                  serverId: label(s['id']),
                  serverName: label(s['name'], 'Server'),
                ),
      ];
      if (!mounted || g != generation) return;
      setState(() {
        direct = nextDirect.toSet().toList();
        channels = nextChannels.toSet().toList();
        acceptedCallPeers = {
          for (final friend in friends)
            if (friend['isFriend'] == true &&
                label(friend['username']).isNotEmpty)
              label(friend['username']).toLowerCase(): label(
                friend['username'],
              ),
        };
      });
    } catch (_) {
      if (mounted && g == generation) {
        setState(
          () => status = 'Could not load conversations. Use Refresh to retry.',
        );
      }
    } finally {
      if (mounted && g == generation) setState(() => loadingDirectory = false);
    }
  }

  int _clearAccount({required bool busy, String? message}) {
    final g = ++generation;
    if (defaultTargetPlatform == TargetPlatform.android) {
      final playerRoute = _localPlayerRoute;
      if (playerRoute != null && playerRoute.isActive) {
        playerRoute.navigator?.removeRoute(playerRoute);
      }
      unawaited(clearNativePlayer());
    }
    inbox?.startSession(null);
    friendActivity.startSession(null);
    nativeCalls?.setAccount(null);
    messageAlerts?.startSession(null);
    multiplayer?.dispose();
    onlineSnake?.dispose();
    onlineFlappy?.dispose();
    onlinePaintball?.dispose();
    onlineTicTacToe?.dispose();
    setState(() {
      _contactPrivacySaving = false;
      signingIn = busy;
      account = null;
      multiplayer = null;
      onlineSnake = null;
      onlineFlappy = null;
      onlinePaintball = null;
      onlineTicTacToe = null;
      _newQuestRewards = false;
      selected = null;
      history = [];
      _historyReady = false;
      direct = [];
      acceptedCallPeers = {};
      channels = [];
      drafts.clear();
      composer.clear();
      loading = false;
      loadingDirectory = false;
      openingDirect = false;
      requestingAlerts = false;
      changingGameSharing = false;
      sending = false;
      _pendingSend = null;
      showingChat = false;
      status = message;
    });
    return g;
  }

  Future<void> signOut() async {
    if (signingIn) return;
    final g = _clearAccount(busy: true);
    try {
      await gameSharing?.stop();
      await api.logout();
    } catch (_) {
      if (mounted && g == generation) {
        setState(
          () => status =
              'Signed out locally. The server could not confirm sign-out.',
        );
      }
    } finally {
      if (mounted && g == generation) setState(() => signingIn = false);
    }
  }

  Future<void> startDirect(BuildContext context) async {
    if (openingDirect || account == null) return;
    final g = generation;
    setState(() => openingDirect = true);
    try {
      var input = '';
      final peer = await showDialog<String>(
        context: context,
        builder: (context) => StatefulBuilder(
          builder: (context, update) => AlertDialog(
            title: const Text('New direct message'),
            content: TextField(
              autofocus: true,
              autocorrect: false,
              enableSuggestions: false,
              maxLength: 32,
              decoration: const InputDecoration(labelText: 'Exact username'),
              onChanged: (value) => update(() => input = value.trim()),
              onSubmitted: (_) {
                if (input.isNotEmpty) Navigator.of(context).pop(input);
              },
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.of(context).pop(),
                child: const Text('Cancel'),
              ),
              FilledButton(
                onPressed: input.isEmpty
                    ? null
                    : () => Navigator.of(context).pop(input),
                child: const Text('Open conversation'),
              ),
            ],
          ),
        ),
      );
      if (peer == null || !mounted || g != generation) return;
      final existing = direct
          .where((thread) => thread.id.toLowerCase() == peer.toLowerCase())
          .firstOrNull;
      if (existing != null) {
        open(existing);
        return;
      }
      if (peer.toLowerCase() == label(account?['username']).toLowerCase()) {
        setState(() => status = 'Enter another MineCord username.');
        return;
      }
      final initial = await api.fetchDirectMessages(peer);
      if (!mounted || g != generation) return;
      final thread = _Thread(peer, peer);
      open(thread, initial: initial);
    } catch (_) {
      if (mounted && g == generation) {
        setState(
          () => status =
              'This direct conversation could not be opened. Check the exact username and try again.',
        );
      }
    } finally {
      if (mounted && g == generation) setState(() => openingDirect = false);
    }
  }

  void open(_Thread thread, {List<MineCordRecord>? initial}) {
    if (initial == null && selected == thread) {
      // The desktop sidebar remains visible next to the active conversation.
      // Clicking its selected row should not clear history or restart a read.
      if (showingChat && (loading || _historyReady)) return;
      final resumeWithHistory = _historyReady;
      setState(() {
        showingChat = true;
        status = null;
      });
      // The phone back button only hid this conversation. Reuse that same
      // in-memory view for the first frame, then reconcile with the server.
      unawaited(loadHistory(thread, quiet: resumeWithHistory, markRead: true));
      return;
    }
    if (selected != null) drafts[selected!] = composer.text;
    setState(() {
      selected = thread;
      history = initial ?? [];
      _historyReady = initial != null;
      if (initial != null) {
        historyRequest++;
        loading = false;
      }
      composer.text = drafts[thread] ?? '';
      showingChat = true;
      status = null;
    });
    _scheduleTimeoutBanner();
    if (initial == null) {
      unawaited(loadHistory(thread));
    } else {
      markDirectRead(thread);
    }
  }

  Future<void> loadHistory(
    _Thread thread, {
    bool quiet = false,
    bool markRead = false,
  }) async {
    final g = generation, r = ++historyRequest;
    final previousIds = history.map((item) => item['id']).toSet();
    if (!quiet) setState(() => loading = true);
    try {
      final result = thread.serverId == null
          ? await api.fetchDirectMessages(thread.id)
          : await api.fetchChannelMessages(thread.serverId!, thread.id);
      if (!mounted ||
          g != generation ||
          r != historyRequest ||
          selected != thread)
        return;
      final fetchedIds = result.map((item) => item['id']).toSet();
      final arrived = history.where(
        (item) =>
            !previousIds.contains(item['id']) &&
            !fetchedIds.contains(item['id']),
      );
      setState(() {
        history = [...result, ...arrived]
            .where(
              (row) => !_removedMessages.contains(_scope(thread), row['id']),
            )
            .toList();
        _historyReady = true;
      });
      if (!quiet || markRead) markDirectRead(thread);
    } catch (_) {
      if ((!quiet || markRead) &&
          mounted &&
          g == generation &&
          r == historyRequest) {
        setState(
          () => status = quiet
              ? 'Could not refresh messages. Showing previously loaded messages.'
              : 'Could not load messages. Use Refresh to retry.',
        );
      }
    } finally {
      if (mounted && g == generation && r == historyRequest && loading) {
        setState(() => loading = false);
      }
    }
  }

  Future<void> send() async {
    final thread = selected, raw = composer.text;
    if (thread == null || raw.trim().isEmpty || sending) return;
    final g = generation;
    setState(() {
      sending = true;
      _pendingSend = (thread: thread, text: raw.trim());
      status = null;
    });
    try {
      final saved = thread.serverId == null
          ? await api.sendDirectMessage(thread.id, raw.trim())
          : await api.sendChannelMessage(
              thread.serverId!,
              thread.id,
              raw.trim(),
            );
      if (!mounted || g != generation) return;
      setState(() => _pendingSend = null);
      if (selected == thread && composer.text == raw) {
        composer.clear();
        drafts.remove(thread);
      } else if (selected != thread && drafts[thread] == raw) {
        drafts.remove(thread);
      }
      if (selected == thread) {
        if (saved != null &&
            label(saved['from']).toLowerCase() ==
                label(account?['username']).toLowerCase()) {
          appendLive(saved);
        } else {
          await loadHistory(thread, quiet: true);
        }
      }
      if (!mounted || g != generation) return;
      if (thread.serverId == null &&
          !direct.any(
            (known) => known.id.toLowerCase() == thread.id.toLowerCase(),
          )) {
        setState(() => direct = [...direct, thread]);
      }
    } catch (_) {
      if (mounted && g == generation && selected == thread) {
        setState(
          () => status =
              'Send was not confirmed. Check the conversation before retrying; your draft is still here.',
        );
      }
    } finally {
      if (mounted && g == generation) {
        setState(() {
          sending = false;
          _pendingSend = null;
        });
      }
    }
  }

  Widget get notice => status == null
      ? const SizedBox.shrink()
      : Padding(
          padding: const EdgeInsets.all(12),
          child: Semantics(liveRegion: true, child: Text(status!)),
        );

  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'MineCord',
    navigatorKey: navigator,
    builder: (context, child) => MineCordPerformance(
      mode: _performanceMode,
      foreground: _foreground,
      child: TickerMode(
        enabled: _foreground,
        child: child ?? const SizedBox.shrink(),
      ),
    ),
    themeMode: mode,
    theme: _themes[_appearance.theme]!.light,
    darkTheme: _themes[_appearance.theme]!.dark,
    home: SafeArea(
      child: LayoutBuilder(
        builder: (context, constraints) {
          final wide = constraints.maxWidth >= 710;
          return Scaffold(
            appBar: AppBar(
              leading: account != null && !wide && showingChat
                  ? BackButton(
                      onPressed: () => setState(() => showingChat = false),
                    )
                  : Padding(
                      padding: const EdgeInsets.all(10),
                      child: Image.asset(
                        'assets/minecord.png',
                        semanticLabel: 'MineCord white cube',
                      ),
                    ),
              title: Text(
                account != null && !wide && showingChat
                    ? selected?.name ?? 'MineCord'
                    : 'MineCord',
              ),
              actions: account?['requiresGuidelines'] == true
                  ? []
                  : [
                      if (account == null)
                        IconButton(
                          tooltip: 'Performance settings',
                          icon: const Icon(Icons.speed_outlined),
                          onPressed: _choosePerformanceMode,
                        ),
                      if (iosTestUpdates != null)
                        IconButton(
                          tooltip: iosTestUpdate == null
                              ? 'Test build updates'
                              : 'New test build',
                          onPressed: iosUpdateBusy ? null : showIosTestUpdate,
                          icon: Badge(
                            isLabelVisible: iosTestUpdate != null,
                            child: const Icon(Icons.system_update_outlined),
                          ),
                        ),
                      if (updateEnabled)
                        IconButton(
                          tooltip: androidUpdate == null
                              ? 'Updates'
                              : 'Update available',
                          onPressed: updateBusy ? null : showAndroidUpdate,
                          icon: Badge(
                            isLabelVisible: androidUpdate != null,
                            child: const Icon(Icons.system_update_outlined),
                          ),
                        ),
                      if (account != null)
                        Builder(
                          builder: (context) => IconButton(
                            tooltip: 'Find a conversation',
                            icon: const Icon(Icons.search),
                            onPressed: () =>
                                unawaited(findConversation(context)),
                          ),
                        ),
                      if (account != null && inbox != null)
                        NativeInboxButton(
                          controller: inbox!,
                          openDirect: openInboxDirect,
                          openGroup: (id) => unawaited(openInboxGroup(id)),
                        ),
                      if (account != null && api is MessagingPrivacyApi)
                        PopupMenuButton<String>(
                          tooltip: 'Account settings',
                          icon: const Icon(Icons.settings_outlined),
                          itemBuilder: (_) => [
                            if (_accountSessions?.canRevokeOtherSessions ==
                                true)
                              const PopupMenuItem(
                                value: 'revoke-other-sessions',
                                child: Text('Sign out other devices'),
                              ),
                            if (moderation?.canReviewReports == true)
                              const PopupMenuItem(
                                value: 'moderation-review',
                                child: Text('Moderation review'),
                              ),
                            const PopupMenuItem(
                              value: 'performance',
                              child: Text('Performance'),
                            ),
                            const PopupMenuItem(
                              value: 'winter-appearance',
                              child: Text('Winter appearance'),
                            ),
                            if (!kIsWeb &&
                                defaultTargetPlatform == TargetPlatform.windows)
                              const PopupMenuItem(
                                value: 'windows-desktop',
                                child: Text('Windows desktop'),
                              ),
                            if (gameSharing case final detector?)
                              PopupMenuItem(
                                value: 'game-detection',
                                enabled: !changingGameSharing,
                                child: Text(
                                  detector.enabled
                                      ? 'Turn off Windows Minecraft detection'
                                      : 'Detect Minecraft on this PC',
                                ),
                              ),
                            if (messageAlerts case final alerts?)
                              PopupMenuItem(
                                value: 'message-alerts',
                                enabled: !requestingAlerts,
                                child: Text(
                                  alerts.enabled
                                      ? 'Turn off message alerts'
                                      : 'Turn on message alerts for this sign-in',
                                ),
                              ),
                            if (transport != null)
                              const PopupMenuItem(
                                value: 'pets',
                                child: Text('Companion Pets'),
                              ),
                            const PopupMenuItem(
                              value: 'privacy',
                              child: Text('Messaging privacy'),
                            ),
                            const PopupMenuItem(
                              value: 'community-rules',
                              child: Text('Community rules'),
                            ),
                            if (api is AccountPasswordApi)
                              const PopupMenuItem(
                                value: 'password',
                                child: Text('Change password'),
                              ),
                            if (api is MinecraftHubApi)
                              const PopupMenuItem(
                                value: 'minecraft',
                                child: Text('Minecraft accounts & worlds'),
                              ),
                            if (transport != null)
                              PopupMenuItem(
                                value: 'quests',
                                child: Row(
                                  children: [
                                    const Icon(Icons.assignment_outlined),
                                    const SizedBox(width: 8),
                                    const Text('Quests'),
                                    if (_newQuestRewards) ...[
                                      const SizedBox(width: 8),
                                      const NativeQuestRewardBadge(
                                        hasNewRewards: true,
                                      ),
                                    ],
                                  ],
                                ),
                              ),
                            if (transport != null)
                              const PopupMenuItem(
                                value: 'shop',
                                child: Text('Shop & inventory'),
                              ),
                            if (transport != null)
                              const PopupMenuItem(
                                value: 'presence',
                                child: Text('Rich Presence'),
                              ),
                          ],
                          onSelected: openAccountSettings,
                        ),
                      IconButton(
                        tooltip: 'Switch theme',
                        icon: const Icon(Icons.contrast),
                        onPressed: () => setState(() {
                          mode = Theme.of(context).brightness == Brightness.dark
                              ? ThemeMode.light
                              : ThemeMode.dark;
                        }),
                      ),
                      if (account != null)
                        IconButton(
                          tooltip: 'Refresh',
                          icon: const Icon(Icons.refresh),
                          onPressed: () {
                            if (selected != null && (wide || showingChat)) {
                              unawaited(loadHistory(selected!));
                            }
                            unawaited(loadDirectory());
                          },
                        ),
                    ],
            ),
            bottomNavigationBar:
                account != null &&
                    account?['requiresGuidelines'] != true &&
                    nativeCalls != null
                ? NativeCallPanel(calls: nativeCalls!)
                : null,
            body: account == null
                ? signInView()
                : account?['requiresGuidelines'] == true &&
                      api is AccountOnboardingApi
                ? NativeCommunityOnboarding(
                    key: ValueKey(account?['id']),
                    api: api as AccountOnboardingApi,
                    username: label(account?['username']),
                    canChooseUsername:
                        account?['canChooseOnboardingUsername'] == true,
                    onComplete: (profile) =>
                        unawaited(activateAccount(profile)),
                    onSignOut: () => unawaited(signOut()),
                  )
                : wide
                ? Row(
                    children: [
                      SizedBox(width: 278, child: directory()),
                      const VerticalDivider(width: 1),
                      Expanded(child: chat()),
                    ],
                  )
                : showingChat
                ? chat()
                : directory(),
          );
        },
      ),
    ),
  );

  Widget signInView() => Center(
    child: SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 380),
        child: AutofillGroup(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text(
                'Sign in to MineCord',
                style: TextStyle(fontSize: 27, fontWeight: FontWeight.bold),
              ),
              const SizedBox(height: 8),
              const Text(
                'Standalone preview • Use your MineCord username and password.',
              ),
              const SizedBox(height: 20),
              TextField(
                controller: username,
                enabled: !signingIn && !browserAwaiting,
                autofillHints: const [AutofillHints.username],
                textInputAction: TextInputAction.next,
                decoration: const InputDecoration(
                  labelText: 'Username',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: password,
                enabled: !signingIn && !browserAwaiting,
                obscureText: true,
                autocorrect: false,
                enableSuggestions: false,
                autofillHints: const [AutofillHints.password],
                onSubmitted: (_) => unawaited(signIn()),
                decoration: const InputDecoration(
                  labelText: 'Password',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 14),
              FilledButton(
                onPressed: signingIn || browserAwaiting ? null : signIn,
                child: Text(signingIn ? 'Signing in…' : 'Sign in'),
              ),
              if (api is AccountOnboardingApi && !browserAwaiting)
                TextButton(
                  onPressed: signingIn ? null : openRegistration,
                  child: const Text('Create account'),
                ),
              if (browserAvailable && !browserAwaiting) ...[
                if (defaultTargetPlatform == TargetPlatform.windows)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 8),
                    child: Text(
                      'Your browser opens to sign in, then Windows returns you to this preview.',
                      textAlign: TextAlign.center,
                    ),
                  ),
                for (final provider in browserProviders)
                  OutlinedButton(
                    onPressed: signingIn
                        ? null
                        : () => unawaited(startBrowserSignIn(provider.value!)),
                    child: provider.child,
                  ),
              ],
              if (browserAvailable && !browserAwaiting)
                PopupMenuButton<NativeOAuthProvider>(
                  enabled: !signingIn,
                  tooltip: 'Copy sign-in link',
                  onSelected: (provider) =>
                      startBrowserSignIn(provider, open: false),
                  child: const Padding(
                    padding: EdgeInsets.all(12),
                    child: Center(child: Text('Copy sign-in link')),
                  ),
                  itemBuilder: (_) => browserProviders,
                ),
              if (browserAwaiting) ...[
                if (pendingBrowserUrl case final url?)
                  TextButton(
                    onPressed: () async {
                      await Clipboard.setData(
                        ClipboardData(text: url.toString()),
                      );
                      if (mounted && browserAwaiting) {
                        setState(() => status = 'Sign-in link copied.');
                      }
                    },
                    child: const Text('Copy sign-in link'),
                  ),
                TextButton(
                  onPressed: cancelBrowserSignIn,
                  child: const Text('Cancel browser sign-in'),
                ),
              ],
              TextButton(
                onPressed: _chooseAppearance,
                child: const Text('Winter appearance'),
              ),
              if (_appearance.theme != MineCordAppearance.classic)
                WinterWelcome(snowfall: _appearance.snowfall),
              notice,
            ],
          ),
        ),
      ),
    ),
  );

  Future<void> chooseGroupCall(BuildContext context) async {
    final calls = nativeCalls;
    if (calls == null || !calls.canUseGroups || calls.session != null) return;
    final g = generation;
    final friends = acceptedCallPeers.values.toList()..sort();
    final chosen = <String>{};
    final media = await showDialog<NativeCallMedia>(
      context: context,
      builder: (dialog) => StatefulBuilder(
        builder: (context, setDialogState) => AlertDialog(
          title: const Text('Start a group call'),
          content: SizedBox(
            width: 340,
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 280),
              child: ListView(
                shrinkWrap: true,
                children: [
                  const Text(
                    'Choose 2–9 friends. Friends must be online to ring.',
                  ),
                  for (final friend in friends)
                    CheckboxListTile(
                      title: Text(friend),
                      value: chosen.contains(friend),
                      onChanged: chosen.contains(friend) || chosen.length < 9
                          ? (checked) => setDialogState(() {
                              if (checked == true) {
                                chosen.add(friend);
                              } else {
                                chosen.remove(friend);
                              }
                            })
                          : null,
                    ),
                ],
              ),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialog),
              child: const Text('Cancel'),
            ),
            TextButton(
              onPressed: chosen.length < 2
                  ? null
                  : () => Navigator.pop(dialog, NativeCallMedia.audio),
              child: const Text('Start voice call'),
            ),
            TextButton(
              onPressed: chosen.length < 2
                  ? null
                  : () => Navigator.pop(dialog, NativeCallMedia.video),
              child: const Text('Start video call'),
            ),
          ],
        ),
      ),
    );
    if (!mounted || g != generation || media == null) return;
    await calls.startGroup(chosen.toList(growable: false), media);
  }

  ModalRoute<void>? _localPlayerRoute;

  Future<void> openLocalPlayer(BuildContext context) async {
    if (account == null || _localPlayerRoute != null) return;
    await showModalBottomSheet<void>(
      context: context,
      useRootNavigator: true,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (context) {
        _localPlayerRoute = ModalRoute.of<void>(context);
        return const NativeLocalPlayer();
      },
    );
    _localPlayerRoute = null;
  }

  Widget directory() => Column(
    children: [
      if (loadingDirectory) const LinearProgressIndicator(),
      if (!showingChat) notice,
      Expanded(
        child: ListView(
          children: [
            if (_appearance.theme != MineCordAppearance.classic)
              WinterWelcome(snowfall: _appearance.snowfall),
            if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android)
              Builder(
                builder: (context) => ListTile(
                  leading: const Icon(Icons.music_note_outlined),
                  title: const Text('MineCord Player'),
                  onTap: () => unawaited(openLocalPlayer(context)),
                ),
              ),
            Builder(
              builder: (context) => ListTile(
                title: const Text('Friends & direct messages'),
                trailing: IconButton(
                  tooltip: 'New direct message',
                  icon: const Icon(Icons.add_comment_outlined),
                  onPressed: openingDirect ? null : () => startDirect(context),
                ),
              ),
            ),
            if (direct.isEmpty && !loadingDirectory)
              const ListTile(subtitle: Text('No conversations to show yet.')),
            for (final thread in direct)
              FriendConversationTile(
                activity: friendActivity,
                username: thread.id,
                name: thread.name,
                selected: selected == thread,
                onTap: () => open(thread),
              ),
            if (transport != null)
              ListTile(
                leading: const Icon(Icons.groups_outlined),
                title: const Text('Group chats'),
                trailing: const Icon(Icons.chevron_right),
                onTap: () {
                  final groups = transport!.groups;
                  unawaited(
                    navigator.currentState?.push<void>(
                      MaterialPageRoute(
                        builder: (_) => GroupChatScreen(chat: groups),
                      ),
                    ),
                  );
                },
              ),
            if (nativeCalls case final calls?)
              ListenableBuilder(
                listenable: calls,
                builder: (context, _) => !calls.canUseGroups
                    ? const SizedBox.shrink()
                    : ListTile(
                        leading: const Icon(Icons.group_add_outlined),
                        title: const Text('Start a group call'),
                        enabled:
                            calls.session == null &&
                            acceptedCallPeers.length >= 2,
                        onTap: () => chooseGroupCall(context),
                      ),
              ),
            if (const {
              TargetPlatform.windows,
              TargetPlatform.macOS,
              TargetPlatform.linux,
            }.contains(defaultTargetPlatform))
              ListTile(
                leading: const Icon(Icons.sports_esports_outlined),
                title: const Text('Snake (solo)'),
                onTap: () => unawaited(
                  navigator.currentState?.push<void>(
                    MaterialPageRoute(
                      builder: (_) => const NativeSnakeScreen(),
                    ),
                  ),
                ),
              ),
            if (const {
              TargetPlatform.windows,
              TargetPlatform.macOS,
              TargetPlatform.linux,
            }.contains(defaultTargetPlatform))
              ListTile(
                leading: const Icon(Icons.flight_takeoff),
                title: const Text('Flappy (solo)'),
                onTap: () => unawaited(
                  navigator.currentState?.push<void>(
                    MaterialPageRoute(
                      builder: (_) => const NativeFlappyScreen(),
                    ),
                  ),
                ),
              ),
            if (const {
              TargetPlatform.windows,
              TargetPlatform.macOS,
              TargetPlatform.linux,
            }.contains(defaultTargetPlatform))
              ListTile(
                leading: const Icon(Icons.color_lens_outlined),
                title: const Text('Paintball (target arena)'),
                onTap: () => unawaited(
                  navigator.currentState?.push<void>(
                    MaterialPageRoute(
                      builder: (_) => const NativePaintballScreen(),
                    ),
                  ),
                ),
              ),
            if (onlineSnake case final snake?)
              ListenableBuilder(
                listenable: snake,
                builder: (context, child) => ListTile(
                  leading: Badge(
                    isLabelVisible: snake.hasIncomingInvite,
                    child: const Icon(Icons.sports_esports_outlined),
                  ),
                  title: const Text('Snake (online)'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => unawaited(
                    navigator.currentState?.push<void>(
                      MaterialPageRoute(
                        builder: (_) =>
                            NativeOnlineSnakeScreen(controller: snake),
                      ),
                    ),
                  ),
                ),
              ),
            if (onlineFlappy case final flappy?)
              ListenableBuilder(
                listenable: flappy,
                builder: (context, child) => ListTile(
                  leading: Badge(
                    isLabelVisible: flappy.hasIncomingInvite,
                    child: const Icon(Icons.flight_takeoff),
                  ),
                  title: const Text('Flappy (online)'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => unawaited(
                    navigator.currentState?.push<void>(
                      MaterialPageRoute(
                        builder: (_) =>
                            NativeOnlineFlappyScreen(controller: flappy),
                      ),
                    ),
                  ),
                ),
              ),
            if (onlinePaintball case final paintball?)
              ListenableBuilder(
                listenable: paintball,
                builder: (context, child) => ListTile(
                  leading: Badge(
                    isLabelVisible: paintball.hasIncomingInvite,
                    child: const Icon(Icons.color_lens_outlined),
                  ),
                  title: const Text('Paintball (online)'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => unawaited(
                    navigator.currentState?.push<void>(
                      MaterialPageRoute(
                        builder: (_) =>
                            NativeOnlinePaintballScreen(controller: paintball),
                      ),
                    ),
                  ),
                ),
              ),
            if (multiplayer case final games?)
              ListenableBuilder(
                listenable: games,
                builder: (context, child) => ListTile(
                  leading: Badge(
                    isLabelVisible: games.hasIncomingInvite,
                    child: const Icon(Icons.grid_on_outlined),
                  ),
                  title: const Text('Chess (multiplayer)'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => unawaited(
                    navigator.currentState?.push<void>(
                      MaterialPageRoute(
                        builder: (_) =>
                            NativeMultiplayerScreen(controller: games),
                      ),
                    ),
                  ),
                ),
              ),
            ListTile(
              leading: const Icon(Icons.grid_3x3_outlined),
              title: const Text('Tic-tac-toe (local two-player)'),
              onTap: () => unawaited(
                navigator.currentState?.push<void>(
                  MaterialPageRoute(
                    builder: (_) => const NativeTicTacToeScreen(),
                  ),
                ),
              ),
            ),
            if (onlineTicTacToe case final online?)
              ListenableBuilder(
                listenable: online,
                builder: (context, child) => ListTile(
                  leading: Badge(
                    isLabelVisible: online.hasIncomingInvite,
                    child: const Icon(Icons.grid_3x3_outlined),
                  ),
                  title: const Text('Tic-tac-toe (online)'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => unawaited(
                    navigator.currentState?.push<void>(
                      MaterialPageRoute(
                        builder: (_) =>
                            NativeOnlineTicTacToeScreen(controller: online),
                      ),
                    ),
                  ),
                ),
              ),
            const Divider(),
            const ListTile(title: Text('Servers & text channels')),
            for (final thread in channels)
              ListTile(
                selected: selected == thread,
                leading: const Icon(Icons.tag),
                title: Text(thread.name),
                subtitle: Text(thread.serverName),
                onTap: () => open(thread),
              ),
          ],
        ),
      ),
      const Divider(height: 1),
      ListTile(
        leading: const Icon(Icons.account_circle_outlined),
        title: Text(
          label(
            account?['displayName'],
            label(account?['username'], 'Account'),
          ),
        ),
        trailing: IconButton(
          tooltip: 'Sign out',
          icon: const Icon(Icons.logout),
          onPressed: signOut,
        ),
      ),
    ],
  );

  Future<void> reportChatMessage(
    BuildContext context,
    _Thread thread,
    String messageId,
  ) async {
    final client = reporting;
    if (client == null || !client.canReportMessage || account == null) return;
    final session = generation;
    final messenger = ScaffoldMessenger.of(context);
    final accepted = await showReportMessageDialog(
      context,
      send: (reason, description) {
        if (!mounted || generation != session || account == null) {
          throw const MineCordException('Sign in again before reporting.');
        }
        return client.reportMessage(
          channel: thread.serverId != null,
          scope: thread.serverId == null
              ? thread.id
              : '${thread.serverId}:${thread.id}',
          messageId: messageId,
          reason: reason,
          description: description,
        );
      },
    );
    if (accepted == true &&
        mounted &&
        generation == session &&
        messenger.mounted) {
      messenger.showSnackBar(const SnackBar(content: Text('Report sent.')));
    }
  }

  Future<void> reportPeer(BuildContext context, String peer) async {
    final client = api;
    if (client is! ExtendedReportingApi) return;
    final reporting = client as ExtendedReportingApi;
    if (!reporting.canReportUser || account == null) return;
    final session = generation;
    final messenger = ScaffoldMessenger.of(context);
    final accepted = await showReportMessageDialog(
      context,
      account: true,
      send: (reason, description) {
        if (!mounted || generation != session || account == null) {
          throw const MineCordException('Sign in again before reporting.');
        }
        return reporting.reportUser(peer, reason, description);
      },
    );
    if (accepted == true &&
        mounted &&
        generation == session &&
        messenger.mounted) {
      messenger.showSnackBar(const SnackBar(content: Text('Report sent.')));
    }
  }

  Future<void> _changeContactPrivacy(String action, String peer) async {
    final client = transport;
    if (client == null || account == null || _contactPrivacySaving) return;
    final confirmed = client.contactPrivacy;
    if (confirmed == null) return;
    final g = generation;
    setState(() => _contactPrivacySaving = true);
    try {
      if (action == 'block') {
        await client.setContactBlocked(peer, !confirmed.blocks(peer));
      } else if (action == 'mute') {
        await client.setContactMuted(peer, !confirmed.mutes(peer));
      }
    } catch (_) {
      if (mounted && g == generation) {
        setState(() => status = 'Could not confirm this privacy change.');
      }
    } finally {
      if (mounted && g == generation)
        setState(() => _contactPrivacySaving = false);
    }
  }

  Future<void> _reportServer(BuildContext context, String id) async {
    final reporting = moderation;
    if (reporting?.canReportServer != true || account == null) return;
    final g = generation;
    final messenger = ScaffoldMessenger.of(context);
    final accepted = await showReportMessageDialog(
      context,
      server: true,
      send: (reason, description) {
        if (!mounted || g != generation || account == null) {
          throw const MineCordException('Sign in again before reporting.');
        }
        return reporting!.reportServer(id, reason, description);
      },
    );
    if (accepted == true && mounted && g == generation && messenger.mounted) {
      messenger.showSnackBar(const SnackBar(content: Text('Report sent.')));
    }
  }

  Widget chat() {
    final thread = selected;
    if (thread == null)
      return const Center(
        child: Text('Select a conversation to start chatting.'),
      );
    final callPeer = thread.serverId == null
        ? acceptedCallPeers[thread.id.toLowerCase()]
        : null;
    final client = api;
    final canReportPeer =
        thread.serverId == null &&
        client is ExtendedReportingApi &&
        (client as ExtendedReportingApi).canReportUser;
    final timeout = _serverTimeouts.active(thread.serverId, DateTime.now());
    final privacy = thread.serverId == null ? transport?.contactPrivacy : null;
    return Column(
      children: [
        ListTile(
          leading:
              thread.serverId != null && moderation?.canReportServer == true
              ? Builder(
                  builder: (context) => IconButton(
                    tooltip: 'Report server',
                    icon: const Icon(Icons.flag_outlined),
                    onPressed: () =>
                        unawaited(_reportServer(context, thread.serverId!)),
                  ),
                )
              : privacy != null
              ? Builder(
                  builder: (context) => PopupMenuButton<String>(
                    tooltip: 'Conversation privacy',
                    enabled: !_contactPrivacySaving,
                    onSelected: (action) {
                      if (action == 'report') {
                        unawaited(reportPeer(context, thread.id));
                      } else {
                        unawaited(_changeContactPrivacy(action, thread.id));
                      }
                    },
                    itemBuilder: (_) => [
                      PopupMenuItem(
                        value: 'block',
                        child: Text(
                          privacy.blocks(thread.id)
                              ? 'Unblock direct messages'
                              : 'Block direct messages',
                        ),
                      ),
                      if (privacy.mutedUsers != null)
                        PopupMenuItem(
                          value: 'mute',
                          child: Text(
                            privacy.mutes(thread.id)
                                ? 'Unmute message alerts'
                                : 'Mute message alerts',
                          ),
                        ),
                      if (canReportPeer)
                        const PopupMenuItem(
                          value: 'report',
                          child: Text('Report user'),
                        ),
                    ],
                  ),
                )
              : canReportPeer
              ? Builder(
                  builder: (context) => IconButton(
                    tooltip: 'Report user',
                    icon: const Icon(Icons.flag_outlined),
                    onPressed: () => unawaited(reportPeer(context, thread.id)),
                  ),
                )
              : null,
          title: Text(
            thread.serverId == null ? thread.name : '# ${thread.name}',
          ),
          subtitle: thread.serverId == null ? null : Text(thread.serverName),
          trailing: callPeer == null || nativeCalls == null
              ? null
              : ListenableBuilder(
                  listenable: nativeCalls!,
                  builder: (context, _) => Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      IconButton(
                        tooltip: 'Start voice call',
                        onPressed: nativeCalls!.session != null
                            ? null
                            : () => nativeCalls!.start(
                                callPeer,
                                NativeCallMedia.audio,
                              ),
                        icon: const Icon(Icons.phone),
                      ),
                      IconButton(
                        tooltip: 'Start video call',
                        onPressed: nativeCalls!.session != null
                            ? null
                            : () => nativeCalls!.start(
                                callPeer,
                                NativeCallMedia.video,
                              ),
                        icon: const Icon(Icons.videocam),
                      ),
                    ],
                  ),
                ),
        ),
        if (timeout != null)
          Builder(
            builder: (context) => Semantics(
              liveRegion: true,
              child: ListTile(
                leading: const Icon(Icons.timer_outlined),
                title: const Text(
                  'You’re temporarily timed out in this server.',
                ),
                subtitle: Text(
                  'You can still read messages. Ends at ${MaterialLocalizations.of(context).formatTimeOfDay(TimeOfDay.fromDateTime(timeout))}.',
                ),
              ),
            ),
          ),
        if (loading) const LinearProgressIndicator(),
        notice,
        Expanded(
          child: history.isEmpty && !loading && _pendingSend?.thread != thread
              ? const Center(child: Text('No messages yet.'))
              : ChatTimeline(
                  key: ValueKey(thread),
                  itemCount:
                      history.length + (_pendingSend?.thread == thread ? 1 : 0),
                  itemBuilder: (context, index) {
                    final pending = _pendingSend;
                    if (pending != null && pending.thread == thread) {
                      if (index == 0) {
                        return ListTile(
                          key: const Key('pending-message'),
                          title: Text(pending.text),
                          subtitle: Semantics(
                            liveRegion: true,
                            child: const Text('Sending… not delivered yet'),
                          ),
                        );
                      }
                      index--;
                    }
                    final row = history[history.length - index - 1];
                    final id = label(row['id']);
                    final sender = label(row['from']);
                    final opponentMessage =
                        sender.isNotEmpty &&
                        sender.toLowerCase() !=
                            label(account?['username']).toLowerCase();
                    return ListTile(
                      title: Text(label(row['from'], 'MineCord')),
                      subtitle: SelectableText(label(row['text'])),
                      trailing:
                          id.isNotEmpty &&
                              opponentMessage &&
                              reporting?.canReportMessage == true
                          ? IconButton(
                              tooltip: 'Report message',
                              icon: const Icon(Icons.flag_outlined),
                              onPressed: () => unawaited(
                                reportChatMessage(context, thread, id),
                              ),
                            )
                          : null,
                    );
                  },
                ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 6, 12, 12),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Expanded(
                child: TextField(
                  key: const Key('composer'),
                  controller: composer,
                  minLines: 1,
                  maxLines: 4,
                  maxLength: 2000,
                  decoration: InputDecoration(
                    labelText: 'Message ${thread.name}',
                    counterText: '',
                    border: const OutlineInputBorder(),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              IconButton.filled(
                tooltip: 'Send message',
                onPressed: sending ? null : send,
                icon: const Icon(Icons.send),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _Thread {
  const _Thread(this.id, this.name, {this.serverId, this.serverName = ''});
  final String id, name, serverName;
  final String? serverId;

  @override
  bool operator ==(Object other) =>
      other is _Thread && id == other.id && serverId == other.serverId;

  @override
  int get hashCode => Object.hash(id, serverId);
}
