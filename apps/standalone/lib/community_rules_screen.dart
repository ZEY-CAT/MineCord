import 'package:flutter/material.dart';

Future<void> showCommunityRules(BuildContext context) => Navigator.of(
  context,
).push<void>(MaterialPageRoute(builder: (_) => const CommunityRulesScreen()));

final class CommunityRulesScreen extends StatelessWidget {
  const CommunityRulesScreen({super.key});

  static const rules = <(String, String)>[
    (
      'Respect other players',
      'Do not harass, bully, threaten, or target people with hateful abuse.',
    ),
    (
      'Protect private information',
      'Do not share someone else’s personal information, private messages, or account details without permission. Never ask for passwords or sign-in codes.',
    ),
    (
      'Keep MineCord safe',
      'Do not share sexually explicit content, exploit or endanger children, or post material that is illegal or encourages harm.',
    ),
    (
      'Do not deceive or disrupt',
      'Do not impersonate others, send scams or malware, spam channels or direct messages, or evade moderation.',
    ),
  ];

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Community rules')),
    body: SelectionArea(
      child: ListView(
        padding: const EdgeInsets.all(24),
        children: [
          const Text(
            'These rules apply in channels, direct messages, group chats, calls, profiles, and games.',
          ),
          for (final (title, description) in rules) ...[
            const SizedBox(height: 20),
            Semantics(
              header: true,
              child: Text(
                title,
                style: Theme.of(context).textTheme.titleMedium,
              ),
            ),
            Text(description),
          ],
          const SizedBox(height: 24),
          const Text('Public website analytics privacy'),
          const Text('https://minecord-8vg2.onrender.com/privacy'),
        ],
      ),
    ),
  );
}
