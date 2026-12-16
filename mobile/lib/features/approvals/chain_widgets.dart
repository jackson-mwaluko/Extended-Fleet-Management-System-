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
import '../ops/approvals_tab.dart';
import 'approvals_data.dart';

/// How long something has waited, as a colour: under a day calm, a day amber,
/// two days red.
Color waitTone(DateTime? since) {
  if (since == null) return Accents.blue;
  final h = DateTime.now().difference(since).inHours;
  return h >= 48 ? Accents.red : h >= 24 ? Accents.amber : Accents.blue;
}

/// "27 h" with a clock, coloured by how long it has waited.
class WaitPill extends StatelessWidget {
  const WaitPill(this.since, {super.key});
  final DateTime? since;

  @override
  Widget build(BuildContext context) {
    final c = waitTone(since);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(color: c.withValues(alpha: .12), borderRadius: BorderRadius.circular(8)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(Iconsax.timer_1, size: 13, color: c),
        const SizedBox(width: 4),
        Text(fmtAgo(since), style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: c)),
      ]),
    );
  }
}

/// "Level 2 of 3" over small segments: done green, current amber, the rest grey.
class LevelProgress extends StatelessWidget {
  const LevelProgress({super.key, required this.item});
  final Json item;

  @override
  Widget build(BuildContext context) {
    final total = item.number('total')?.toInt() ?? 0;
    final done = item.number('done')?.toInt() ?? 0;
    if (total == 0) return const SizedBox.shrink();
    final scheme = Theme.of(context).colorScheme;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
      Text(chainLevelText(item), maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: scheme.onSurfaceVariant)),
      const SizedBox(height: 5),
      Row(children: [
        for (var i = 0; i < total; i++) ...[
          if (i > 0) const SizedBox(width: 4),
          Expanded(
            child: Container(
              height: 6,
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(3),
                color: i < done ? Accents.green : i == done ? Accents.amber : scheme.onSurface.withValues(alpha: .1),
              ),
            ),
          ),
        ],
      ]),
    ]);
  }
}

/// Every level of one expense's approval chain as a timeline: who approved it
/// and when, the level waiting now (and on whom), and the levels to come.
class ChainTrail extends ConsumerWidget {
  const ChainTrail({super.key, required this.item});
  final Json item;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final levels = item.list('levels');
    final approvals = item.list('approvals');
    final waiting = item.obj('waitingFor');
    final waitingStep = waiting?.number('step')?.toInt();
    final people = (waiting?.list('people') ?? const <Json>[]).map((p) => p.str('name')).whereType<String>().toList();
    const dot = 30.0;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      for (final (i, level) in levels.indexed)
        Builder(builder: (_) {
          final step = level.number('step')?.toInt();
          final done = level['done'] == true;
          final current = !done && step == waitingStep;
          final last = i == levels.length - 1;
          final approval = approvals.where((a) => a.number('step')?.toInt() == step).lastOrNull;
          final detail = done
              ? '${tr('Approved by')} ${approval?.obj('by')?.str('name') ?? '—'}${approval?['emergency'] == true ? ' (${tr('emergency')})' : ''} · ${fmtDateTime(approval?.date('at'), lang: tr.lang)}'
              : current
                  ? '${tr('Waiting for')} ${people.isEmpty ? (level.str('label') ?? '') : people.join(', ')}${item.date('waitingSince') != null ? ' · ${fmtAgo(item.date('waitingSince'))}' : ''}'
                  : tr('Not yet');
          return IntrinsicHeight(
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              SizedBox(
                width: dot,
                child: Column(children: [
                  Container(
                    width: dot,
                    height: dot,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: done ? Accents.green : current ? Accents.amber.withValues(alpha: .16) : null,
                      border: done || current ? null : Border.all(color: scheme.outlineVariant, width: 2),
                      boxShadow: current ? [BoxShadow(color: Accents.amber.withValues(alpha: .18), spreadRadius: 4)] : null,
                    ),
                    child: done
                        ? const Icon(Icons.check_rounded, size: 18, color: Colors.white)
                        : current
                            ? const Icon(Iconsax.timer_1, size: 16, color: Accents.amber)
                            : Text('${step ?? ''}', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: scheme.onSurfaceVariant)),
                  ),
                  if (!last)
                    Expanded(
                      child: Container(
                        width: 2,
                        margin: const EdgeInsets.symmetric(vertical: 3),
                        decoration: BoxDecoration(borderRadius: BorderRadius.circular(1), color: done ? Accents.green.withValues(alpha: .5) : scheme.outlineVariant),
                      ),
                    ),
                ]),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Padding(
                  padding: EdgeInsets.only(top: 4, bottom: last ? 0 : 16),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('${step ?? ''}. ${level.str('label') ?? ''}', style: TextStyle(fontWeight: current ? FontWeight.w900 : FontWeight.w700, color: done || current ? null : scheme.onSurfaceVariant)),
                    const SizedBox(height: 2),
                    Text(detail, style: TextStyle(fontSize: 12.5, fontWeight: current ? FontWeight.w700 : null, color: current ? Accents.amber : scheme.onSurfaceVariant)),
                    if (done && (approval?.str('note') ?? '').isNotEmpty) Text('“${approval!.str('note')}”', style: TextStyle(fontSize: 12.5, fontStyle: FontStyle.italic, color: scheme.onSurfaceVariant)),
                  ]),
                ),
              ),
            ]),
          );
        }),
    ]);
  }
}

