import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';

/// GET /sheq/post-trip-reviews — trucks back from a completed route, held from
/// allocation until SHEQ has reviewed the driver's condition checklist.
final postTripReviewsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/sheq/post-trip-reviews', cache: false));
});

const _deciders = {'SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'GENERAL_MANAGER', 'GCEO'};

/// A report the driver signed off with nothing wrong. Only these can be cleared
/// in bulk — the server enforces the same rule, this just keeps the screen honest.
bool _isClean(Json r) => r.str('status') == 'SUBMITTED' && !r.list('items').any((i) => i.flag('maintenanceRequired'));
bool _isUnwell(Json r) => r.str('status') == 'SUBMITTED' && r.list('items').any((i) => i.flag('maintenanceRequired'));

/// SHEQ's post-trip queue: the driver finished the route, the truck is parked
/// and blocked from new trips until SHEQ clears it back to Fleet or opens a
/// Workshop job card for what the driver reported.
class PostTripReviewsScreen extends ConsumerStatefulWidget {
  const PostTripReviewsScreen({super.key});

  @override
  ConsumerState<PostTripReviewsScreen> createState() => _PostTripReviewsScreenState();
}

class _PostTripReviewsScreenState extends ConsumerState<PostTripReviewsScreen> {
  final Set<String> _picked = {};
  bool _busy = false;

  Future<void> _bulkClear(List<String>? ids) async {
    final tr = ref.read(trProvider);
    setState(() => _busy = true);
    try {
      final res = asJson(await ref.read(apiProvider).post('/sheq/post-trip-reviews/bulk-clear', ids == null ? const {} : {'ids': ids}));
      final cleared = res.list('cleared');
      final skipped = res.list('skipped');
      _picked.clear();
      ref.invalidate(postTripReviewsProvider);
      if (!mounted) return;
      if (cleared.isNotEmpty) {
        showMessage(context, '${cleared.length} ${cleared.length == 1 ? tr('truck cleared and returned to Fleet') : tr('trucks cleared and returned to Fleet')}');
      }
      if (skipped.isNotEmpty) await _showSkipped(skipped, cleared.isEmpty);
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _showSkipped(List<Json> skipped, bool nothingCleared) async {
    final tr = ref.read(trProvider);
    await showActionSheet<void>(
      context,
      title: '${skipped.length} ${skipped.length == 1 ? tr('report skipped') : tr('reports skipped')}',
      builder: (_) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(
          nothingCleared
              ? tr('Nothing was cleared. These reports need a SHEQ decision one at a time.')
              : tr('These were left for a SHEQ decision one at a time.'),
          style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant, fontSize: 13),
        ),
        const SizedBox(height: 12),
        for (final s in skipped)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: InfoTile(
              label: s.str('registrationNumber') ?? tr('Truck'),
              value: s.str('reason') ?? '',
              icon: s.flag('critical') ? Iconsax.danger : Iconsax.warning_2,
            ),
          ),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final canDecide = _deciders.contains(ref.watch(sessionProvider).role);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Post-trip truck reviews'))),
      body: AsyncBody<List<Json>>(
        value: ref.watch(postTripReviewsProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(postTripReviewsProvider.future).then((_) {}),
        builder: (rows) {
          final clean = rows.where(_isClean).toList();
          final unwell = rows.where(_isUnwell).toList();
          final awaitingChecklist = rows.where((r) => r.str('status') == 'PENDING').toList();
          // Keep only picks that are still clean and still in the queue.
          _picked.removeWhere((id) => !clean.any((c) => c.str('id') == id));
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
            KpiGrid(children: [
              KpiTile(label: tr('Waiting for SHEQ'), value: rows.length.toDouble(), icon: Iconsax.shield_tick, color: rows.isEmpty ? Accents.green : Accents.amber),
              KpiTile(label: tr('Reported not in order'), value: unwell.length.toDouble(), icon: Iconsax.danger, color: unwell.isEmpty ? Accents.green : Accents.red),
              KpiTile(label: tr('Signed off clean'), value: clean.length.toDouble(), icon: Iconsax.tick_circle, color: Accents.blue),
              KpiTile(label: tr('Waiting on driver'), value: awaitingChecklist.length.toDouble(), icon: Iconsax.clock, color: Accents.slate),
            ]),

            if (canDecide && clean.isNotEmpty) ...[
              SectionHeader(tr('Clear the clean ones'), count: clean.length),
              _BulkBar(
                clean: clean,
                unwell: unwell.length,
                picked: _picked,
                busy: _busy,
                onToggleAll: (all) => setState(() {
                  _picked.clear();
                  if (all) _picked.addAll(clean.map((c) => c.str('id')!).where((id) => id.isNotEmpty));
                }),
                onClearSelected: () => _bulkClear(_picked.toList()),
                onClearAll: () => _bulkClear(null),
              ),
            ],

            if (unwell.isNotEmpty) ...[
              SectionHeader(tr('Needs a SHEQ decision'), count: unwell.length),
              for (final r in unwell)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _ReviewTile(inspection: r, picked: false, canDecide: canDecide, onPick: null),
                ),
            ],

            if (clean.isNotEmpty) ...[
              SectionHeader(tr('Driver reported all in order'), count: clean.length),
              for (final r in clean)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _ReviewTile(
                    inspection: r,
                    picked: _picked.contains(r.str('id')),
                    canDecide: canDecide,
                    onPick: canDecide
                        ? () => setState(() {
                              final id = r.str('id');
                              if (id == null) return;
                              _picked.contains(id) ? _picked.remove(id) : _picked.add(id);
                            })
                        : null,
                  ),
                ),
            ],

            if (awaitingChecklist.isNotEmpty) ...[
              SectionHeader(tr('Checklist not submitted yet'), count: awaitingChecklist.length),
              for (final r in awaitingChecklist)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _ReviewTile(inspection: r, picked: false, canDecide: canDecide, onPick: null),
                ),
            ],

            if (rows.isEmpty)
              EmptyView(
                title: tr('No truck reports waiting for SHEQ'),
                subtitle: tr('Every truck back from a route is held here until SHEQ clears it or sends it to Workshop.'),
                icon: Iconsax.tick_circle,
              ),
          ]);
        },
      ),
    );
  }
}

