import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/minecraft_hub.dart';
import 'package:minecord_standalone/minecraft_hub_screen.dart';
import 'minecraft_hub_test.dart' show records, accounts;

class TestHubApi implements MinecraftHubApi {
  int requests = 0;

  @override
  Future<List<MinecraftWorld>> fetchMinecraftWorlds() async {
    requests++;
    return records
        .map(MinecraftWorld.parse)
        .whereType<MinecraftWorld>()
        .toList();
  }

  @override
  Future<List<MinecraftLinkedAccount>> fetchMinecraftAccounts() async =>
      accounts
          .map(MinecraftLinkedAccount.parse)
          .whereType<MinecraftLinkedAccount>()
          .toList();
}

class TestLinkApi extends TestHubApi implements MinecraftLinkApi {
  bool available = true;
  final requested = <MinecraftEdition>[];

  @override
  Future<bool> supportsMinecraftLink() async => available;

  @override
  Future<Uri> prepareMinecraftLink(MinecraftEdition edition) async {
    requested.add(edition);
    return Uri.https(
      'minecord-8vg2.onrender.com',
      '/auth/minecraft/native-link',
      {'ticket': 'a' * 43},
    );
  }
}

class TestSaveWorldApi extends TestHubApi implements MinecraftWorldSaveApi {
  final saved = <MinecraftWorld>[];
  @override
  Future<List<MinecraftWorld>> fetchMinecraftWorlds() async => [
    ...await super.fetchMinecraftWorlds(),
    ...saved,
  ];

  @override
  Future<MinecraftWorld> saveMinecraftWorld(MinecraftWorldDraft draft) async {
    final world = MinecraftWorld.parse({
      'edition': draft.edition.name,
      'name': draft.name,
      'address': draft.host,
      'port': draft.port,
    })!;
    saved.add(world);
    return world;
  }
}

class TestShareWorldApi extends TestHubApi implements MinecraftWorldShareApi {
  final sent = <String>[];
  @override
  Future<List<MinecraftWorld>> fetchMinecraftWorlds() async => [
    MinecraftWorld.parse({
      ...records.first,
      'id': 'gs-example-abcdef01',
      'notes': 'personal notes',
    })!,
    ...await super.fetchMinecraftWorlds().then((items) => items.skip(1)),
  ];

  @override
  Future<List<String>> fetchMinecraftShareFriends() async => ['fixture_friend'];

  @override
  Future<bool> shareMinecraftBookmark(
    MinecraftWorld world,
    String username,
  ) async {
    sent.add('${world.bookmarkId}:$username');
    return false;
  }
}

