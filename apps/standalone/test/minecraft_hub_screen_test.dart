import 'package:flutter/material.dart';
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

void main() {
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
  );
}
