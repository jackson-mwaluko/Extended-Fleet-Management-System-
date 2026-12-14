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
import '../fuel/fuel_form.dart';
import '../leave/leave_data.dart';
import '../leave/leave_screens.dart';
import 'hr_data.dart';

/// The HR Manager's inbox: leave requests and salary advances waiting for
/// their decision, in one list with a filter.
class HrApprovalsTab extends ConsumerStatefulWidget {
  const HrApprovalsTab({super.key});

  @override
  ConsumerState<HrApprovalsTab> createState() => _HrApprovalsTabState();
}

class _HrApprovalsTabState extends ConsumerState<HrApprovalsTab> {
  String _view = 'ALL';

  Future<void> _refresh() async {
    ref.invalidate(leaveApprovalsProvider);
    ref.invalidate(advanceApprovalsProvider);
    final s = ref.read(sessionProvider);
    await Future.wait([
      if (s.leaveApprove) ref.read(leaveApprovalsProvider.future),
      if (s.advanceReview) ref.read(advanceApprovalsProvider.future),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final s = ref.watch(sessionProvider);
    final leave = s.leaveApprove ? ref.watch(leaveApprovalsProvider) : const AsyncValue<List<Json>>.data([]);
    final advances = s.advanceReview ? ref.watch(advanceApprovalsProvider) : const AsyncValue<List<Json>>.data([]);
    final leaveRows = leave.value ?? const <Json>[];
    final advanceRows = advances.value ?? const <Json>[];
    final total = leaveRows.length + advanceRows.length;
    final showLeave = s.leaveApprove && _view != 'ADVANCES';
    final showAdvances = s.advanceReview && _view != 'LEAVE';
    var i = 0;

    Widget section(AsyncValue<List<Json>> value, String title, Widget Function(Json) card) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          SectionHeader(title, count: value.value?.length),
          if (value.isLoading && !value.hasValue)
            const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()))
          else if (value.hasError)
            AlertStrip(message: '${value.error}', tone: AlertTone.error)
          else if ((value.value ?? const []).isEmpty)
            AlertStrip(message: tr('Nothing waiting for you'), tone: AlertTone.success)
          else
            for (final r in value.value!) Padding(padding: const EdgeInsets.only(bottom: 8), child: card(r).animateIn(i++)),
        ]);

    return Scaffold(
      body: RefreshIndicator(
        onRefresh: _refresh,
        child: AuroraListView(children: [
          AuroraHero(
            caption: total == 0 ? tr('All clear') : '$total ${tr('waiting for you')}',
            title: tr('Approvals'),
          ),
          if (s.leaveApprove && s.advanceReview) ...[
            const SizedBox(height: 12),
            FilterPills<String>(
              options: const ['ALL', 'LEAVE', 'ADVANCES'],
              value: _view,
              counts: {'ALL': total, 'LEAVE': leaveRows.length, 'ADVANCES': advanceRows.length},
              label: (v) => switch (v) { 'LEAVE' => tr('Leave'), 'ADVANCES' => tr('Salary advances'), _ => tr('All') },
              onChanged: (v) => setState(() => _view = v),
            ),
          ],
          if (!s.leaveApprove && !s.advanceReview)
            Padding(padding: const EdgeInsets.only(top: 16), child: AlertStrip(message: tr('You have no HR approvals to make.'))),
          if (showLeave) section(leave, tr('Leave requests'), (r) => LeaveApprovalCard(row: r, onDecided: _refresh)),
          if (showAdvances) section(advances, tr('Salary advances'), (r) => AdvanceApprovalCard(row: r, onDecided: _refresh)),
        ]),
      ),
    );
  }
}

/// Salary advances waiting for the caller, on their own screen (any reviewer,
/// e.g. from the Me tab). Gate with `session.advanceReview`.
class AdvanceApprovalsScreen extends ConsumerWidget {
  const AdvanceApprovalsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(advanceApprovalsProvider);
    Future<void> refresh() async {
      ref.invalidate(advanceApprovalsProvider);
      await ref.read(advanceApprovalsProvider.future);
    }