/// One trip expense or payment request in the chain, with Approve / Return / Reject when it is this
/// user's turn. Returns true when a decision was made.
Future<bool> showChainCase(BuildContext context, Json item) async {
  final done = await showActionSheet<bool>(context, title: fmtMoney(item.number('amount'), item.str('currency')), builder: (_) => _ChainCase(item: item));
  return done == true;
}

class _ChainCase extends ConsumerWidget {
  const _ChainCase({required this.item});
  final Json item;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final api = ref.watch(apiProvider);
    final id = item.str('id') ?? '';
    final left = item.list('levels').where((l) => l['done'] != true).map((l) => l.str('label')).whereType<String>().join(' → ');
    final category = (item.str('category') ?? '').replaceAll('_', ' ').toLowerCase();
    // A purchase requisition shows like a payment request (a numbered document, not a trip expense).
    final payment = isPaymentItem(item) || isPurchaseItem(item) || isTreasuryItem(item);
    final actionPath = item.str('actionPath');
    Future<void> decided(Future<void> Function() action) async {
      await action();
      ref.invalidate(chainInboxProvider);
      if (context.mounted) Navigator.of(context).pop(true);
    }

    final scheme = Theme.of(context).colorScheme;
    final waitingSince = item.date('waitingSince');
    Widget tile(IconData icon, String label, String value, [String? hint]) => Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(color: scheme.onSurface.withValues(alpha: .04), borderRadius: BorderRadius.circular(14)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Icon(icon, size: 14, color: scheme.onSurfaceVariant),
              const SizedBox(width: 5),
              Flexible(child: Text(label.toUpperCase(), maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 10.5, letterSpacing: .5, fontWeight: FontWeight.w800, color: scheme.onSurfaceVariant))),
            ]),
            const SizedBox(height: 4),
            Text(value, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700)),
            if (hint != null) Text(hint, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11.5, color: scheme.onSurfaceVariant)),
          ]),
        );
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [
        Container(
          width: 44,
          height: 44,
          decoration: BoxDecoration(color: Accents.amber.withValues(alpha: .14), borderRadius: BorderRadius.circular(14)),
          child: Icon(payment ? Iconsax.money_send : Iconsax.receipt_2, color: Accents.amber, size: 22),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(item.str('description') ?? category, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5)),
            const SizedBox(height: 4),
            Tag(chainLevelText(item).split(' · ').first, color: Accents.amber),
          ]),
        ),
      ]),
      if (payment && item['isEmergency'] == true) ...[
        const SizedBox(height: 12),
        AlertStrip(tone: AlertTone.warning, icon: Iconsax.flash, message: tr('Emergency request: an emergency approver may approve it ahead of the remaining levels.')),
      ],
      if (item['canAct'] == true && item['actsAsEmergency'] == true) ...[
        const SizedBox(height: 12),
        AlertStrip(tone: AlertTone.warning, icon: Iconsax.flash, message: tr('You are approving as an emergency approver.')),
      ],
      const SizedBox(height: 14),
      if (payment) ...[
        Row(children: [
          Expanded(child: tile(Iconsax.building, isAwardItem(item) ? tr('Supplier') : tr('Pay to'), item.str('payee') ?? item.str('supplierName') ?? '—', item.str('number'))),
          const SizedBox(width: 10),
          Expanded(child: tile(Iconsax.document_text, tr('For'), item.obj('source')?.str('label') ?? item.str('justification') ?? paymentDepartmentLabel(item) ?? '—', item.date('dueDate') != null ? '${tr('Due')} ${fmtDate(item.date('dueDate'), lang: tr.lang)}' : paymentDepartmentLabel(item))),
        ]),
        if (isAwardItem(item) && item['reasonText'] is List && (item['reasonText'] as List).isNotEmpty) ...[
          const SizedBox(height: 10),
          AlertStrip(tone: AlertTone.warning, icon: Iconsax.info_circle, message: '${tr('Needs approval')}: ${(item['reasonText'] as List).map((x) => tr('$x')).join(', ')}'),
        ],
        if ((item.str('justification') ?? '').isNotEmpty) ...[
          const SizedBox(height: 10),
          tile(Iconsax.message_text, isAwardItem(item) ? tr('Why this supplier') : tr('Why'), item.str('justification')!),
        ],
        const SizedBox(height: 10),
      ],
      Row(children: [
        Expanded(child: payment ? tile(Iconsax.wallet_money, tr('Department'), paymentDepartmentLabel(item) ?? (isTreasuryItem(item) ? tr('Treasury') : '—'), category.isEmpty ? null : category) : tile(Iconsax.routing, tr('Trip'), item.str('tripNumber') ?? '—')),
        const SizedBox(width: 10),
        Expanded(child: tile(Iconsax.profile_circle, tr('Recorded by'), item.obj('createdBy')?.str('name') ?? '—', fmtDateTime(item.date('createdAt'), lang: tr.lang))),
      ]),
      const SizedBox(height: 10),
      Row(children: [
        Expanded(child: tile(Iconsax.task_square, tr('Still to approve'), left.isEmpty ? tr('none') : left)),
        const SizedBox(width: 10),
        Expanded(child: tile(Iconsax.timer_1, tr('Waiting'), waitingSince == null ? '—' : fmtAgo(waitingSince), item.obj('waitingFor')?.str('label'))),
      ]),
      const SizedBox(height: 18),
      Text(tr('Approval chain'), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
      const SizedBox(height: 12),
      ChainTrail(item: item),
      if (item['canAct'] == true) ...[
        const SizedBox(height: 14),
        DecisionButtons(
          rejectLabel: tr('Return'),
          onApprove: () => decided(() => approveChainItem(api, id, payment: payment, actionPath: actionPath)),
          onReject: (reason) => decided(() => returnChainItem(api, id, reason, payment: payment, actionPath: actionPath)),
        ),
        TextButton.icon(
          style: TextButton.styleFrom(foregroundColor: Theme.of(context).colorScheme.error),
          onPressed: () async {
            final reason = await askText(context, title: tr('Why is it rejected?'), confirm: tr('Reject'));
            if (reason == null || reason.trim().isEmpty) return;
            try {
              await decided(() => rejectChainItem(api, id, reason.trim(), payment: payment, actionPath: actionPath));
            } catch (e) {
              if (context.mounted) showMessage(context, e.toString(), error: true);
            }
          },
          icon: const Icon(Iconsax.close_square, size: 18),
          label: Text(tr('Reject outright')),
        ),
      ],
    ]);
  }
}

