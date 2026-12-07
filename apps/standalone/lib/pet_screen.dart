import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'minecord_api.dart';
import 'performance_policy.dart';
import 'performance_settings.dart';

const pets = {
  'slime': 'Moss Slime',
  'fox': 'Ember Fox',
  'bee': 'Honey Bee',
  'axolotl': 'Bubble Axolotl',
  'misty': 'Misty Tabby',
  'cat': 'Moonlight Cat',
  'dog': 'Biscuit Dog',
  'wolf': 'Frost Wolf',
  'rabbit': 'Clover Rabbit',
};
const poses = {
  'idle': 'Idle',
  'walking': 'Walking',
  'running': 'Running',
  'sitting': 'Sitting',
  'sleeping': 'Sleeping',
  'jumping': 'Jumping',
  'happy': 'Happy',
  'excited': 'Excited',
  'playful': 'Playful',
};
const toys = {'ball': 'Ball', 'feather': 'Feather', 'treat': 'Treat'};
const styles = {'none': 'None', 'bandana': 'Bandana', 'flower': 'Flower'};
const premium = {
  'pet-accessory-crown': 'Shop Crown',
  'pet-accessory-bow': 'Shop Bow',
};

/// Native companion preferences use the same signed-in account as web. Saves
/// patch only changed fields rather than overwriting other devices' edits.
class PetScreen extends StatefulWidget {
  const PetScreen({super.key, required this.load, required this.save});
  final Future<MineCordRecord> Function() load;
  final Future<MineCordRecord> Function(MineCordRecord changes) save;

  @override
  State<PetScreen> createState() => _PetScreenState();
}

class _PetScreenState extends State<PetScreen> {
  final name = TextEditingController();
  MineCordRecord? prefs;
  MineCordRecord cosmetics = {};
  bool busy = false;
  String? error, reaction;
  Timer? reactionTimer;

  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void dispose() {
    reactionTimer?.cancel();
    name.dispose();
    super.dispose();
  }

  Future<void> load() => request(widget.load, syncName: true);

  Future<void> save(MineCordRecord changes) => request(
    () => widget.save(changes),
    syncName: changes.containsKey('name'),
  );

