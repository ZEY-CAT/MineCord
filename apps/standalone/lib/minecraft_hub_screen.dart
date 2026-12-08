import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'minecraft_hub.dart';

enum _WorldFilter { all, saved, shared }

bool get _supportsEaglercraftWorlds =>
    !kIsWeb &&
    (defaultTargetPlatform == TargetPlatform.windows ||
        defaultTargetPlatform == TargetPlatform.macOS ||
        defaultTargetPlatform == TargetPlatform.linux);

class MinecraftHubScreen extends StatefulWidget {
  const MinecraftHubScreen({super.key, required this.api});

  final MinecraftHubApi api;

  @override
  State<MinecraftHubScreen> createState() => _MinecraftHubScreenState();
}

class _MinecraftHubScreenState extends State<MinecraftHubScreen> {
  late Future<List<MinecraftWorld>> _worlds;
  late Future<List<MinecraftLinkedAccount>> _accounts;
  late Future<bool> _linkAvailable;
  bool _linking = false;
  _WorldFilter _worldFilter = _WorldFilter.all;
  static const _browser = MethodChannel('net.minecord/browser-auth');

  @override
  void initState() {
    super.initState();
    _reload();
  }

  void _reload() {
    _worlds = widget.api.fetchMinecraftWorlds();
    _accounts = widget.api.fetchMinecraftAccounts();
    _linkAvailable = _supportsLink();
  }

  Future<bool> _supportsLink() async {
    final api = widget.api;
    if (api is! MinecraftLinkApi) return false;
    try {
      return await _browser.invokeMethod<bool>('supportsMinecraftLink') ==
              true &&
          await (api as MinecraftLinkApi).supportsMinecraftLink();
    } on PlatformException {
      return false;
    } on MissingPluginException {
      return false;
    }
  }