class _BulkBar extends ConsumerWidget {
  const _BulkBar({required this.clean, required this.unwell, required this.picked, required this.busy, required this.onToggleAll, required this.onClearSelected, required this.onClearAll});
  final List<Json> clean;
  final int unwell;
  final Set<String> picked;
  final bool busy;
  final void Function(bool all) onToggleAll;
  final VoidCallback onClearSelected;
  final VoidCallback onClearAll;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final allPicked = picked.length == clean.length && clean.isNotEmpty;
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerHighest.withValues(alpha: .5),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: Accents.green.withValues(alpha: .35)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Checkbox(
            value: allPicked,
            tristate: false,
            onChanged: busy ? null : (v) => onToggleAll(v ?? false),
          ),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(
                '${clean.length} ${clean.length == 1 ? tr('report signed off clean') : tr('reports signed off clean')}',
                style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14),
              ),
              Text(
                unwell > 0
                    ? '$unwell ${unwell == 1 ? tr('report has a reported defect and will be skipped') : tr('reports have reported defects and will be skipped')}'
                    : tr('No reported defects in the queue'),
                style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
              ),
            ]),
          ),
        ]),
        const SizedBox(height: 10),
        if (busy)
          const SizedBox(height: 46, child: Center(child: SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2.5))))
        else
          Row(children: [
            Expanded(
              child: OutlinedButton.icon(
                style: OutlinedButton.styleFrom(minimumSize: const Size(0, 46)),
                onPressed: picked.isEmpty ? null : onClearSelected,
                icon: const Icon(Iconsax.tick_square, size: 18),
                label: Text(picked.isEmpty ? tr('Clear selected') : '${tr('Clear selected')} (${picked.length})'),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: FilledButton.icon(
                style: FilledButton.styleFrom(minimumSize: const Size(0, 46), backgroundColor: Accents.green),
                onPressed: onClearAll,
                icon: const Icon(Iconsax.tick_circle, size: 18),
                label: Text(tr('Mark all as fine')),
              ),
            ),
          ]),
      ]),
    );
  }
}

class _ReviewTile extends ConsumerWidget {
  const _ReviewTile({required this.inspection, required this.picked, required this.canDecide, this.onPick});
  final Json inspection;
  final bool picked;
  final bool canDecide;
  final VoidCallback? onPick;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final pending = inspection.str('status') == 'PENDING';
    final findings = inspection.list('items').where((i) => i.flag('maintenanceRequired')).toList();
    final critical = findings.any((i) => i.flag('critical'));
    final reg = inspection.obj('vehicle')?.str('registrationNumber') ?? tr('Truck');
    final rating = inspection.number('overallRating');
    return TileCard(
      icon: pending ? Iconsax.clipboard_text : critical ? Iconsax.danger : findings.isNotEmpty ? Iconsax.warning_2 : Iconsax.tick_circle,
      iconColor: pending ? Accents.slate : critical ? Accents.red : findings.isNotEmpty ? Accents.amber : Accents.green,
      title: '$reg · ${inspection.obj('trip')?.str('number') ?? tr('Completed trip')}',
      subtitle: inspection.obj('driver')?.str('name') ?? tr('Driver condition report'),
      trailing: onPick != null
          ? Checkbox(value: picked, onChanged: (_) => onPick!())
          : canDecide && !pending
              ? const Icon(Iconsax.arrow_right_3, size: 18)
              : null,
      onTap: pending
          ? null
          : canDecide
              ? () => showActionSheet<void>(context, title: reg, builder: (_) => PostTripDecisionSheet(inspection: inspection))
              : null,
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        if (pending)
          Tag(tr('Checklist needed'), color: Accents.slate, icon: Iconsax.clipboard_text)
        else if (findings.isEmpty)
          Tag(tr('All items in order'), color: Accents.green, icon: Iconsax.tick_circle)
        else
          Tag('${findings.length} ${findings.length == 1 ? tr('reported fault') : tr('reported faults')}', color: critical ? Accents.red : Accents.amber, icon: Iconsax.danger),
        if (critical) Tag(tr('Safety critical'), color: Accents.red, icon: Iconsax.danger),
        if (rating != null) Tag('${rating.round()}/5', color: Accents.slate, icon: Iconsax.star),
        Tag(fmtAgo(inspection.date('submittedAt') ?? inspection.date('createdAt')), color: Accents.slate, icon: Iconsax.clock),
      ]),
    );
  }
}

