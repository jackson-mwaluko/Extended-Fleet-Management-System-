import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/i18n.dart';
import '../../../core/sync.dart';
import '../../../widgets/common.dart';

/// Shared submit/error handling for the quick-action sheets: one big submit
/// button, the backend's message shown inline on failure, sheet closes on
/// success with a confirmation snackbar.
mixin SheetSubmit<T extends ConsumerStatefulWidget> on ConsumerState<T> {
  bool saving = false;
  String? error;

  Future<void> submitWith(Future<Object?> Function() action, {required String successMessage}) async {
    setState(() {
      saving = true;
      error = null;
    });
    try {
      final result = await action();
      if (!mounted) return;
      final messenger = ScaffoldMessenger.of(context);
      Navigator.of(context).pop(true);
      final queued = result == SubmitResult.queued;
      messenger.showSnackBar(SnackBar(
        content: Text(queued ? '$successMessage · ${ref.read(trProvider)('Saved on phone — will send when online')}' : successMessage),
      ));
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  void fail(String message) => setState(() => error = message);

  Widget submitArea(String label, VoidCallback onSubmit, {bool danger = false}) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (error != null) ...[AlertStrip(message: error!, tone: AlertTone.error), const SizedBox(height: 12)],
      FilledButton(
        onPressed: saving ? null : onSubmit,
        style: danger ? FilledButton.styleFrom(backgroundColor: Theme.of(context).colorScheme.error) : null,
        child: Text(saving ? tr('Sending…') : label),
      ),
    ]);
  }
}
