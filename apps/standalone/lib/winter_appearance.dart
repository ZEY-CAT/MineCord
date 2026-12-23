import 'dart:async';
import 'dart:io';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:path_provider/path_provider.dart';

import 'performance_policy.dart';
import 'performance_settings.dart';

enum MineCordAppearance {
  classic('Classic', Color(0xff497d5d), Color(0xff82c09a)),
  frost('Frost', Color(0xff2a6588), Color(0xff92d3ef)),
  evergreen('Evergreen', Color(0xff176453), Color(0xff8cd6bd));

  const MineCordAppearance(this.label, this.lightSeed, this.darkSeed);
  final String label;
  final Color lightSeed, darkSeed;

  ThemeData theme(Brightness brightness) => ThemeData(
    brightness: brightness,
    colorSchemeSeed: brightness == Brightness.light ? lightSeed : darkSeed,
  );
}

typedef WinterAppearance = ({MineCordAppearance theme, bool snowfall});

const classicAppearance = (theme: MineCordAppearance.classic, snowfall: false);

class WinterAppearanceStore {
  WinterAppearanceStore({Future<Directory> Function()? directory})
    : _directory = directory ?? getApplicationSupportDirectory;

  final Future<Directory> Function() _directory;

  Future<File> _file() async => File(
    '${(await _directory()).path}${Platform.pathSeparator}winter-appearance.txt',
  );

  Future<WinterAppearance> read() async {
    final file = await _file();
    if (!await file.exists() || await file.length() > 64) {
      return classicAppearance;
    }
    final parts = (await file.readAsString()).trim().split(':');
    if (parts.length != 2 || !['on', 'off'].contains(parts.last)) {
      return classicAppearance;
    }
    final theme = MineCordAppearance.values
        .where((item) => item.name == parts.first)
        .firstOrNull;
    if (theme == null) return classicAppearance;
    return (
      theme: theme,
      snowfall: theme != MineCordAppearance.classic && parts.last == 'on',
    );
  }

  Future<void> write(WinterAppearance appearance) async {
    final file = await _file();
    await file.parent.create(recursive: true);
    await file.writeAsString(
      '${appearance.theme.name}:${appearance.snowfall ? 'on' : 'off'}',
      flush: true,
    );
  }
}

/// The optional snowfall stays in this small decorative card, never covering
/// messages, controls, or the Player. It stops when offscreen routes disable
/// tickers, when backgrounded, in Performance mode, and on Reduce Motion.
class WinterWelcome extends StatefulWidget {
  const WinterWelcome({super.key, required this.snowfall});
  final bool snowfall;

  @override
  State<WinterWelcome> createState() => _WinterWelcomeState();
}

class _WinterWelcomeState extends State<WinterWelcome> {
  final frame = ValueNotifier<int>(0);
  Timer? timer;
  Duration? interval;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _configure();
  }

  @override
  void didUpdateWidget(covariant WinterWelcome oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.snowfall != widget.snowfall) _configure();
  }

  void _configure() {
    final performance = MineCordPerformance.maybeOf(context);
    final mode = performance?.mode ?? MineCordPerformanceMode.balanced;
    final animate =
        widget.snowfall &&
        (performance?.foreground ?? true) &&
        TickerMode.valuesOf(context).enabled &&
        !MediaQuery.disableAnimationsOf(context) &&
        mode != MineCordPerformanceMode.performance;
    final next = animate
        ? Duration(
            milliseconds: mode == MineCordPerformanceMode.quality ? 50 : 100,
          )
        : null;
    if (interval == next) return;
    interval = next;
    timer?.cancel();
    timer = null;
    frame.value = 0;
    if (next != null) {
      timer = Timer.periodic(
        next,
        (_) => frame.value = (frame.value + 1) % 600,
      );
    }
  }

  @override
  void dispose() {
    timer?.cancel();
    frame.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Card(
      clipBehavior: Clip.antiAlias,
      color: colors.secondaryContainer,
      child: Stack(
        children: [
          if (widget.snowfall)
            Positioned.fill(
              child: IgnorePointer(
                child: ExcludeSemantics(
                  child: RepaintBoundary(
                    child: CustomPaint(
                      key: const ValueKey('winter-snow-paint'),
                      painter: _SnowPainter(frame, colors.onSecondaryContainer),
                    ),
                  ),
                ),
              ),
            ),
          Padding(
            padding: const EdgeInsets.all(14),
            child: Row(
              children: [
                Icon(Icons.ac_unit, color: colors.onSecondaryContainer),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    'Winter in MineCord',
                    style: TextStyle(
                      color: colors.onSecondaryContainer,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _SnowPainter extends CustomPainter {
  _SnowPainter(this.frame, this.color) : super(repaint: frame);
  final ValueNotifier<int> frame;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()..color = color.withValues(alpha: .15);
    for (int i = 0; i < 12; i++) {
      final x = size.width * ((i * 37 % 101) / 101);
      final y = size.height * (((i * 19 + frame.value * 2) % 100) / 100);
      canvas.drawCircle(Offset(x, y), 1 + math.sin(i).abs(), paint);
    }
  }

  @override
  bool shouldRepaint(covariant _SnowPainter oldDelegate) =>
      color != oldDelegate.color;
}

class WinterAppearanceScreen extends StatefulWidget {
  const WinterAppearanceScreen({super.key, required this.selected});
  final WinterAppearance selected;

  @override
  State<WinterAppearanceScreen> createState() => _WinterAppearanceScreenState();
}

class _WinterAppearanceScreenState extends State<WinterAppearanceScreen> {
  late WinterAppearance chosen = widget.selected;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Winter appearance')),
    body: ListView(
      padding: const EdgeInsets.all(12),
      children: [
        const ListTile(
          title: Text('Choose a theme'),
          subtitle: Text(
            'Saved on this device. Change back to Classic any time.',
          ),
        ),
        for (final theme in MineCordAppearance.values)
          ListTile(
            leading: Icon(
              theme == MineCordAppearance.classic
                  ? Icons.contrast
                  : Icons.ac_unit,
            ),
            title: Text(theme.label),
            trailing: theme == chosen.theme ? const Icon(Icons.check) : null,
            selected: theme == chosen.theme,
            onTap: () => setState(
              () => chosen = (
                theme: theme,
                snowfall:
                    theme != MineCordAppearance.classic && chosen.snowfall,
              ),
            ),
          ),
        SwitchListTile(
          title: const Text('Snowfall'),
          subtitle: const Text(
            'Decorative snowfall in the Winter card. Reduced motion and Performance mode pause animation.',
          ),
          value: chosen.snowfall,
          onChanged: chosen.theme == MineCordAppearance.classic
              ? null
              : (value) => setState(
                  () => chosen = (theme: chosen.theme, snowfall: value),
                ),
        ),
        if (chosen.theme != MineCordAppearance.classic)
          Theme(
            data: chosen.theme.theme(Theme.of(context).brightness),
            child: WinterWelcome(snowfall: chosen.snowfall),
          ),
        FilledButton(
          onPressed: () => Navigator.pop(context, chosen),
          child: const Text('Apply appearance'),
        ),
      ],
    ),
  );
}