    return Scaffold(
      appBar: AppBar(title: Text(tr('Salary advances to approve'))),
      body: AsyncBody<List<Json>>(
        value: value,
        skeletonHeader: false,
        onRefresh: refresh,
        builder: (rows) => ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 24), children: [
          if (rows.isEmpty) EmptyView(title: tr('Nothing waiting for you'), subtitle: tr('Requests appear here when they reach your stage.'), icon: Iconsax.tick_circle),
          for (final (i, r) in rows.indexed)
            Padding(padding: const EdgeInsets.only(bottom: 8), child: AdvanceApprovalCard(row: r, onDecided: refresh).animateIn(i)),
        ]),
      ),
    );
  }
}

num? _amount(Json r) => r.number('approvedAmount') ?? r.number('requestedAmount');

/// One salary advance waiting at the caller's stage: tap for the details
/// and the chain, approve or reject from the card.
class AdvanceApprovalCard extends ConsumerWidget {
  const AdvanceApprovalCard({super.key, required this.row, required this.onDecided});

  /// A /advances/queue row, with `_stage` set by [advanceApprovalsProvider].
  final Json row;
  final Future<void> Function() onDecided;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final r = row;
    final installments = r.number('numberOfInstallments');
    return TileCard(
      icon: Iconsax.money_send,
      iconColor: Accents.violet,
      title: '${employeeName(r.obj('employee'))} · ${fmtMoney(_amount(r))}',
      subtitle: [
        r.str('reference'),
        '${tr('Stage')}: ${tr(advanceStageLabel(r.str('_stage')))}',
        if (installments != null) '${fmtMoney(r.number('installment'))} × ${fmtNum(installments, decimals: 0)}',
        if (r.flag('requiresGceo')) tr('Needs GCEO'),
      ].whereType<String>().join(' · '),
      onTap: () => showActionSheet<void>(context, title: '${tr('Salary advance')} ${r.str('reference') ?? ''}', builder: (_) => AdvanceDetail(row: r, onDecided: onDecided)),
      footer: Row(children: [
        Expanded(child: OutlinedButton(onPressed: () => decideAdvanceFlow(context, ref, r, 'REJECTED', onDecided), style: OutlinedButton.styleFrom(foregroundColor: Accents.red), child: Text(tr('Reject')))),
        const SizedBox(width: 8),
        Expanded(child: FilledButton(onPressed: () => decideAdvanceFlow(context, ref, r, 'APPROVED', onDecided), child: Text(tr('Approve')))),
      ]),
    );
  }
}

/// Asks for a comment (required to reject or return) and sends the decision.
Future<bool> decideAdvanceFlow(BuildContext context, WidgetRef ref, Json r, String decision, Future<void> Function() onDecided) async {
  final tr = ref.read(trProvider);
  final done = await openFuelForm(
    context, ref,
    title: switch (decision) { 'APPROVED' => 'Approve advance', 'RETURNED' => 'Return advance', _ => 'Reject advance' },
    intro: '${employeeName(r.obj('employee'))} · ${fmtMoney(_amount(r))} · ${tr('Stage')}: ${tr(advanceStageLabel(r.str('_stage')))}',
    fields: [FuelField('comment', decision == 'APPROVED' ? 'Comment' : 'Reason', kind: FuelFieldKind.multiline, required: decision != 'APPROVED')],
    submitLabel: switch (decision) { 'APPROVED' => 'Approve', 'RETURNED' => 'Return', _ => 'Reject' },
    successMessage: switch (decision) { 'APPROVED' => 'Advance approved', 'RETURNED' => 'Advance returned', _ => 'Advance rejected' },
    danger: decision == 'REJECTED',
    onSubmit: (v) => decideAdvance(ref.read(apiProvider), r, decision, v['comment'] as String?),
  );
  if (done) await onDecided();
  return done;
}

/// The advance in full (GET /advances/:id): amounts, recovery, the salary
/// snapshots taken at submission, the reason and the approval chain, with
/// approve / return / reject.
class AdvanceDetail extends ConsumerWidget {
  const AdvanceDetail({super.key, required this.row, required this.onDecided});
  final Json row;
  final Future<void> Function() onDecided;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final full = ref.watch(advanceDetailProvider(row.str('id') ?? ''));
    // The queue row already has everything but may be stale; prefer the fresh copy.
    final r = <String, dynamic>{...row, ...?full.value, '_stage': row.str('_stage')};
    final status = r.str('status');
    final decidable = status == null || stageForStatus(status) == r.str('_stage');

