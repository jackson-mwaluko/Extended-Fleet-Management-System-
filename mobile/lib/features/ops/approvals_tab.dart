import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import 'ops_data.dart';

/// One inbox for every decision waiting on this user: trips to dispatch,
/// fuel, expenses, mileage, fines, delay explanations and handovers.
class ApprovalsTab extends ConsumerStatefulWidget {
  const ApprovalsTab({super.key});

  @override
  ConsumerState<ApprovalsTab> createState() => _ApprovalsTabState();
}

class _ApprovalsTabState extends ConsumerState<ApprovalsTab> {
  ApprovalKind? _filter;
  final _done = <String>{};

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Approvals'))),
      body: AsyncBody<List<ApprovalItem>>(
        value: ref.watch(approvalsProvider),
        skeletonHeader: false,
        onRefresh: () {
          _done.clear();
          return ref.refresh(approvalsProvider.future).then((_) {});
        },
        builder: (all) {
          final pending = all.where((a) => !_done.contains(a.id)).toList();
          final counts = <ApprovalKind?, int>{null: pending.length};
          for (final a in pending) {
            counts[a.kind] = (counts[a.kind] ?? 0) + 1;
          }
          final kinds = <ApprovalKind?>[null, ...ApprovalKind.values.where((k) => counts.containsKey(k))];
          final visible = pending.where((a) => _filter == null || a.kind == _filter).toList();
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
            if (kinds.length > 2)
              FilterPills<ApprovalKind?>(
                options: kinds,
                value: kinds.contains(_filter) ? _filter : null,
                counts: counts,
                label: (k) => k == null ? tr('All') : tr(_kindLabel(k)),
                onChanged: (k) => setState(() => _filter = k),
              ),
            const SizedBox(height: 12),
            if (visible.isEmpty)
              EmptyView(title: tr('You are all caught up'), subtitle: tr('New requests will appear here.'), icon: Iconsax.verify).animate().fadeIn().scale(begin: const Offset(.9, .9)),
            for (var i = 0; i < visible.length; i++)
              Padding(
                key: ValueKey(visible[i].id),
                padding: const EdgeInsets.only(bottom: 12),
                child: _ApprovalCard(
                  item: visible[i],
                  onDone: () {
                    setState(() => _done.add(visible[i].id));
                    showMessage(context, tr('Done'));
                  },
                ).animateIn(i),
              ),
          ]);
        },
      ),
    );
  }
}

String _kindLabel(ApprovalKind k) => switch (k) {
      ApprovalKind.trip => 'Trips',
      ApprovalKind.fuel => 'Fuel',
      ApprovalKind.expense => 'Expenses',
      ApprovalKind.mileage => 'Mileage',
      ApprovalKind.fine => 'Fines',
      ApprovalKind.logbook => 'Logbook',
      ApprovalKind.overstay => 'Delays',
      ApprovalKind.handover => 'Handovers',
    };

(IconData, Color) _kindStyle(ApprovalKind k) => switch (k) {
      ApprovalKind.trip => (Iconsax.routing, Accents.blue),
      ApprovalKind.fuel => (Iconsax.gas_station, Accents.amber),
      ApprovalKind.expense => (Iconsax.receipt_2, Accents.violet),
      ApprovalKind.mileage => (Iconsax.money_send, Accents.teal),
      ApprovalKind.fine => (Iconsax.judge, Accents.red),
      ApprovalKind.logbook => (Iconsax.book, Accents.teal),
      ApprovalKind.overstay => (Iconsax.timer_1, Accents.amber),
      ApprovalKind.handover => (Iconsax.convert_card, Accents.slate),
    };

class _ApprovalCard extends ConsumerWidget {
  const _ApprovalCard({required this.item, required this.onDone});
  final ApprovalItem item;
  final VoidCallback onDone;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final (icon, color) = _kindStyle(item.kind);
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: scheme.surface,
        borderRadius: BorderRadius.circular(22),
        border: Border.all(color: item.urgent ? Accents.red.withValues(alpha: .5) : scheme.outlineVariant.withValues(alpha: .45)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(color: color.withValues(alpha: .12), borderRadius: BorderRadius.circular(14)),
            child: Icon(icon, color: color, size: 22),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Flexible(child: Text(tr(_kindLabel(item.kind)).toUpperCase(), maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: color, fontWeight: FontWeight.w800, fontSize: 11, letterSpacing: .6))),
                if (item.urgent) ...[const SizedBox(width: 6), Tag(tr('Emergency'), color: Accents.red, icon: Iconsax.flash)],
                const Spacer(),
                const SizedBox(width: 6),
                Text(fmtAgo(item.at), style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
              ]),
              const SizedBox(height: 4),
              Text(item.title, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5)),
              if (item.subtitle.isNotEmpty) ...[
                const SizedBox(height: 3),
                Text(item.subtitle, maxLines: 3, overflow: TextOverflow.ellipsis, style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 13)),
              ],
            ]),
          ),
        ]),
        if (item.amount != null && item.kind != ApprovalKind.fuel || item.status != null) ...[
          const SizedBox(height: 12),
          Row(children: [
            if (item.status != null) StatusChip(item.status),
            const Spacer(),
            if (item.amount != null && item.kind != ApprovalKind.fuel)
              Flexible(
                flex: 4,
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerRight,
                  child: Text(fmtMoney(item.amount, item.currency), style: headingStyle(18)),
                ),
              ),
          ]),
        ],
        const SizedBox(height: 14),
        DecisionButtons(
          approveLabel: item.approveLabel == null ? null : tr(item.approveLabel!),
          rejectLabel: item.rejectLabel == null ? null : tr(item.rejectLabel!),
          onApprove: () async {
            num? litres;
            if (item.askLitres != null) {
              final value = await askText(context, title: tr('Approved litres'), confirm: tr('Approve'), initial: item.askLitres!.round().toString(), number: true);
              if (value == null) return;
              litres = num.tryParse(value);
            }
            await item.approve(litres: litres);
            onDone();
          },
          onReject: item.reject == null
              ? null
              : (reason) async {
                  await item.reject!(reason);
                  onDone();
                },
        ),
      ]),
    );
  }
}