  Future<void> request(
    Future<MineCordRecord> Function() send, {
    required bool syncName,
  }) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final response = await send();
      if (!mounted) return;
      final preferences = response['preferences'];
      final accessories = response['cosmetics'];
      if (!response.containsKey('preferences') ||
          (preferences != null && preferences is! MineCordRecord) ||
          accessories is! MineCordRecord) {
        throw const FormatException('Unexpected companion response');
      }
      setState(() {
        prefs = (preferences as MineCordRecord?) ?? {};
        cosmetics = accessories;
        if (syncName) name.text = petName;
      });
    } catch (_) {
      if (mounted)
        setState(() => error = 'Could not sync companion settings. Try again.');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  String get petName => switch (prefs?['name']) {
    final String value when value.isNotEmpty => value,
    _ => 'Sprout',
  };
  bool flag(String key, [bool fallback = false]) => switch (prefs?[key]) {
    final bool value => value,
    _ => fallback,
  };
  String option(String key, Map<String, Object> values, String fallback) =>
      values.containsKey(prefs?[key]) ? prefs![key] as String : fallback;

  void play(String text) {
    reactionTimer?.cancel();
    setState(() => reaction = text);
    if (flag('soundsEnabled')) {
      unawaited(
        SystemSound.play(SystemSoundType.click).catchError((Object _) {}),
      );
    }
    reactionTimer = Timer(const Duration(milliseconds: 1300), () {
      if (mounted) setState(() => reaction = null);
    });
  }

  Widget choice(
    String label,
    String key,
    Map<String, String> options,
    String fallback,
  ) => InputDecorator(
    decoration: InputDecoration(labelText: label),
    child: DropdownButtonHideUnderline(
      child: DropdownButton<String>(
        value: option(key, options, fallback),
        isExpanded: true,
        items: [
          for (final entry in options.entries)
            DropdownMenuItem(value: entry.key, child: Text(entry.value)),
        ],
        onChanged: busy
            ? null
            : (value) {
                if (value != null) save({key: value});
              },
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final shown = flag('enabled');
    final skin = option('skin', pets, 'slime');
    final savedPose = option('animation', poses, 'idle');
    final resting = flag('resting') || savedPose == 'sleeping';
    final toy = option('toy', toys, 'ball');
    final style = option('styleAccessory', styles, 'none');
    final owned = switch (cosmetics['ownedAccessories']) {
      final List values => values.whereType<String>().where(
        premium.containsKey,
      ),
      _ => const <String>[],
    };
    final equipped = premium[cosmetics['accessory']];
    final pose = resting
        ? 'sleeping'
        : reaction != null
        ? 'jumping'
        : savedPose;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Companion Pets'),
        actions: [
          IconButton(
            tooltip: 'Refresh companion settings',
            onPressed: busy ? null : load,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: SafeArea(
        child: Align(
          alignment: Alignment.topCenter,
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 680),
            child: ListView(
              padding: const EdgeInsets.all(16),
              children: [
                if (busy) const LinearProgressIndicator(),
                if (error case final message?) ...[
                  Semantics(liveRegion: true, child: Text(message)),
                  if (prefs == null)
                    TextButton(
                      onPressed: busy ? null : load,
                      child: const Text('Try again'),
                    ),
                ],
                if (prefs != null) ...[
                  SwitchListTile(
                    title: const Text('Show companion'),
                    subtitle: const Text('Syncs across signed-in devices.'),
                    value: shown,
                    onChanged: busy
                        ? null
                        : (value) => save({'enabled': value}),
                  ),
                  if (shown)
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(12),
                        child: Column(
                          children: [
                            Text(
                              petName,
                              style: Theme.of(context).textTheme.titleLarge,
                            ),
                            InkWell(
                              onTap: busy || resting
                                  ? null
                                  : () => play('Boop!'),
                              child: Semantics(
                                label: 'Pet $petName',
                                button: true,
                                child: ExcludeSemantics(
                                  child: _PetSprite(
                                    key: ValueKey(
                                      '$skin:$pose:${flag('animationsEnabled', true)}',
                                    ),
                                    skin: skin,
                                    pose: pose,
                                    style: style,
                                    equipped: equipped,
                                    animate: flag('animationsEnabled', true),
                                  ),
                                ),
                              ),
                            ),
                            Semantics(
                              liveRegion: true,
                              child: Text(reaction ?? poses[pose]!),
                            ),
                            const SizedBox(height: 10),
                            Wrap(
                              alignment: WrapAlignment.center,
                              spacing: 8,
                              children: [
                                FilledButton.tonal(
                                  onPressed: busy || resting
                                      ? null
                                      : () => play(switch (toy) {
                                          'feather' => 'Pounce!',
                                          'treat' =>
                                            'Crunch! Thanks for the treat.',
                                          _ => 'Chasing the ball!',
                                        }),
                                  child: Text(
                                    'Play with ${toys[toy]!.toLowerCase()}',
                                  ),
                                ),
                                OutlinedButton(
                                  onPressed: busy
                                      ? null
                                      : () => save(
                                          resting
                                              ? {
                                                  'resting': false,
                                                  if (savedPose == 'sleeping')
                                                    'animation': 'idle',
                                                }
                                              : {'resting': true},
                                        ),
                                  child: Text(resting ? 'Wake' : 'Nap'),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    )
                  else
                    const Text(
                      'Your companion is hidden. You can still customize it below.',
                    ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: name,
                    enabled: !busy,
                    maxLength: 24,
                    decoration: const InputDecoration(labelText: 'Pet name'),
                  ),
                  Align(
                    alignment: AlignmentDirectional.centerEnd,
                    child: OutlinedButton(
                      onPressed: busy
                          ? null
                          : () {
                              final value = name.text.trim();
                              if (value.isEmpty ||
                                  value.length > 24 ||
                                  RegExp(
                                    r'[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]',
                                  ).hasMatch(value)) {
                                setState(
                                  () => error =
                                      'Enter a valid pet name of 1–24 characters.',
                                );
                                return;
                              }
                              save({'name': value});
                            },
                      child: const Text('Save name'),
                    ),
                  ),
                  choice('Pet species', 'skin', pets, 'slime'),
                  choice('Animation', 'animation', poses, 'idle'),
                  choice('Accessory', 'styleAccessory', styles, 'none'),
                  choice('Toy', 'toy', toys, 'ball'),
                  if (owned.isNotEmpty)
                    ListTile(
                      title: const Text('Shop accessories'),
                      subtitle: Text(
                        'Owned: ${owned.map((id) => premium[id]).join(', ')}\nEquipped: ${equipped ?? 'None'}',
                      ),
                    ),
                  SwitchListTile(
                    title: const Text('Animate companion'),
                    value: flag('animationsEnabled', true),
                    onChanged: busy
                        ? null
                        : (value) => save({'animationsEnabled': value}),
                  ),
                  SwitchListTile(
                    title: const Text('Play interaction sounds'),
                    value: flag('soundsEnabled'),
                    onChanged: busy
                        ? null
                        : (value) => save({'soundsEnabled': value}),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _PetSprite extends StatefulWidget {
  const _PetSprite({
    super.key,
    required this.skin,
    required this.pose,
    required this.style,
    required this.equipped,
    required this.animate,
  });
  final String skin, pose, style;
  final String? equipped;
  final bool animate;
  @override
  State<_PetSprite> createState() => _PetSpriteState();
}

class _PetSpriteState extends State<_PetSprite> {
  final motion = ValueNotifier<double>(0);
  final _elapsed = Stopwatch();
  Timer? _pulse;
  Duration? _interval;
  int _periodMs = 1120;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _configureMotion();
  }

  @override
  void didUpdateWidget(covariant _PetSprite oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.pose != widget.pose || oldWidget.animate != widget.animate) {
      _configureMotion();
    }
  }

  void _configureMotion() {
    final performance = MineCordPerformance.maybeOf(context);
    final tickerEnabled = TickerMode.valuesOf(context).enabled;
    final interval = (performance?.mode ?? MineCordPerformanceMode.balanced)
        .petFrameInterval(
          foreground: (performance?.foreground ?? true) && tickerEnabled,
          reducedMotion: MediaQuery.disableAnimationsOf(context),
          animatedPose: !['idle', 'sitting', 'sleeping'].contains(widget.pose),
          enabled: widget.animate,
        );
    final period = widget.pose == 'running' ? 540 : 1120;
    if (interval == _interval && period == _periodMs) return;
    _interval = interval;
    _periodMs = period;
    _pulse?.cancel();
    _pulse = null;
    _elapsed
      ..stop()
      ..reset();
    motion.value = 0;
    if (interval == null) return;
    _elapsed.start();
    _pulse = Timer.periodic(interval, (_) {
      motion.value = (_elapsed.elapsedMilliseconds % _periodMs) / _periodMs;
    });
  }

  @override
  void dispose() {
    _pulse?.cancel();
    _elapsed.stop();
    motion.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => RepaintBoundary(
    child: SizedBox(
      height: 132,
      width: 210,
      child: AnimatedBuilder(
        animation: motion,
        builder: (_, child) {
          final t = motion.value * math.pi * 2;
          final moving = ['walking', 'running'].contains(widget.pose);
          final stride = widget.pose == 'running' ? 48.0 : 27.0;
          return Center(
            child: Transform.translate(
              offset: Offset(
                moving ? math.sin(t) * stride : 0,
                moving ? -math.sin(t * 2).abs() * 7 : -math.sin(t / 2) * 25,
              ),
              child: child,
            ),
          );
        },
        child: CustomPaint(
          size: const Size.square(96),
          painter: PetPainter(
            widget.skin,
            widget.pose,
            widget.style,
            widget.equipped,
          ),
        ),
      ),
    ),
  );
}

class PetPainter extends CustomPainter {
  const PetPainter(this.skin, this.pose, this.style, this.equipped);
  final String skin, pose, style;
  final String? equipped;

  @override
  void paint(Canvas canvas, Size size) {
    final (body, shade, detail) = switch (skin) {
      'fox' => (0xfff39a52, 0xffb95838, 0xfffff0cf),
      'bee' => (0xfff4cf4e, 0xff4c3c33, 0xfffff2a7),
      'axolotl' => (0xffed9fbd, 0xffb85f8b, 0xffffe0ed),
      'misty' => (0xffa48d7d, 0xff634f49, 0xfff1d8c1),
      'cat' => (0xff626e8f, 0xff383e64, 0xffe3dcff),
      'dog' => (0xffcd925e, 0xff73442e, 0xfff5d4a8),
      'wolf' => (0xff93a4b5, 0xff4f6074, 0xfff0f6ff),
      'rabbit' => (0xffefe4de, 0xffa3818e, 0xffe9aebc),
      _ => (0xff7ad987, 0xff378d57, 0xffb8f4a8),
    };
    canvas.save();
    canvas.scale(size.width / 40, size.height / 40);
    if (pose == 'sleeping') {
      canvas.translate(0, 12);
      canvas.scale(1, .70);
    } else if (pose == 'sitting') {
      canvas.translate(0, 6);
      canvas.scale(1, .85);
    }
    void box(double x, double y, double w, double h, int color) => canvas
        .drawRect(Rect.fromLTWH(x, y, w, h), Paint()..color = Color(color));
    void poly(List<Offset> points, int color) => canvas.drawPath(
      Path()..addPolygon(points, true),
      Paint()..color = Color(color),
    );

    if (['misty', 'cat', 'fox', 'wolf'].contains(skin)) {
      poly([
        const Offset(8, 16),
        const Offset(9, 4),
        const Offset(18, 15),
      ], shade);
      poly([
        const Offset(23, 15),
        const Offset(31, 4),
        const Offset(32, 16),
      ], shade);
      box(10, 10, 3, 4, detail);
      box(27, 10, 3, 4, detail);
    }
    if (skin == 'rabbit') {
      box(10, 3, 6, 14, body);
      box(24, 3, 6, 14, body);
      box(12, 5, 2, 9, detail);
      box(26, 5, 2, 9, detail);
    }
    if (skin == 'axolotl' || skin == 'bee') {
      final fin = skin == 'bee' ? 0xffdff5ff : shade;
      poly([
        const Offset(9, 16),
        const Offset(4, 9),
        const Offset(1, 15),
        const Offset(8, 23),
      ], fin);
      poly([
        const Offset(31, 16),
        const Offset(36, 9),
        const Offset(39, 15),
        const Offset(32, 23),
      ], fin);
    }
    box(7, 15, 26, 16, body);
    box(10, 31, 20, 3, body);
    if (skin == 'slime') {
      box(10, 31, 20, 3, shade);
      box(10, 17, 6, 3, detail);
    } else if (skin != 'bee') {
      box(10, 31, 5, 4, shade);
      box(24, 31, 5, 4, shade);
    }
    if (skin == 'dog') {
      box(5, 16, 5, 10, shade);
      box(30, 16, 5, 10, shade);
    }
    if (skin == 'fox') {
      box(29, 29, 6, 4, detail);
    }
    if (skin == 'wolf') {
      box(15, 24, 10, 7, detail);
    }
    if (skin == 'bee') {
      box(7, 25, 26, 3, shade);
      box(10, 30, 20, 2, shade);
    }
    if (skin == 'misty') {
      for (final x in [12.0, 18.0, 24.0]) {
        box(x, 15, 2, 5, shade);
      }
      box(7, 22, 3, 2, shade);
      box(30, 22, 3, 2, shade);
    }
    final eye = skin == 'misty' ? 0xff38543c : 0xff273242;
    final eyeHeight = pose == 'sleeping' ? 1.0 : 5.0;
    box(11, 21, 4, eyeHeight, eye);
    box(24, 21, 4, eyeHeight, eye);
    box(18, 27, 4, 2, shade);
    if (skin == 'misty' || skin == 'cat') {
      box(7, 28, 5, 1, detail);
      box(28, 28, 5, 1, detail);
    }
    if (style == 'bandana') {
      poly([
        const Offset(9, 30),
        const Offset(31, 30),
        const Offset(20, 39),
      ], 0xffef725d);
    } else if (style == 'flower') {
      box(28, 8, 4, 10, 0xfff696c7);
      box(25, 11, 10, 4, 0xfff696c7);
      box(29, 12, 2, 2, 0xffffd879);
    }
    if (equipped == 'Shop Crown') {
      poly([
        const Offset(11, 7),
        const Offset(16, 10),
        const Offset(20, 4),
        const Offset(24, 10),
        const Offset(29, 7),
        const Offset(26, 15),
        const Offset(13, 15),
      ], 0xffffd65e);
    }
    if (equipped == 'Shop Bow') {
      poly([
        const Offset(5, 9),
        const Offset(12, 12),
        const Offset(19, 9),
        const Offset(19, 16),
        const Offset(12, 13),
        const Offset(5, 16),
      ], 0xfff38dbd);
    }
    if (pose == 'sleeping') {
      box(34, 12, 4, 1, detail);
      box(34, 15, 4, 1, detail);
      box(36, 13, 1, 2, detail);
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(PetPainter oldDelegate) =>
      oldDelegate.skin != skin ||
      oldDelegate.style != style ||
      oldDelegate.pose != pose ||
      oldDelegate.equipped != equipped;
}
