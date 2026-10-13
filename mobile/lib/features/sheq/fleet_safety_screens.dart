import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/contact_actions.dart';
import '../../widgets/ui.dart';
import 'sheq_data.dart';
import 'sheq_widgets.dart';

Color _scoreColor(num? score) => score == null ? Accents.slate : (score < 60 ? Accents.red : (score < 80 ? Accents.amber : Accents.green));

/// Drivers and trucks ranked by safety exposure, worst first.
class FleetSafetyScreen extends ConsumerStatefulWidget {
  const FleetSafetyScreen({super.key});

  @override
  ConsumerState<FleetSafetyScreen> createState() => _FleetSafetyScreenState();
}

class _FleetSafetyScreenState extends ConsumerState<FleetSafetyScreen> {
  String _view = 'DRIVERS';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final drivers = _view == 'DRIVERS';
    final provider = drivers ? driverSafetyProvider : vehicleSafetyProvider;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Driver & truck safety'))),
      body: AsyncBody<List<Json>>(
        value: ref.watch(provider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(provider.future).then((_) {}),
        builder: (rows) {
          num exposure(Json r) => (r.number('violations') ?? 0) + 2 * (r.number('openCases') ?? 0) + 3 * (r.number('criticalPatrolFindings') ?? 0);
          final sorted = [...rows]..sort((a, b) => drivers
              ? (a.number('safetyScore') ?? 101).compareTo(b.number('safetyScore') ?? 101)
              : exposure(b).compareTo(exposure(a)));
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            FilterPills<String>(
              options: const ['DRIVERS', 'TRUCKS'],
              value: _view,
              label: (k) => tr(k == 'DRIVERS' ? 'Drivers' : 'Trucks'),
              onChanged: (k) => setState(() => _view = k),
            ),
            const SizedBox(height: 14),
            if (sorted.isEmpty) EmptyView(title: tr('Nothing here'), icon: Iconsax.truck),
            for (var i = 0; i < sorted.length && i < 200; i++)
              Padding(padding: const EdgeInsets.only(bottom: 8), child: (drivers ? _driverCard(sorted[i], tr) : _truckCard(sorted[i], tr)).animateIn(i)),
          ]);
        },
      ),
    );
  }

  List<Widget> _counts(Json r, Tr tr) => [
        if ((r.number('violations') ?? 0) > 0) Tag('${fmtNum(r.number('violations'), decimals: 0)} ${tr('violations')}', color: Accents.amber, icon: Iconsax.warning_2),
        if ((r.number('openCases') ?? 0) > 0) Tag('${fmtNum(r.number('openCases'), decimals: 0)} ${tr('open cases')}', color: Accents.red, icon: Iconsax.shield_search),
        if ((r.number('criticalPatrolFindings') ?? 0) > 0) Tag('${fmtNum(r.number('criticalPatrolFindings'), decimals: 0)} ${tr('patrol escalations')}', color: Accents.violet, icon: Iconsax.radar_2),
      ];

  Widget _driverCard(Json d, Tr tr) {
    final score = d.number('safetyScore');
    final licence = d.date('licenceExpiry');
    final licenceSoon = licence != null && licence.isBefore(DateTime.now().add(const Duration(days: 30)));
    return TileCard(
      icon: Iconsax.user,
      iconColor: _scoreColor(score),
      title: d.str('name') ?? tr('Driver'),
      subtitle: [d.str('licenceNumber'), if (d.str('opStatus') != null) tr.code(d.str('opStatus'))].whereType<String>().join(' · '),
      trailing: Tag(score == null ? '—' : '${score.round()}', color: _scoreColor(score), icon: Iconsax.shield_tick),
      onTap: d.str('phone') == null ? null : () => callNumber(d.str('phone')!),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        if (d.str('riskRating') != null) Tag(tr.code(d.str('riskRating')), color: statusColor(context, d.str('riskRating')), icon: Iconsax.danger),
        if (licence != null) Tag('${tr('Licence')} ${fmtDateTime(licence, lang: tr.lang).split(',').first}', color: licenceSoon ? Accents.red : Accents.slate, icon: Iconsax.personalcard),
        ..._counts(d, tr),
      ]),
    );
  }

  Widget _truckCard(Json v, Tr tr) {
    final jobs = v.number('openWorkshopJobs') ?? 0;
    final flagged = (v.number('openCases') ?? 0) + (v.number('criticalPatrolFindings') ?? 0) > 0;
    return TileCard(
      icon: Iconsax.truck,
      iconColor: flagged ? Accents.red : Accents.teal,
      title: v.str('registrationNumber') ?? '',
      subtitle: [v.str('make'), v.str('model')].whereType<String>().join(' '),
      trailing: StatusChip(v.str('status')),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        ..._counts(v, tr),
        if (jobs > 0) Tag('$jobs ${tr('workshop jobs')}', color: Accents.blue, icon: Iconsax.setting_2),
        if (!flagged && jobs == 0 && (v.number('violations') ?? 0) == 0) Tag(tr('No open safety items'), color: Accents.green, icon: Iconsax.tick_circle),
      ]),
    );
  }
}

