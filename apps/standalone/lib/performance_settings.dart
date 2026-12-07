import 'dart:io';

import 'package:flutter/material.dart';
import 'package:path_provider/path_provider.dart';

import 'performance_policy.dart';

class MineCordPerformance extends InheritedWidget {
  const MineCordPerformance({
    super.key,
    required this.mode,
    required this.foreground,
    required super.child,
  });

  final MineCordPerformanceMode mode;
  final bool foreground;

  static MineCordPerformance? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<MineCordPerformance>();

  @override
  bool updateShouldNotify(MineCordPerformance oldWidget) =>
      mode != oldWidget.mode || foreground != oldWidget.foreground;
}

class MineCordPerformanceStore {
  Future<File> _settings() async {
    final dir = await getApplicationSupportDirectory();
    return File('${dir.path}${Platform.pathSeparator}performance-mode.txt');
  }

  Future<MineCordPerformanceMode> read() async {
    final file = await _settings();
    if (!await file.exists() || await file.length() > 32) {
      return MineCordPerformanceMode.balanced;
    }
    return MineCordPerformanceMode.parse(await file.readAsString());
  }

  Future<void> write(MineCordPerformanceMode mode) async {
    final file = await _settings();
    await file.parent.create(recursive: true);
    await file.writeAsString(mode.name, flush: true);
  }
}

class MineCordPerformanceScreen extends StatelessWidget {
  const MineCordPerformanceScreen({super.key, required this.selected});
  final MineCordPerformanceMode selected;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Performance')),
    body: ListView(
      children: [
        const ListTile(
          subtitle: Text(
            'MineCord always respects your system’s Reduce Motion setting.',
          ),
        ),
        for (final mode in MineCordPerformanceMode.values)
          ListTile(
            title: Text(mode.label),
            subtitle: Text(mode.description),
            trailing: mode == selected ? const Icon(Icons.check) : null,
            selected: mode == selected,
            onTap: () => Navigator.of(context).pop(mode),
          ),
      ],
    ),
  );
}
