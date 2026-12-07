import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'minecraft_hub.dart';

class MinecraftHubScreen extends StatefulWidget {
  const MinecraftHubScreen({super.key, required this.api});

  final MinecraftHubApi api;

  @override
  State<MinecraftHubScreen> createState() => _MinecraftHubScreenState();
}

class _MinecraftHubScreenState extends State<MinecraftHubScreen> {
  late Future<List<MinecraftWorld>> _worlds;
  late Future<List<MinecraftLinkedAccount>> _accounts;

  @override
  void initState() {
    super.initState();
    _reload();
  }

  void _reload() {
    _worlds = widget.api.fetchMinecraftWorlds();
    _accounts = widget.api.fetchMinecraftAccounts();
  }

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

  Future<void> _copy(String text) async {
    try {
      await Clipboard.setData(ClipboardData(text: text));
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('Server address copied.')));
      }
    } on PlatformException {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Could not copy. You can select the address instead.',
            ),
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
        'Open this entry in the MineCord web app if you trust its source.',
    };
    return Card(
      child: ListTile(
        title: Text(world.name),
        subtitle: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(world.edition.label),
            if (address != null) SelectableText(address),
            if (world.edition == MinecraftEdition.bedrock)
              SelectableText('Port: ${world.port ?? 19132}'),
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
            const Text(
              'Use MineCord on the web to link or change accounts, then refresh here.',
            ),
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
            _results(_worlds, 'No saved or shared worlds.', _world),
          ],
        ),
      ),
    ),
  );
}