/// Clear one truck back to Fleet, or raise a Workshop job card for what was found.
class PostTripDecisionSheet extends ConsumerStatefulWidget {
  const PostTripDecisionSheet({super.key, required this.inspection});
  final Json inspection;

  @override
  ConsumerState<PostTripDecisionSheet> createState() => _PostTripDecisionSheetState();
}

class _PostTripDecisionSheetState extends ConsumerState<PostTripDecisionSheet> {
  final _notes = TextEditingController();
  final _defect = TextEditingController();
  bool _critical = false;
  bool _busy = false;

  @override
  void dispose() {
    _notes.dispose();
    _defect.dispose();
    super.dispose();
  }

  Future<void> _decide(String decision) async {
    final tr = ref.read(trProvider);
    final findings = widget.inspection.list('items').where((i) => i.flag('maintenanceRequired')).toList();
    final notes = _notes.text.trim();
    final defect = _defect.text.trim();
    if (decision == 'CLEAR_TO_FLEET' && findings.isNotEmpty && notes.isEmpty) {
      showMessage(context, tr('Record your findings before clearing a truck with reported faults'), error: true);
      return;
    }
    if (decision == 'SEND_TO_WORKSHOP' && findings.isEmpty && defect.isEmpty) {
      showMessage(context, tr('Describe the fault you found'), error: true);
      return;
    }
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).post('/sheq/post-trip-reviews/${widget.inspection.str('id')}/decision', {
        'decision': decision,
        'reviewNotes': notes,
        'defect': defect,
        'safetyCritical': _critical,
      });
      ref.invalidate(postTripReviewsProvider);
      if (!mounted) return;
      Navigator.of(context).pop();
      showMessage(context, decision == 'CLEAR_TO_FLEET' ? tr('Cleared and returned to Fleet for allocation') : tr('Job card opened — truck sent to Workshop'));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final items = widget.inspection.list('items');
    final findings = items.where((i) => i.flag('maintenanceRequired')).toList();
    final lockCritical = findings.any((i) => i.flag('critical'));
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(
        findings.isEmpty
            ? tr('The driver reported every item in order.')
            : '${findings.length} ${findings.length == 1 ? tr('item was reported not in order') : tr('items were reported not in order')}.',
        style: const TextStyle(fontWeight: FontWeight.w700),
      ),
      if (findings.isNotEmpty) ...[
        const SizedBox(height: 10),
        for (final f in findings)
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: InfoTile(
              label: '${f.str('label') ?? tr('Item')} · ${(f.number('rating') ?? 0).round()}/5',
              value: f.str('notes') ?? (f.flag('critical') ? tr('Critical item') : tr('Reported not working')),
              icon: f.flag('critical') ? Iconsax.danger : Iconsax.warning_2,
            ),
          ),
      ],
      const SizedBox(height: 14),
      TextField(
        controller: _notes,
        minLines: 2,
        maxLines: 4,
        decoration: InputDecoration(
          labelText: tr('SHEQ review findings'),
          helperText: findings.isEmpty ? tr('Optional') : tr('Required before clearing a truck with reported faults'),
        ),
      ),
      const SizedBox(height: 10),
      TextField(
        controller: _defect,
        minLines: 1,
        maxLines: 3,
        decoration: InputDecoration(
          labelText: tr('Fault for the Workshop job card'),
          helperText: tr('Required when sending to Workshop with no driver-reported fault'),
        ),
      ),
      CheckboxListTile(
        contentPadding: EdgeInsets.zero,
        value: lockCritical || _critical,
        onChanged: lockCritical || _busy ? null : (v) => setState(() => _critical = v ?? false),
        title: Text(tr('Treat as safety critical and ground the truck'), style: const TextStyle(fontSize: 13.5)),
      ),
      const SizedBox(height: 6),
      if (_busy)
        const Center(child: CircularProgressIndicator())
      else ...[
        FilledButton.icon(
          style: FilledButton.styleFrom(minimumSize: const Size(0, 46), backgroundColor: Accents.green),
          onPressed: () => _decide('CLEAR_TO_FLEET'),
          icon: const Icon(Iconsax.tick_circle),
          label: Text(tr('Clear to Fleet')),
        ),
        const SizedBox(height: 8),
        OutlinedButton.icon(
          style: OutlinedButton.styleFrom(minimumSize: const Size(0, 46), foregroundColor: scheme.error, side: BorderSide(color: scheme.error.withValues(alpha: .4))),
          onPressed: () => _decide('SEND_TO_WORKSHOP'),
          icon: const Icon(Iconsax.setting_2),
          label: Text(tr('Send to Workshop')),
        ),
      ],
    ]);
  }
}
