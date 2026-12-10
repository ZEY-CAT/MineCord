import 'package:flutter/material.dart';

Future<bool?> showReportMessageDialog(
  BuildContext context, {
  required Future<void> Function(String reason, String description) send,
  bool account = false,
  bool server = false,
}) => showDialog<bool>(
  context: context,
  builder: (_) =>
      ReportMessageDialog(send: send, account: account, server: server),
);

final class ReportMessageDialog extends StatefulWidget {
  const ReportMessageDialog({
    super.key,
    required this.send,
    this.account = false,
    this.server = false,
  });

  final bool account, server;

  final Future<void> Function(String reason, String description) send;

  @override
  State<ReportMessageDialog> createState() => _ReportMessageDialogState();
}

final class _ReportMessageDialogState extends State<ReportMessageDialog> {
  static const reasons = {
    'harassment': 'Harassment',
    'hate': 'Hateful conduct',
    'spam': 'Spam or scam',
    'privacy': 'Personal information',
    'threat': 'Threat or safety concern',
    'other': 'Other',
  };
  final description = TextEditingController();
  String? reason;
  bool busy = false;
  String? error;

  @override
  void dispose() {
    description.dispose();
    super.dispose();
  }

  Future<void> submit() async {
    final selected = reason;
    if (busy || selected == null) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await widget.send(selected, description.text.trim());
      if (mounted) Navigator.pop(context, true);
    } catch (_) {
      if (!mounted) return;
      setState(() {
        busy = false;
        error = 'MineCord couldn’t confirm the report. You can try again.';
      });
    }
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !busy,
    child: AlertDialog(
      title: Text(
        widget.server
            ? 'Report server'
            : widget.account
            ? 'Report user'
            : 'Report message',
      ),
      scrollable: true,
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            widget.server
                ? 'The server identifier and the details you add will be reviewed. No member list or messages are included. Don’t include passwords or private information.'
                : widget.account
                ? 'The account identifier and details you add will be reviewed. No messages or profile content are included. Don’t include passwords or private information.'
                : 'Moderators can review this message and the details you add. Other messages in the conversation are not included. Don’t include passwords or private information.',
          ),
          const SizedBox(height: 12),
          DropdownButtonFormField<String>(
            initialValue: reason,
            decoration: const InputDecoration(labelText: 'Reason'),
            items: [
              for (final entry in reasons.entries)
                DropdownMenuItem(value: entry.key, child: Text(entry.value)),
            ],
            onChanged: busy ? null : (value) => setState(() => reason = value),
          ),
          TextField(
            controller: description,
            enabled: !busy,
            maxLength: 500,
            minLines: 1,
            maxLines: 3,
            decoration: const InputDecoration(labelText: 'Details (optional)'),
          ),
          if (error case final message?)
            Semantics(liveRegion: true, child: Text(message)),
        ],
      ),
      actions: [
        TextButton(
          onPressed: busy ? null : () => Navigator.pop(context, false),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: busy || reason == null ? null : submit,
          child: Text(busy ? 'Sending…' : 'Send report'),
        ),
      ],
    ),
  );
}
