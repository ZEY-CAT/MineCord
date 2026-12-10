import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/report_message_dialog.dart';

void main() {
  testWidgets('requires a reason and waits for the server before success', (
    tester,
  ) async {
    final receipt = Completer<void>();
    final reports = <(String, String)>[];
    bool? sent;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              child: const Text('Open'),
              onPressed: () async {
                sent = await showReportMessageDialog(
                  context,
                  send: (reason, description) {
                    reports.add((reason, description));
                    return receipt.future;
                  },
                );
              },
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
    expect(reports, isEmpty);
    expect(
      tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
      isNull,
    );
    expect(find.textContaining('Other messages'), findsOneWidget);

    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Spam or scam').last);
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '  Synthetic details  ');
    await tester.tap(find.text('Send report'));
    await tester.pumpAndSettle();
    expect(reports, [('spam', 'Synthetic details')]);
    expect(sent, isNull);
    expect(find.text('Sending…'), findsOneWidget);

    receipt.complete();
    await tester.pumpAndSettle();
    expect(sent, isTrue);
    expect(find.text('Report message'), findsNothing);
  });

  testWidgets('failed submission leaves reason and details for a retry', (
    tester,
  ) async {
    var times = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ReportMessageDialog(
            send: (reason, details) async {
              times++;
              expect(reason, 'other');
              expect(details, 'Test note');
              throw StateError('synthetic failure');
            },
          ),
        ),
      ),
    );
    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Other').last);
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'Test note');
    await tester.tap(find.text('Send report'));
    await tester.pumpAndSettle();
    expect(find.textContaining('couldn’t confirm'), findsOneWidget);
    expect(find.text('Test note'), findsOneWidget);
    await tester.tap(find.text('Send report'));
    await tester.pumpAndSettle();
    expect(times, 2);
  });
}
