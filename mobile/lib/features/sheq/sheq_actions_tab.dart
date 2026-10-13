import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/photo_field.dart';
import '../../widgets/ui.dart';
import '../issues/issue_detail_screen.dart';
import 'sheq_data.dart';

/// Corrective / preventive actions (CAPA) with one-tap status moves.
class SheqActionsTab extends ConsumerStatefulWidget {
  const SheqActionsTab({super.key, this.initialFilter = 'OPEN'});

  /// One of OPEN, OVERDUE, VERIFY, CLOSED.
  final String initialFilter;

  @override
  ConsumerState<SheqActionsTab> createState() => _SheqActionsTabState();
}

class _SheqActionsTabState extends ConsumerState<SheqActionsTab> {
  late String _filter = widget.initialFilter;

  bool _isOverdue(Json a) {
    final due = a.date('dueDate');
    return a.str('status') == 'OVERDUE' || (due != null && due.isBefore(DateTime.now()) && !const {'CLOSED', 'VERIFIED', 'COMPLETED', 'REJECTED'}.contains(a.str('status')));
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Corrective actions'))),
      body: AsyncBody<List<Json>>(
        value: ref.watch(sheqActionsProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(sheqActionsProvider.future).then((_) {}),
        builder: (rows) {
          bool closed(Json a) => const {'CLOSED', 'VERIFIED', 'REJECTED'}.contains(a.str('status'));
          final filters = {
            'OPEN': rows.where((a) => !closed(a)).toList(),
            'OVERDUE': rows.where(_isOverdue).toList(),
            'VERIFY': rows.where((a) => a.str('status') == 'PENDING_VERIFICATION').toList(),
            'CLOSED': rows.where(closed).toList(),
          };
          final visible = filters[_filter]!;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
            FilterPills<String>(
              options: filters.keys.toList(),
              value: _filter,
              counts: filters.map((k, v) => MapEntry(k, v.length)),
              label: (k) => tr(switch (k) { 'OPEN' => 'Open', 'OVERDUE' => 'Overdue', 'VERIFY' => 'To verify', _ => 'Closed' }),
              onChanged: (k) => setState(() => _filter = k),
            ),
            const SizedBox(height: 14),
            if (visible.isEmpty) EmptyView(title: tr('Nothing here'), icon: Iconsax.clipboard_tick),
            for (var i = 0; i < visible.length; i++)
              Padding(padding: const EdgeInsets.only(bottom: 10), child: _ActionCard(action: visible[i], overdue: _isOverdue(visible[i])).animateIn(i)),
          ]);
        },
      ),
    );
  }
}

class _ActionCard extends ConsumerWidget {
  const _ActionCard({required this.action, required this.overdue});
  final Json action;
  final bool overdue;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final pct = (action.number('completionPct') ?? 0).toDouble();
    return TileCard(
      icon: action.str('type') == 'PREVENTIVE' ? Iconsax.shield_tick : Iconsax.repeat_circle,
      iconColor: overdue ? Accents.red : Accents.teal,
      title: action.str('actionNumber') ?? tr('Action'),
      subtitle: action.str('description'),
      trailing: StatusChip(action.str('status')),
      onTap: () => _openAction(context, ref, action),
      footer: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Wrap(spacing: 6, runSpacing: 6, children: [
          if (action.date('dueDate') != null) Tag('${tr('Due')} ${fmtDateTime(action.date('dueDate'), lang: tr.lang).split(',').first}', color: overdue ? Accents.red : Accents.slate, icon: Iconsax.calendar_1),
          if (action.str('priority') != null) Tag(tr.code(action.str('priority')), color: statusColor(context, action.str('priority')), icon: Iconsax.flag),
          if (action.str('responsibleDept') != null) Tag(action.str('responsibleDept')!, color: Accents.blue, icon: Iconsax.people),
        ]),
        const SizedBox(height: 10),
        ClipRRect(
          borderRadius: BorderRadius.circular(6),
          child: TweenAnimationBuilder<double>(
            tween: Tween(begin: 0, end: pct / 100),
            duration: const Duration(milliseconds: 800),
            builder: (_, v, _) => LinearProgressIndicator(value: v, minHeight: 6, color: Accents.teal, backgroundColor: Accents.teal.withValues(alpha: .12)),
          ),
        ),
      ]),
    );
  }
}

Future<void> _openAction(BuildContext context, WidgetRef ref, Json action) async {
  final tr = ref.read(trProvider);
  await showActionSheet<void>(
    context,
    title: action.str('actionNumber') ?? tr('Action'),
    builder: (ctx) => _ActionSheet(action: action),
  );
}

class _ActionSheet extends ConsumerStatefulWidget {
  const _ActionSheet({required this.action});
  final Json action;

  @override
  ConsumerState<_ActionSheet> createState() => _ActionSheetState();
}

class _ActionSheetState extends ConsumerState<_ActionSheet> {
  late double _pct = (widget.action.number('completionPct') ?? 0).toDouble();
  final _notes = TextEditingController();
  final _review = TextEditingController();
  XFile? _evidence;
  int _evidenceAdded = 0;
  bool _busy = false;