void main() {
  testWidgets('shares only a selected Java bookmark with an accepted friend', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(660, 860);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final api = TestShareWorldApi();
    await tester.pumpWidget(MaterialApp(home: MinecraftHubScreen(api: api)));
    await tester.pumpAndSettle();
    final button = find.text('Share with a friend');
    expect(button, findsOneWidget);
    await tester.tap(button);
    await tester.pumpAndSettle();
    expect(find.textContaining('notes stay private'), findsOneWidget);
    expect(find.text('personal notes'), findsNothing);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(api.sent, isEmpty);
    await tester.tap(button);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Share with @fixture_friend'));
    await tester.pumpAndSettle();
    expect(api.sent, ['gs-example-abcdef01:fixture_friend']);
    expect(find.text('World shared with @fixture_friend.'), findsOneWidget);
  });
  testWidgets('saves a private Java world from the native screen', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(660, 860);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final api = TestSaveWorldApi();
    await tester.pumpWidget(MaterialApp(home: MinecraftHubScreen(api: api)));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Save a world'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Save world'));
    await tester.pumpAndSettle();
    expect(api.saved, isEmpty);
    await tester.enterText(find.byType(TextField).at(0), 'MineCord test');
    await tester.enterText(find.byType(TextField).at(1), 'play.example.com');
    await tester.enterText(find.byType(TextField).at(2), '25566');
    await tester.tap(find.text('Save world'));
    await tester.pumpAndSettle();
    expect(api.saved.single.javaDirectConnect, 'play.example.com:25566');
    expect(find.text('World saved to your account.'), findsOneWidget);
    expect(find.text('MineCord test'), findsOneWidget);
    expect(api.requests, 2);
  });
  testWidgets(
    'filters shared copies without a fetch and copies the Bedrock port',
    (tester) async {
      final api = TestHubApi();
      final clipboard = <String>[];
      final messenger = tester.binding.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
        if (call.method == 'Clipboard.setData') {
          clipboard.add((call.arguments as Map)['text'] as String);
        }
        return null;
      });
      addTearDown(
        () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
      );
      tester.view.physicalSize = const Size(900, 960);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(MaterialApp(home: MinecraftHubScreen(api: api)));
      await tester.pumpAndSettle();
      expect(api.requests, 1);
      expect(clipboard, isEmpty);
      await tester.tap(find.text('My worlds'));
      await tester.pumpAndSettle();
      expect(find.text('Fixture Java'), findsOneWidget);
      expect(find.text('Fixture Bedrock'), findsNothing);
      await tester.tap(find.text('Shared with me'));
      await tester.pumpAndSettle();
      expect(find.text('Fixture Java'), findsNothing);
      expect(find.text('Shared by fixture_friend'), findsOneWidget);
      expect(api.requests, 1);
      await tester.tap(find.byTooltip('Copy Bedrock port'));
      await tester.pumpAndSettle();
      expect(clipboard, ['19133']);
    },
  );

  testWidgets(
    'displays account status and join instructions without exposing external links',
    (tester) async {
      final api = TestHubApi();
      tester.view.physicalSize = const Size(900, 960);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(MaterialApp(home: MinecraftHubScreen(api: api)));
      await tester.pumpAndSettle();
      expect(find.text('Java Edition · Verified'), findsOneWidget);
      expect(find.text('Bedrock Edition · Not verified'), findsOneWidget);
      expect(find.text('play.example:25565'), findsOneWidget);
      expect(find.text('Port: 19133'), findsOneWidget);
      expect(find.text('Fixture Eagler'), findsOneWidget);
      expect(find.textContaining('never-show'), findsNothing);
      expect(find.byTooltip('Copy server address'), findsNWidgets(2));
      await tester.tap(find.byTooltip('Refresh Minecraft'));
      await tester.pumpAndSettle();
      expect(api.requests, 2);
    },
    variant: TargetPlatformVariant({
      TargetPlatform.windows,
      TargetPlatform.macOS,
      TargetPlatform.linux,
    }),
  );

  testWidgets(
    'hides Eaglercraft worlds on mobile and unknown native platforms',
    (tester) async {
      tester.view.physicalSize = const Size(900, 960);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(
        MaterialApp(home: MinecraftHubScreen(api: TestHubApi())),
      );
      await tester.pumpAndSettle();
      expect(find.text('Fixture Eagler'), findsNothing);
      expect(find.textContaining('Eaglercraft'), findsNothing);
      expect(find.text('Fixture Java'), findsOneWidget);
      expect(find.text('Fixture Bedrock'), findsOneWidget);
    },
    variant: TargetPlatformVariant({
      TargetPlatform.android,
      TargetPlatform.iOS,
      TargetPlatform.fuchsia,
    }),
  );

  testWidgets(
    'links only after explicit confirmation and never displays the ticket',
    (tester) async {
      final api = TestLinkApi();
      const channel = MethodChannel('net.minecord/browser-auth');
      final messenger = tester.binding.defaultBinaryMessenger;
      final opened = <String>[];
      messenger.setMockMethodCallHandler(channel, (call) async {
        if (call.method == 'supportsMinecraftLink') return true;
        expect(call.method, 'openMinecraftLink');
        opened.add(call.arguments as String);
        return true;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      await tester.pumpWidget(MaterialApp(home: MinecraftHubScreen(api: api)));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Link Bedrock'));
      await tester.pumpAndSettle();
      expect(find.textContaining('this same MineCord account'), findsOneWidget);
      expect(api.requested, isEmpty);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(opened, isEmpty);
      await tester.tap(find.text('Link Java'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Continue in browser'));
      await tester.pumpAndSettle();
      expect(api.requested, [MinecraftEdition.java]);
      expect(opened.single, endsWith('?ticket=${'a' * 43}'));
      expect(find.textContaining('a' * 43), findsNothing);
      api.available = false;
      await tester.tap(find.byTooltip('Refresh Minecraft'));
      await tester.pumpAndSettle();
      expect(find.text('Link Java'), findsNothing);
      expect(find.textContaining('Use MineCord on the web'), findsOneWidget);
    },
  );
}
