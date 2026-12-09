import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/minecord_api.dart';
import 'package:minecord_standalone/minecraft_hub.dart';

const records = [
  {'edition': 'java', 'name': 'Fixture Java', 'address': 'play.example:25565'},
  {
    'edition': 'bedrock',
    'name': 'Fixture Bedrock',
    'address': 'bedrock.example',
    'port': 19133,
    'owner': 'recipient',
    'sharedFrom': 'server-friend-123',
    'sharedBy': 'fixture_friend',
  },
  {
    'edition': 'eaglercraft',
    'name': 'Fixture Eagler',
    'address': 'https://example/?private=never-show',
  },
  {'edition': 'java', 'name': 'Unsafe', 'address': 'https://unsafe.example'},
];
const accounts = [
  {'edition': 'java', 'username': 'FixtureJava', 'verified': true},
  {
    'edition': 'bedrock',
    'username': 'Fixture Xbox',
    'rawData': '{"verified":true}',
  },
];

void main() {
  test('validates private bookmarks without accepting URLs or Eaglercraft', () {
    MinecraftWorldDraft? parse(String host, String port) =>
        MinecraftWorldDraft.parse(MinecraftEdition.bedrock, 'Test', host, port);
    expect(parse('bedrock.example', '')?.port, isNull);
    expect(parse('bedrock.example', '19133')?.port, 19133);
    expect(parse('https://bedrock.example', '19133'), isNull);
    expect(parse('play.example:1234', ''), isNull);
    expect(parse('play.example', '65536'), isNull);
    expect(parse('play.example', '0'), isNull);
    expect(
      MinecraftWorldDraft.parse(
        MinecraftEdition.eaglercraft,
        'Test',
        'example.com',
        '',
      ),
      isNull,
    );
  });

  test('normalizes hosts and separates edition-specific join information', () {
    final worlds = records.map(MinecraftWorld.parse).toList();
    expect(worlds[0]?.javaDirectConnect, 'play.example:25565');
    expect(worlds[1]?.port, 19133);
    expect(worlds[1]?.sharedBy, 'fixture_friend');
    expect(worlds[1]?.bedrockPort, 19133);
    expect(worlds[0]?.bedrockPort, isNull);
    expect(
      MinecraftWorld.parse({...records[1], 'port': null})?.bedrockPort,
      19132,
    );
    expect(
      MinecraftWorld.parse({...records[1], 'sharedBy': 'bad@name'})?.isShared,
      isFalse,
    );
    expect(
      MinecraftWorld.parse({...records[1], 'sharedFrom': null})?.isShared,
      isFalse,
    );
    expect(worlds[1]?.javaDirectConnect, isNull);
    expect(worlds[2]?.address, isNull);
    expect(worlds[3], isNull);
    expect(MinecraftWorld.parse({...records.first, 'port': 25566}), isNull);
    expect(
      MinecraftWorld.parse({
        ...records.first,
        'address': '2001:db8::1',
        'port': 25565,
      })?.javaDirectConnect,
      '[2001:db8::1]:25565',
    );
    expect(MinecraftLinkedAccount.parse(accounts[0])?.verified, isTrue);
    expect(MinecraftLinkedAccount.parse(accounts[1])?.verified, isFalse);
  });

  test(
    'uses authenticated read-only requests and gates unsupported routes',
    () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      final origin = Uri.parse('http://127.0.0.1:${server.port}');
      final api = HttpMineCordApi.loopbackForTest(origin);
      addTearDown(() async {
        api.close();
        await server.close(force: true);
      });
      const cookie = 'test_only_000000000000000000000000000000000';
      final requests = <String>[];
      var supported = true;
      var confirmed = true;
      server.listen((request) async {
        final response = request.response;
        requests.add('${request.method} ${request.uri.path}');
        expect(request.headers.value('origin'), origin.origin);
        if (request.uri.path == '/api/auth/login') {
          expect(request.cookies, isEmpty);
          await request.drain<void>();
          response.cookies.add(
            Cookie('mc_session', cookie)
              ..httpOnly = true
              ..path = '/',
          );
          response.write(
            jsonEncode({
              'user': {'username': 'test'},
            }),
          );
        } else {
          expect(request.cookies.single.value, cookie);
          if (request.method == 'POST' &&
              request.uri.path == '/api/games/servers') {
            final payload = jsonDecode(await utf8.decoder.bind(request).join());
            expect(payload, {
              'edition': 'java',
              'name': 'Private bookmark',
              'address': 'play.example',
              'port': 25566,
            });
            response.statusCode = 201;
            response.write(
              jsonEncode({
                'server': {
                  ...payload as Map<String, dynamic>,
                  if (!confirmed) 'name': 'Unexpected',
                },
              }),
            );
          } else if (request.uri.path == '/api/games/accounts') {
            response.write(jsonEncode({'accounts': accounts}));
          } else if (supported) {
            response.write(jsonEncode({'worlds': records}));
          } else {
            response.statusCode = 404;
            response.write('<html>unsupported</html>');
          }
        }
        await response.close();
      });
      await expectLater(
        api.fetchMinecraftWorlds(),
        throwsA(isA<MineCordException>()),
      );
      expect(requests, isEmpty);
      await api.login('test', 'fixture');
      expect(await api.fetchMinecraftWorlds(), hasLength(3));
      expect((await api.fetchMinecraftAccounts()).first.verified, isTrue);
      final draft = MinecraftWorldDraft.parse(
        MinecraftEdition.java,
        'Private bookmark',
        'play.example',
        '25566',
      )!;
      expect((await api.saveMinecraftWorld(draft)).name, 'Private bookmark');
      confirmed = false;
      await expectLater(
        api.saveMinecraftWorld(draft),
        throwsA(isA<MineCordException>()),
      );
      supported = false;
      await expectLater(
        api.fetchMinecraftWorlds(),
        throwsA(
          isA<MineCordException>().having(
            (e) => e.message,
            'message',
            contains('does not support'),
          ),
        ),
      );
      expect(requests, [
        'POST /api/auth/login',
        'GET /api/games/worlds/discover',
        'GET /api/games/accounts',
        'POST /api/games/servers',
        'POST /api/games/servers',
        'GET /api/games/worlds/discover',
      ]);
    },
  );
}