    Future<void> decide(String decision) async {
      final navigator = Navigator.of(context);
      final done = await decideAdvanceFlow(context, ref, r, decision, onDecided);
      if (done && navigator.mounted) navigator.pop();
    }

    Widget line(String label, String value) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(child: Text(tr(label), style: TextStyle(color: scheme.onSurfaceVariant))),
            const SizedBox(width: 12),
            Flexible(child: Text(value, textAlign: TextAlign.right, style: const TextStyle(fontWeight: FontWeight.w700))),
          ]),
        );

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [
        Expanded(child: Text(employeeName(r.obj('employee')), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
        Tag(tr.code(status), color: advanceStatusColor(status)),
      ]),
      if (full.isLoading) const Padding(padding: EdgeInsets.only(top: 8), child: LinearProgressIndicator()),
      const SizedBox(height: 8),
      line('Requested', fmtMoney(r.number('requestedAmount'))),
      if (r.number('approvedAmount') != null) line('Approved', fmtMoney(r.number('approvedAmount'))),
      line('Paid out (after fee)', fmtMoney(r.number('netDisbursed'))),
      line('Recovery', '${fmtMoney(r.number('installment'))} × ${fmtNum(r.number('numberOfInstallments') ?? 1, decimals: 0)}'),
      if (r.str('firstRecoveryPeriod') != null) line('Recovered over', '${periodLabel(r.str('firstRecoveryPeriod'))} – ${periodLabel(r.str('lastRecoveryPeriod'))}'),
      if (r.number('currentSalarySnapshot') != null) line('Basic salary', fmtMoney(r.number('currentSalarySnapshot'))),
      if (r.number('estimatedNetSnapshot') != null) line('Estimated net pay', fmtMoney(r.number('estimatedNetSnapshot'))),
      if (r.number('maxEligibleSnapshot') != null) line('Most they can get', fmtMoney(r.number('maxEligibleSnapshot'))),
      if (r.number('existingOutstandingSnapshot') != null) line('Already owing', fmtMoney(r.number('existingOutstandingSnapshot'))),
      if (r.number('remainingNetSnapshot') != null) line('Net pay left after', fmtMoney(r.number('remainingNetSnapshot'))),
      if (r.flag('requiresGceo')) ...[const SizedBox(height: 8), AlertStrip(tone: AlertTone.warning, message: tr('Above the GCEO threshold: the GCEO decides last.'))],
      if (r.str('reason') != null) ...[const SizedBox(height: 10), Text(r.str('reason')!)],
      if (r.list('approvals').isNotEmpty) ...[
        const SizedBox(height: 12),
        Text(tr('Approval chain'), style: const TextStyle(fontWeight: FontWeight.w800)),
        for (final a in r.list('approvals'))
          ListTile(
            dense: true,
            contentPadding: EdgeInsets.zero,
            leading: Icon(
              switch (a.str('decision')) { 'APPROVED' => Iconsax.tick_circle, 'REJECTED' => Iconsax.close_circle, 'RETURNED' => Iconsax.undo, _ => Iconsax.clock },
              color: switch (a.str('decision')) { 'APPROVED' => Accents.green, 'REJECTED' => Accents.red, 'RETURNED' => Accents.amber, _ => scheme.onSurfaceVariant },
            ),
            title: Text(tr(advanceStageLabel(a.str('stage')))),
            subtitle: a.str('comment') == null ? null : Text(a.str('comment')!),
            trailing: Text(a.str('decision') == null ? tr('Waiting') : tr.code(a.str('decision'))),
          ),
      ],
      if (full.hasError) ...[const SizedBox(height: 8), AlertStrip(message: '${full.error}', tone: AlertTone.warning)],
      const SizedBox(height: 16),
      if (decidable) ...[
        Row(children: [
          Expanded(child: OutlinedButton(onPressed: () => decide('REJECTED'), style: OutlinedButton.styleFrom(foregroundColor: Accents.red), child: Text(tr('Reject')))),
          const SizedBox(width: 8),
          Expanded(child: OutlinedButton(onPressed: () => decide('RETURNED'), style: OutlinedButton.styleFrom(foregroundColor: Accents.amber), child: Text(tr('Return')))),
        ]),
        const SizedBox(height: 8),
        FilledButton(onPressed: () => decide('APPROVED'), child: Text(tr('Approve'))),
      ] else
        AlertStrip(message: tr('This advance has moved on since the list was loaded.')),
    ]);
  }
}