/// Driver safety coaching: move each case through acknowledge → session →
/// driver commitment → independent verification.
class CoachingScreen extends ConsumerStatefulWidget {
  const CoachingScreen({super.key});

  @override
  ConsumerState<CoachingScreen> createState() => _CoachingScreenState();
}

class _CoachingScreenState extends ConsumerState<CoachingScreen> {
  String _filter = 'OPEN';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Driver coaching'))),
      body: AsyncBody<List<Json>>(
        value: ref.watch(coachingProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(coachingProvider.future).then((_) {}),
        builder: (rows) {
          bool closed(Json r) => const {'COMPLETED', 'CANCELLED'}.contains(r.str('status'));
          final now = DateTime.now();
          final filters = {
            'OPEN': rows.where((r) => !closed(r)).toList(),
            'OVERDUE': rows.where((r) => !closed(r) && (r.date('dueDate')?.isBefore(now) ?? false)).toList(),
            'VERIFY': rows.where((r) => r.str('status') == 'AWAITING_VERIFICATION').toList(),
            'CLOSED': rows.where(closed).toList(),
          };
          final visible = filters[_filter]!;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            FilterPills<String>(
              options: filters.keys.toList(),
              value: _filter,
              counts: filters.map((k, v) => MapEntry(k, v.length)),
              label: (k) => tr(switch (k) { 'OPEN' => 'Open', 'OVERDUE' => 'Overdue', 'VERIFY' => 'To verify', _ => 'Closed' }),
              onChanged: (k) => setState(() => _filter = k),
            ),
            const SizedBox(height: 14),
            if (visible.isEmpty) EmptyView(title: tr('Nothing here'), icon: Iconsax.teacher),
            for (var i = 0; i < visible.length; i++) Padding(padding: const EdgeInsets.only(bottom: 8), child: _CoachingCard(row: visible[i]).animateIn(i)),
          ]);
        },
      ),
    );
  }
}

class _CoachingCard extends ConsumerWidget {
  const _CoachingCard({required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final due = row.date('dueDate');
    final late = due != null && due.isBefore(DateTime.now()) && !const {'COMPLETED', 'CANCELLED'}.contains(row.str('status'));
    return TileCard(
      icon: Iconsax.teacher,
      iconColor: late ? Accents.red : statusColor(context, row.str('severity')),
      title: row.str('title') ?? '',
      subtitle: [row.obj('driver')?.str('name'), row.obj('vehicle')?.str('registrationNumber'), tr.code(row.str('reason'))].whereType<String>().join(' · '),
      trailing: StatusChip(row.str('status')),
      onTap: () => showActionSheet<void>(context, title: row.str('coachingNumber') ?? tr('Driver coaching'), builder: (_) => _CoachingSheet(row: row)),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        Tag(tr.code(row.str('severity')), color: statusColor(context, row.str('severity')), icon: Iconsax.danger),
        if (due != null) Tag('${tr('Due')} ${fmtDateTime(due, lang: tr.lang).split(',').first}', color: late ? Accents.red : Accents.slate, icon: Iconsax.calendar_1),
      ]),
    );
  }
}