  @override
  void dispose() {
    _notes.dispose();
    _review.dispose();
    super.dispose();
  }

  /// Evidence is stored on the action's SHEQ case, named after the action so
  /// reviewers can tell which action it proves.
  Future<void> _uploadEvidence() async {
    final file = _evidence;
    final reportId = widget.action.str('reportId');
    if (file == null || reportId == null) return;
    setState(() => _busy = true);
    try {
      final ext = file.name.contains('.') ? file.name.split('.').last : 'jpg';
      final named = XFile(file.path, name: '${widget.action.str('actionNumber') ?? 'action'}-evidence-${DateTime.now().millisecondsSinceEpoch}.$ext');
      await ref.read(apiProvider).upload(named, path: '/sheq/reports/$reportId/attachments');
      if (mounted) {
        setState(() {
          _evidence = null;
          _evidenceAdded++;
        });
        showMessage(context, ref.read(trProvider)('Evidence added to the case'));
      }
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _save({String? status}) async {
    final tr = ref.read(trProvider);
    if (status == 'VERIFIED' && _review.text.trim().isEmpty) return showMessage(context, tr('Say how you checked the action worked.'), error: true);
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).patch('/sheq/actions/${widget.action.str('id')}', {
        'status': ?status,
        'completionPct': status == 'COMPLETED' ? 100 : _pct.round(),
        if (_notes.text.trim().isNotEmpty) 'completionNotes': _notes.text.trim(),
        if (status == 'VERIFIED') 'effectivenessReview': _review.text.trim(),
        if (status == 'CLOSED' && _review.text.trim().isNotEmpty) 'closureComments': _review.text.trim(),
      });
      ref.invalidate(sheqActionsProvider);
      if (mounted) {
        Navigator.of(context).pop();
        showMessage(context, ref.read(trProvider)('Saved'));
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
    final status = widget.action.str('status') ?? '';
    final next = capaNext[status] ?? const [];
    final reviewing = next.contains('VERIFIED') || next.contains('CLOSED');
    final reportId = widget.action.str('reportId');
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [StatusChip(status), const Spacer(), if (widget.action.str('type') != null) Tag(tr.code(widget.action.str('type')), color: Accents.blue)]),
      const SizedBox(height: 12),
      Text(widget.action.str('description') ?? '', style: const TextStyle(fontSize: 15)),
      if (widget.action.str('requiredEvidence') != null) ...[
        const SizedBox(height: 10),
        AlertStrip(message: '${tr('Evidence required')}: ${widget.action.str('requiredEvidence')}', icon: Iconsax.document_text),
      ],
      const SizedBox(height: 16),
      Text('${tr('Progress')} · ${_pct.round()}%', style: const TextStyle(fontWeight: FontWeight.w700)),
      Slider(value: _pct, max: 100, divisions: 20, label: '${_pct.round()}%', onChanged: (v) => setState(() => _pct = v)),
      TextField(controller: _notes, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: tr('Completion notes'))),
      if (reportId != null) ...[
        const SizedBox(height: 16),
        PhotoField(
          label: 'Evidence photo',
          file: _evidence,
          onChanged: (f) => setState(() => _evidence = f),
          existingLabel: _evidenceAdded > 0 ? '$_evidenceAdded ${tr('added to the case')}' : null,
        ),
        if (_evidence != null) ...[
          const SizedBox(height: 8),
          FilledButton.tonalIcon(onPressed: _busy ? null : _uploadEvidence, icon: const Icon(Iconsax.document_upload), label: Text(tr('Upload evidence'))),
        ],
      ],
      if (reviewing) ...[
        const SizedBox(height: 16),
        TextField(controller: _review, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: tr('Effectiveness review / closure comment'))),
      ],
      const SizedBox(height: 16),
      if (_busy)
        const Center(child: CircularProgressIndicator())
      else ...[
        OutlinedButton.icon(onPressed: () => _save(), icon: const Icon(Iconsax.save_2), label: Text(tr('Save progress'))),
        if (reportId != null) ...[
          const SizedBox(height: 8),
          TextButton.icon(
            onPressed: () {
              final navigator = Navigator.of(context);
              navigator.pop();
              navigator.push(MaterialPageRoute(builder: (_) => IssueDetailScreen(issueId: reportId)));
            },
            icon: const Icon(Iconsax.shield_search),
            label: Text(tr('Open SHEQ case')),
          ),
        ],
        for (final s in next) ...[
          const SizedBox(height: 8),
          FilledButton.icon(
            style: s == 'REJECTED' ? FilledButton.styleFrom(backgroundColor: Theme.of(context).colorScheme.error) : null,
            onPressed: () => _save(status: s),
            icon: Icon(s == 'REJECTED' ? Iconsax.close_circle : Iconsax.arrow_right_1),
            label: Text('${tr('Move to')} ${tr.code(s)}'),
          ),
        ],
      ],
    ]);
  }
}