/// "Pending approvals: N" card for home screens. Tapping opens Approvals.
/// Hidden when the user cannot see the chain, or (with [hideWhenEmpty]) when
/// nothing is waiting.
class PendingApprovalsCard extends ConsumerWidget {
  const PendingApprovalsCard({super.key, this.hideWhenEmpty = false});
  final bool hideWhenEmpty;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final data = ref.watch(chainInboxProvider).value;
    if (data == null) return const SizedBox.shrink();
    final mine = data.list('mine');
    final others = data.list('others');
    final total = mine.length + others.length;
    if (hideWhenEmpty && total == 0) return const SizedBox.shrink();
    final oldest = oldestWaiting([...mine, ...others]);
    final parts = [
      if (mine.isNotEmpty) '${mine.length} ${tr('waiting for you')}' else tr('none waiting for you'),
      if (others.isNotEmpty) '${others.length} ${tr('with others')}',
      if (oldest != null) '${tr('oldest')} ${fmtAgo(oldest)}',
    ];
    return TileCard(
      key: const Key('pending-approvals'),
      icon: Iconsax.timer_1,
      iconColor: mine.isNotEmpty ? Accents.amber : Accents.violet,
      title: tr('Pending approvals'),
      subtitle: parts.join(' · '),
      trailing: Row(mainAxisSize: MainAxisSize.min, children: [
        Text('$total', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 22)),
        const SizedBox(width: 4),
        const Icon(Iconsax.arrow_right_3, size: 18),
      ]),
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ApprovalsTab())),
    );
  }
}
