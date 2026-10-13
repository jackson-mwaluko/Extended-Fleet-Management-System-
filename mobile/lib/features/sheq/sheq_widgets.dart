import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/i18n.dart';
import '../../widgets/common.dart';

/// A labelled read-only value in a detail sheet; hidden when empty.
class DetailField extends StatelessWidget {
  const DetailField(this.label, this.value, {super.key});
  final String label;
  final String? value;

  @override
  Widget build(BuildContext context) {
    final v = value?.trim();
    if (v == null || v.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(label, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: Theme.of(context).colorScheme.onSurfaceVariant)),
        const SizedBox(height: 2),
        Text(v, style: const TextStyle(fontSize: 15)),
      ]),
    );
  }
}

/// Detail sheet body with one button per allowed next status and a note
/// that some moves require (e.g. closing needs what was verified).
class StatusMoveSheet extends ConsumerStatefulWidget {
  const StatusMoveSheet({
    super.key,
    required this.status,
    required this.details,
    required this.next,
    required this.onMove,
    this.noteLabel = 'Comment',
    this.noteRequiredFor = const {'CLOSED'},
  });
  final String status;
  final List<Widget> details;
  final List<String> next;
  final String noteLabel;
  final Set<String> noteRequiredFor;
  final Future<void> Function(String status, String note) onMove;

  @override
  ConsumerState<StatusMoveSheet> createState() => _StatusMoveSheetState();
}

class _StatusMoveSheetState extends ConsumerState<StatusMoveSheet> {
  final _note = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _move(String to) async {
    final tr = ref.read(trProvider);
    if (widget.noteRequiredFor.contains(to) && _note.text.trim().isEmpty) {
      return showMessage(context, '${tr(widget.noteLabel)} — ${tr('required')}', error: true);
    }
    setState(() => _busy = true);
    try {
      await widget.onMove(to, _note.text.trim());
      if (mounted) {
        Navigator.of(context).pop();
        showMessage(context, '${tr.code(to)} ✓');
      }
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [StatusChip(widget.status)]),
      ...widget.details,
      if (widget.next.isNotEmpty) ...[
        const SizedBox(height: 16),
        TextField(controller: _note, minLines: 2, maxLines: 4, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: tr(widget.noteLabel))),
        const SizedBox(height: 12),
        if (_busy)
          const Center(child: CircularProgressIndicator())
        else
          for (final s in widget.next) ...[
            FilledButton.icon(
              style: s == 'CLOSED' ? FilledButton.styleFrom(backgroundColor: Colors.green.shade700) : null,
              onPressed: () => _move(s),
              icon: Icon(s == 'CLOSED' ? Iconsax.tick_circle : Iconsax.arrow_right_1),
              label: Text('${tr('Move to')} ${tr.code(s)}'),
            ),
            const SizedBox(height: 8),
          ],
      ],
    ]);
  }
}
