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
  bool _savingWorld = false;
  bool _sharingWorld = false;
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

  Future<void> _saveWorld() async {
    final api = widget.api;
    if (_savingWorld || api is! MinecraftWorldSaveApi) return;
    setState(() => _savingWorld = true);
    try {
      final draft = await showDialog<MinecraftWorldDraft>(
        context: context,
        builder: (_) => const _SaveMinecraftWorldDialog(),
      );
      if (draft == null || !mounted || !identical(api, widget.api)) return;
      await (api as MinecraftWorldSaveApi).saveMinecraftWorld(draft);
      if (!mounted || !identical(api, widget.api)) return;
      setState(() {
        _worldFilter = _WorldFilter.saved;
        _worlds = api.fetchMinecraftWorlds();
      });
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('World saved to your account.')),
      );
    } on Exception {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Save wasn’t confirmed. Refresh worlds before retrying.',
          ),
        ),
      );
    } finally {
      if (mounted) setState(() => _savingWorld = false);
    }
  }

  Future<void> _shareWorld(MinecraftWorld world) async {
    final api = widget.api;
    if (api is! MinecraftWorldShareApi ||
        _sharingWorld ||
        world.bookmarkId == null)
      return;
    final sharing = api as MinecraftWorldShareApi;
    setState(() => _sharingWorld = true);
    try {
      final names = sharing.fetchMinecraftShareFriends();
      final recipient = await showDialog<String>(
        context: context,
        builder: (_) => _ShareWorldDialog(world: world, names: names),
      );
      if (recipient == null || !mounted || !identical(api, widget.api)) return;
      final existing = await sharing.shareMinecraftBookmark(world, recipient);
      if (!mounted || !identical(api, widget.api)) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            existing
                ? 'Already shared with @$recipient.'
                : 'World shared with @$recipient.',
          ),
        ),
      );
    } on Exception {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Sharing wasn’t confirmed. You can safely try again.'),
        ),
      );
    } finally {
      if (mounted) setState(() => _sharingWorld = false);
    }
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
            if (widget.api is MinecraftWorldShareApi &&
                world.bookmarkId != null)
              TextButton.icon(
                onPressed: _sharingWorld ? null : () => _shareWorld(world),
                icon: const Icon(Icons.share_outlined),
                label: const Text('Share with a friend'),
              ),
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
            if (widget.api is MinecraftWorldSaveApi)
              Align(
                alignment: Alignment.centerLeft,
                child: OutlinedButton.icon(
                  onPressed: _savingWorld ? null : _saveWorld,
                  icon: const Icon(Icons.add),
                  label: Text(_savingWorld ? 'Saving world…' : 'Save a world'),
                ),
              ),
            _worldDirectory(),
          ],
        ),
      ),
    ),
  );
}

class _ShareWorldDialog extends StatelessWidget {
  const _ShareWorldDialog({required this.world, required this.names});

  final MinecraftWorld world;
  final Future<List<String>> names;

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text('Share ${world.name}'),
      scrollable: true,
      content: SizedBox(
        width: 360,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Only the server name, edition, address and port are sent. Your notes stay private.',
            ),
            const SizedBox(height: 8),
            SizedBox(
              height: 190,
              child: FutureBuilder<List<String>>(
                future: names,
                builder: (_, snapshot) {
                  if (snapshot.connectionState != ConnectionState.done) {
                    return const LinearProgressIndicator();
                  }
                  if (snapshot.hasError)
                    return const Text('Could not load accepted friends.');
                  final friends = snapshot.data ?? const [];
                  if (friends.isEmpty)
                    return const Text('No accepted friends to share with.');
                  return ListView.builder(
                    shrinkWrap: true,
                    itemCount: friends.length,
                    itemBuilder: (context, index) => TextButton(
                      onPressed: () =>
                          Navigator.of(context).pop(friends[index]),
                      child: Text('Share with @${friends[index]}'),
                    ),
                  );
                },
              ),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('Cancel'),
        ),
      ],
    );
  }
}

class _SaveMinecraftWorldDialog extends StatefulWidget {
  const _SaveMinecraftWorldDialog();

  @override
  State<_SaveMinecraftWorldDialog> createState() =>
      _SaveMinecraftWorldDialogState();
}

class _SaveMinecraftWorldDialogState extends State<_SaveMinecraftWorldDialog> {
  final _name = TextEditingController();
  final _address = TextEditingController();
  final _port = TextEditingController();
  var _edition = MinecraftEdition.java;
  bool _invalid = false;

  void _submit() {
    final draft = MinecraftWorldDraft.parse(
      _edition,
      _name.text,
      _address.text,
      _port.text,
    );
    if (draft == null) {
      setState(() => _invalid = true);
      return;
    }
    Navigator.of(context).pop(draft);
  }

  @override
  void dispose() {
    _name.dispose();
    _address.dispose();
    _port.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: const Text('Save a Minecraft world'),
    scrollable: true,
    content: Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Text('Only you can see this saved entry until you share it.'),
        DropdownButtonFormField<MinecraftEdition>(
          initialValue: _edition,
          decoration: const InputDecoration(labelText: 'Edition'),
          items: [
            for (final edition in [
              MinecraftEdition.java,
              MinecraftEdition.bedrock,
            ])
              DropdownMenuItem(value: edition, child: Text(edition.label)),
          ],
          onChanged: (value) => setState(() => _edition = value ?? _edition),
        ),
        TextField(
          controller: _name,
          maxLength: 64,
          textInputAction: TextInputAction.next,
          decoration: const InputDecoration(labelText: 'World name'),
        ),
        TextField(
          controller: _address,
          maxLength: 253,
          keyboardType: TextInputType.url,
          textInputAction: TextInputAction.next,
          decoration: const InputDecoration(
            labelText: 'Server host',
            hintText: 'play.example.com',
          ),
        ),
        TextField(
          controller: _port,
          maxLength: 5,
          keyboardType: TextInputType.number,
          decoration: InputDecoration(
            labelText: 'Port (optional)',
            hintText: _edition == MinecraftEdition.java ? '25565' : '19132',
          ),
          onSubmitted: (_) => _submit(),
        ),
        if (_invalid)
          Semantics(
            liveRegion: true,
            child: const Text(
              'Enter a world name and a hostname or IPv4 address. '
              'Put the port in its own box (1–65535).',
            ),
          ),
      ],
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.of(context).pop(),
        child: const Text('Cancel'),
      ),
      FilledButton(onPressed: _submit, child: const Text('Save world')),
    ],
  );
}
