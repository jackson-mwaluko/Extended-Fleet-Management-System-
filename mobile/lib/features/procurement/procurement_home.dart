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
import '../common/sync_status.dart';
import '../issues/issues_tab.dart';
import '../ops/ops_data.dart';
import 'procurement_data.dart';
import 'procurement_screens.dart';

/// The procurement team's dashboard: where every department's requests stand,
/// what is late or unassigned, and which departments are buying most
/// (computed from GET /procurement/queue, the same list as the Queue tab).
class ProcurementHomeTab extends ConsumerWidget {
  const ProcurementHomeTab({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final orders = session.goodsReceiving ? ref.watch(openOrdersProvider).value : null;
    final approvals = session.role == 'PROCUREMENT_MANAGER' ? ref.watch(approvalsCountProvider) : null;

    void openQueue(String filter) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => PurchaseQueueScreen(initialFilter: filter)));

    return Scaffold(
      body: AsyncBody<List<Json>>(
        immersive: true,
        value: ref.watch(procurementQueueProvider),
        onRefresh: () async {
          ref.invalidate(openOrdersProvider);
          await ref.refresh(procurementQueueProvider.future).then((_) {});
        },
        builder: (rows) {
          final s = procurementSummary(rows);
          final lateRows = rows.where((r) => purchaseOpen(r) && r.obj('tracker')?['delayed'] == true).toList();
          final maxDept = s.byDepartment.isEmpty ? 1 : s.byDepartment.first.$2;
          var i = 0;
          return AuroraListView(children: [
            GreetingHero(
              page: tr('Procurement'),
              actions: const [AlertsBell(onHero: true)],
              bottom: Wrap(spacing: 8, runSpacing: 8, children: [
                HeroStat(icon: Iconsax.box, text: '${s.open} ${tr('open requests')}'),
                if (s.late > 0) HeroStat(icon: Iconsax.timer_1, text: '${s.late} ${tr('late')}'),
                if (s.currency != null) HeroStat(icon: Iconsax.wallet_money, text: '${fmtMoneyCompact(s.openValue, s.currency)} ${tr('open value')}'),
              ]),
            ),
            const SizedBox(height: 14),
            KpiGrid(children: [
              KpiTile(label: tr('Awaiting approval'), value: s.byStage['APPROVAL'], icon: Iconsax.judge, color: Accents.blue, onTap: () => openQueue('APPROVAL')),
              KpiTile(label: tr('To source and order'), value: s.byStage['SOURCING'], icon: Iconsax.shopping_cart, color: Accents.violet, onTap: () => openQueue('SOURCING')),
              KpiTile(label: tr('Awaiting delivery'), value: s.byStage['DELIVERY'], icon: Iconsax.truck_fast, color: Accents.amber, onTap: () => openQueue('DELIVERY')),
              KpiTile(label: tr('To hand over'), value: s.byStage['HANDOVER'], icon: Iconsax.box_tick, color: Accents.green, onTap: () => openQueue('HANDOVER')),
              KpiTile(label: tr('Late'), value: s.late, icon: Iconsax.danger, color: Accents.red, highlight: s.late > 0, onTap: () => openQueue('late')),
              KpiTile(label: tr('Not assigned'), value: s.unassigned, icon: Iconsax.user_remove, color: Accents.slate, onTap: () => openQueue('unassigned')),
              if (orders != null) KpiTile(label: tr('Orders awaiting goods'), value: orders.length, icon: Iconsax.receipt_item, color: Accents.teal),
              if (approvals != null) KpiTile(label: tr('Waiting for my approval'), value: approvals, icon: Iconsax.task_square, color: Accents.blue),
            ]),
            SectionHeader(tr('Needs attention'), count: lateRows.length, action: lateRows.length > 5 ? tr('See all') : null, onAction: () => openQueue('late')),
            if (lateRows.isEmpty)
              SectionCard(child: Text(tr('Nothing is late. Every open request is on time.'))).animateIn(i++)
            else
              for (final r in lateRows.take(5))
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: PurchaseRequestCard(row: r, onChanged: () async => ref.invalidate(procurementQueueProvider)).animateIn(i++),
                ),
            if (s.byDepartment.isNotEmpty) ...[
              SectionHeader(tr('Open requests by department')),
              SectionCard(
                child: Column(children: [
                  for (final (dept, count) in s.byDepartment.take(8))
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 5),
                      child: Row(children: [
                        SizedBox(width: 130, child: Text(dept, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13))),
                        Expanded(
                          child: ClipRRect(
                            borderRadius: BorderRadius.circular(6),
                            child: LinearProgressIndicator(value: count / maxDept, minHeight: 9, color: Accents.violet, backgroundColor: Accents.violet.withValues(alpha: .1)),
                          ),
                        ),
                        SizedBox(width: 34, child: Text('$count', textAlign: TextAlign.end, style: const TextStyle(fontWeight: FontWeight.w800))),
                      ]),
                    ),
                ]),
              ).animateIn(i++),
            ],
            // With the Receive tab there is no room for Issues in the bar: open it from here.
            if (session.goodsReceiving) ...[
              const SizedBox(height: 12),
              TileCard(
                icon: Iconsax.message_question,
                iconColor: Accents.blue,
                title: tr('Issues'),
                subtitle: tr('Report a problem or follow your issues'),
                onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const IssuesTab())),
              ).animateIn(i++),
            ],
            const SizedBox(height: 8),
            Text('${s.done} ${tr('requests finished so far')}', style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant, fontSize: 12)),
          ]);
        },
      ),
    );
  }
}