class _CoachingSheet extends ConsumerStatefulWidget {
  const _CoachingSheet({required this.row});
  final Json row;

  @override
  ConsumerState<_CoachingSheet> createState() => _CoachingSheetState();
}

class _CoachingSheetState extends ConsumerState<_CoachingSheet> {
  final _note = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  /// The note each move records, and whether the backend requires it.
  static const _noteField = {'AWAITING_VERIFICATION': 'driverCommitment', 'COMPLETED': 'verificationNotes', 'ESCALATED': 'escalationReason'};

  Future<void> _move(String to) async {
    final tr = ref.read(trProvider);
    final field = _noteField[to];
    if (field != null && _note.text.trim().isEmpty) return showMessage(context, tr(_noteLabel(to)), error: true);
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).patch('/sheq/driver-coaching/${widget.row.str('id')}', {'status': to, ?field: _note.text.trim()});
      ref.invalidate(coachingProvider);
      ref.invalidate(sheqControlSummaryProvider);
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

  String _noteLabel(String to) => switch (to) {
        'AWAITING_VERIFICATION' => 'What did the driver commit to?',
        'COMPLETED' => 'How did you verify the change?',
        'ESCALATED' => 'Why escalate?',
        _ => 'Comment',
      };

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final r = widget.row;
    final status = r.str('status') ?? '';
    final next = coachingNext[status];
    final canEscalate = !const {'COMPLETED', 'ESCALATED', 'CANCELLED'}.contains(status);
    final ownCase = r.str('coachId') != null && r.str('coachId') == ref.watch(sessionProvider).user?.str('id');
    final needsNote = next != null && _noteField.containsKey(next);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [StatusChip(status), const Spacer(), Tag(tr.code(r.str('reason')), color: Accents.violet)]),
      const SizedBox(height: 12),
      Text(r.str('title') ?? '', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
      DetailField(tr('Driver'), [r.obj('driver')?.str('name'), r.obj('vehicle')?.str('registrationNumber')].whereType<String>().join(' · ')),
      DetailField(tr('Summary'), r.str('summary')),
      DetailField(tr('Action plan'), r.str('actionPlan')),
      DetailField(tr('Driver commitment'), r.str('driverCommitment')),
      DetailField(tr('Verification notes'), r.str('verificationNotes')),
      DetailField(tr('Escalation reason'), r.str('escalationReason')),
      if (next != null || canEscalate) ...[
        const SizedBox(height: 16),
        TextField(
          controller: _note,
          minLines: 2,
          maxLines: 4,
          textCapitalization: TextCapitalization.sentences,
          decoration: InputDecoration(labelText: tr(needsNote ? _noteLabel(next) : 'Comment')),
        ),
        if (next == 'COMPLETED' && ownCase) ...[
          const SizedBox(height: 10),
          AlertStrip(message: tr('You coached this driver, so a different SHEQ user must verify it.'), icon: Iconsax.info_circle),
        ],
        const SizedBox(height: 12),
        if (_busy)
          const Center(child: CircularProgressIndicator())
        else ...[
          if (next != null && !(next == 'COMPLETED' && ownCase))
            FilledButton.icon(onPressed: () => _move(next), icon: const Icon(Iconsax.arrow_right_1), label: Text('${tr('Move to')} ${tr.code(next)}')),
          if (canEscalate) ...[
            const SizedBox(height: 8),
            OutlinedButton.icon(onPressed: () => _move('ESCALATED'), icon: const Icon(Iconsax.warning_2, color: Accents.amber), label: Text(tr('Escalate'))),
          ],
        ],
      ],
    ]);
  }
}