  Future<void> _link(MinecraftEdition edition) async {
    final api = widget.api;
    if (_linking || api is! MinecraftLinkApi) return;
    setState(() => _linking = true);
    try {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text('Link ${edition.label}?'),
          content: const Text(
            'The system browser must already be signed in to this same '
            'MineCord account. If the browser is signed out, sign in there, '
            'then return and start linking again. Finish Microsoft '
            'verification in the browser and refresh this screen.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Continue in browser'),
            ),
          ],
        ),
      );
      if (!mounted || confirmed != true) return;
      final target = await (api as MinecraftLinkApi).prepareMinecraftLink(
        edition,
      );
      if (!mounted) return;
      final opened = await _browser.invokeMethod<bool>(
        'openMinecraftLink',
        target.toString(),
      );
      if (opened != true) throw StateError('Browser unavailable.');
    } catch (_) {
      if (mounted)
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Could not open secure Minecraft linking. Try again.',
            ),
          ),
        );
    } finally {
      if (mounted) setState(() => _linking = false);
    }
  }

  Widget _linkOptions() => FutureBuilder<bool>(
    future: _linkAvailable,
    builder: (context, snapshot) {
      if (snapshot.connectionState != ConnectionState.done)
        return const SizedBox.shrink();
      if (snapshot.data != true) {
        return const Text(
          'Use MineCord on the web to link or change accounts, then refresh here.',
        );
      }
      return Wrap(
        spacing: 8,
        children: [
          OutlinedButton(
            onPressed: _linking ? null : () => _link(MinecraftEdition.java),
            child: const Text('Link Java'),
          ),
          OutlinedButton(
            onPressed: _linking ? null : () => _link(MinecraftEdition.bedrock),
            child: const Text('Link Bedrock'),
          ),
        ],
      );
    },
  );

  Widget _results<T>(
    Future<List<T>> future,
    String empty,
    Widget Function(T) item,
  ) => FutureBuilder<List<T>>(
    future: future,
    builder: (context, snapshot) {
      if (snapshot.connectionState != ConnectionState.done) {
        return const LinearProgressIndicator();
      }
      if (snapshot.hasError) return Text(snapshot.error.toString());
      final rows = snapshot.data ?? [];
      return rows.isEmpty
          ? Text(empty)
          : Column(children: rows.map(item).toList());
    },
  );

  Future<void> _copy(String text, {String label = 'Server address'}) async {
    try {
      await Clipboard.setData(ClipboardData(text: text));
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('$label copied.')));
      }
    } on PlatformException {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Could not copy. You can select the text instead.'),
          ),
        );
      }
    } on MissingPluginException {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Clipboard unavailable. Select the text instead.'),
          ),
        );
      }
    }
  }

  Widget _world(MinecraftWorld world) {
    final address = world.javaDirectConnect ?? world.address;
    final description = switch (world.edition) {
      MinecraftEdition.java =>
        'Use Multiplayer → Direct Connection in Java Edition.',
      MinecraftEdition.bedrock =>
        'Use Add Server in Bedrock on devices that support custom servers.',
      MinecraftEdition.eaglercraft =>
        'Eaglercraft is on the roadmap. Native joining is unavailable.',
    };
    return Card(
      child: ListTile(
        title: Text(world.name),
        subtitle: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(world.edition.label),
            if (world.sharedBy case final sharer?) Text('Shared by $sharer'),
            if (address != null) SelectableText(address),
            if (world.bedrockPort case final port?)
              Row(
                children: [
                  Flexible(child: SelectableText('Port: $port')),
                  IconButton(
                    tooltip: 'Copy Bedrock port',
                    onPressed: () => _copy('$port', label: 'Port'),
                    icon: const Icon(Icons.copy),
                  ),
                ],
              ),
            Text(description),
          ],
        ),
        trailing: address == null
            ? null
            : IconButton(
                tooltip: 'Copy server address',
                onPressed: () => _copy(address),
                icon: const Icon(Icons.copy),
              ),
      ),
    );
  }

  Widget _worldDirectory() => FutureBuilder<List<MinecraftWorld>>(
    future: _worlds,
    builder: (context, snapshot) {
      if (snapshot.connectionState != ConnectionState.done) {
        return const LinearProgressIndicator();
      }
      if (snapshot.hasError) {
        return const Text(
          'Could not load worlds. Use Refresh Minecraft to try again.',
        );
      }
      final rows = (snapshot.data ?? const <MinecraftWorld>[]).where(
        (world) =>
            (_supportsEaglercraftWorlds ||
                world.edition != MinecraftEdition.eaglercraft) &&
            switch (_worldFilter) {
              _WorldFilter.all => true,
              _WorldFilter.saved => !world.isShared,
              _WorldFilter.shared => world.isShared,
            },
      );
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: 8,
            children: [
              for (final (filter, label) in [
                (_WorldFilter.all, 'All worlds'),
                (_WorldFilter.saved, 'My worlds'),
                (_WorldFilter.shared, 'Shared with me'),
              ])
                ChoiceChip(
                  label: Text(label),
                  selected: _worldFilter == filter,
                  onSelected: (_) => setState(() => _worldFilter = filter),
                ),
            ],
          ),
          if (rows.isEmpty)
            Text(switch (_worldFilter) {
              _WorldFilter.all => 'No saved or shared worlds.',
              _WorldFilter.saved => 'No saved worlds.',
              _WorldFilter.shared => 'No worlds shared with you yet.',
            })
          else
            for (final world in rows) _world(world),
        ],
      );
    },
  );

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('Minecraft'),
      actions: [
        IconButton(
          tooltip: 'Refresh Minecraft',
          onPressed: () => setState(_reload),
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 680),
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Text(
              'Linked accounts',
              style: Theme.of(context).textTheme.titleLarge,
            ),
            _linkOptions(),
            _results(
              _accounts,
              'No linked Minecraft accounts were returned.',
              (account) => ListTile(
                title: Text(account.username),
                subtitle: Text(
                  '${account.edition.label} · ${account.verified ? 'Verified' : 'Not verified'}',
                ),
              ),
            ),
            const SizedBox(height: 20),
            Text(
              'Joinable worlds',
              style: Theme.of(context).textTheme.titleLarge,
            ),
            const Text(
              'Saved and shared server entries. A listing does not tell you if the world is online.',
            ),
            _worldDirectory(),
          ],
        ),
      ),
    ),
  );
}
