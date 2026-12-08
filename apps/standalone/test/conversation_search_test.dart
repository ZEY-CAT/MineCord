import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/conversation_search.dart';

void main() {
  testWidgets('a group retry does not interrupt searches of current DMs', (
    tester,
  ) async {
    var reads = 0;
    final pending = Completer<List<ConversationSearchEntry>>();
    ConversationSearchEntry? chosen;
    const group = ConversationSearchEntry(
      kind: ConversationSearchKind.group,
      id: 'group-1',
      title: 'Build Team',
      subtitle: 'Group chat',
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () async {
                chosen = await showDialog<ConversationSearchEntry>(
                  context: context,
                  builder: (_) => ConversationSearchDialog(
                    entries: const [
                      ConversationSearchEntry(
                        kind: ConversationSearchKind.direct,
                        id: 'coolcat',
                        title: 'Cool Cat',
                        subtitle: '@coolcat',
                      ),
                    ],
                    loadGroups: () {
                      reads++;
                      if (reads == 1) return pending.future;
                      return Future.value([group]);
                    },
                  ),
                );
              },
              child: const Text('Open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Open'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    await tester.enterText(find.byType(TextField), '@coolcat');
    await tester.pump();
    expect(find.text('Cool Cat'), findsOneWidget);
    expect(reads, 1);
    pending.completeError(StateError('Offline'));
    await tester.pumpAndSettle();
    expect(find.text('Group chats could not load.'), findsOneWidget);
    expect(find.text('Cool Cat'), findsOneWidget);
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'team build');
    await tester.pumpAndSettle();
    expect(find.text('Cool Cat'), findsNothing);
    await tester.tap(find.text('Build Team'));
    await tester.pumpAndSettle();
    expect(chosen?.id, 'group-1');
    expect(reads, 2);
  });
}
