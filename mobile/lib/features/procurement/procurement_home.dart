import 'dart:math' as math;

import 'package:fl_chart/fl_chart.dart';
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
import '../ops/approvals_tab.dart';
import '../ops/ops_data.dart';
import 'procurement_data.dart';
import 'procurement_screens.dart';
import 'procurement_value_screen.dart';
import 'purchasing_registers.dart';
import 'receiving_screens.dart';

const _requestStages = [
  ('APPROVAL', 'Awaiting approval', Accents.blue),
  ('SOURCING', 'To source and order', Accents.violet),
  ('DELIVERY', 'Awaiting delivery', Accents.amber),
  ('HANDOVER', 'To hand over', Accents.green),
];

/// The procurement team's dashboard, drawn from the same requests as the queue.
class ProcurementHomeTab extends ConsumerWidget {
  const ProcurementHomeTab({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final orders = session.goodsReceiving ? ref.watch(openOrdersProvider).value : null;
    final approvals = session.role == 'PROCUREMENT_MANAGER' ? ref.watch(approvalsCountProvider) : null;
    final register = ref.watch(purchaseOrdersProvider).value;
    final supplierData = ref.watch(procurementSuppliersProvider).value;
    final suppliers = supplierData?.list('suppliers');
    final validDays = ref.watch(storesProcurementProvider).value?.obj('settings')?.number('lpoValidDays');

    void open(Widget screen) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
    void openQueue(String filter, {String? department}) =>
        open(PurchaseQueueScreen(initialFilter: filter, initialDepartment: department));

    return Scaffold(
      body: AsyncBody<List<Json>>(
        immersive: true,
        value: ref.watch(procurementQueueProvider),
        onRefresh: () async {
          ref.invalidate(openOrdersProvider);
          ref.invalidate(purchaseOrdersProvider);
          ref.invalidate(procurementSuppliersProvider);
          ref.invalidate(storesProcurementProvider);
          ref.invalidate(approvalsCountProvider);
          await ref.refresh(procurementQueueProvider.future);
        },
        builder: (rows) {
          final summary = procurementSummary(rows);
          final lateRows = rows.where((row) => purchaseOpen(row) && row.obj('tracker')?.flag('delayed') == true);
          return AuroraListView(children: [
            GreetingHero(
              page: tr('Procurement'),
              scrollActions: true,
              actions: [
                HeroAction(icon: Iconsax.box, tooltip: tr('Procurement queue'), onPressed: () => openQueue('open')),
                if (session.goodsReceiving)
                  HeroAction(icon: Iconsax.message_question, tooltip: tr('Issues'), onPressed: () => open(const IssuesTab())),
                const AlertsBell(onHero: true),
              ],
            ),
            SectionHeader(tr('Open requests by stage')),
            _RequestPipeline(summary: summary, onStage: openQueue),
            const SizedBox(height: 12),
            ProcurementValueCard(rows: rows),
            SectionHeader(tr('Purchasing')),
            SectionCard(
              padding: const EdgeInsets.fromLTRB(14, 4, 14, 4),
              child: Column(children: [
                _QueueLink(
                  label: tr('Purchase orders (PO)'),
                  subtitle: register == null ? null : '${register.where(purchaseOrderOpen).length} ${tr('open in recent orders')}',
                  count: register?.length,
                  icon: Iconsax.document,
                  color: Accents.blue,
                  onTap: () => open(const PurchaseOrdersScreen()),
                ),
                const Divider(height: 1),
                _QueueLink(
                  label: tr('Local purchase orders (LPO)'),
                  subtitle: validDays == null
                      ? tr('LPO documents for existing purchase orders')
                      : '${tr('Validity')}: ${validDays.toInt()} ${tr('days')}',
                  icon: Iconsax.document_download,
                  color: Accents.violet,
                  onTap: () => open(const PurchaseOrdersScreen(localDocuments: true)),
                ),
                const Divider(height: 1),
                _QueueLink(
                  label: tr('Suppliers'),
                  subtitle: suppliers == null ? null : '${suppliers.where((supplier) => supplier.str('status') == 'ACTIVE').length} ${tr('active suppliers')}',
                  count: suppliers?.length,
                  icon: Iconsax.shop,
                  color: Accents.teal,
                  onTap: () => open(const ProcurementSuppliersScreen()),
                ),
              ]),
            ),
            const SizedBox(height: 12),
            SectionCard(
              padding: const EdgeInsets.fromLTRB(14, 4, 14, 4),
              child: Column(children: [
                _QueueLink(label: tr('Late'), count: summary.late, icon: Iconsax.timer_1, color: Accents.red, onTap: () => openQueue('late')),
                const Divider(height: 1),
                _QueueLink(label: tr('Not assigned'), count: summary.unassigned, icon: Iconsax.user_remove, color: Accents.slate, onTap: () => openQueue('unassigned')),
                if (orders != null) ...[
                  const Divider(height: 1),
                  _QueueLink(label: tr('Orders awaiting goods'), count: orders.length, icon: Iconsax.box_tick, color: Accents.teal, onTap: () => open(const GoodsReceivingScreen())),
                ],
                if (approvals != null) ...[
                  const Divider(height: 1),
                  _QueueLink(label: tr('Waiting for my approval'), count: approvals, icon: Iconsax.task_square, color: Accents.blue, onTap: () => open(const ApprovalsTab())),
                ],
              ]),
            ),
            if (summary.byDepartment.isNotEmpty) ...[
              SectionHeader(tr('Open requests by department')),
              _DepartmentsChart(
                departments: summary.byDepartment,
                onDepartment: (department) => openQueue('open', department: department),
              ),
            ],
            SectionHeader(tr('Needs attention'), count: summary.late, action: summary.late > 5 ? tr('See all') : null, onAction: () => openQueue('late')),
            if (summary.late == 0)
              SectionCard(child: Text(tr('Nothing is late. Every open request is on time.')))
            else
              for (final row in lateRows.take(5))
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: PurchaseRequestCard(row: row, onChanged: () async => ref.invalidate(procurementQueueProvider)),
                ),
          ]);
        },
      ),
    );
  }
}

class _RequestPipeline extends ConsumerWidget {
  const _RequestPipeline({required this.summary, required this.onStage});
  final ProcurementSummary summary;
  final ValueChanged<String> onStage;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final populated = _requestStages.where((stage) => (summary.byStage[stage.$1] ?? 0) > 0).toList();
    return SectionCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        LayoutBuilder(builder: (context, constraints) {
          final diameter = math.min(124.0, constraints.maxWidth * .42);
          final hole = diameter * .34;
          final thickness = diameter / 2 - hole - 2;
          final ring = SizedBox.square(
            dimension: diameter,
            child: Stack(alignment: Alignment.center, children: [
              ExcludeSemantics(
                child: PieChart(PieChartData(
                  startDegreeOffset: -90,
                  centerSpaceRadius: hole,
                  sectionsSpace: populated.length > 1 ? 3 : 0,
                  pieTouchData: PieTouchData(touchCallback: (event, response) {
                    final index = response?.touchedSection?.touchedSectionIndex ?? -1;
                    if (event is FlTapUpEvent && index >= 0 && index < populated.length) onStage(populated[index].$1);
                  }),
                  sections: [
                    if (populated.isEmpty)
                      PieChartSectionData(value: 1, color: scheme.outlineVariant, radius: thickness, showTitle: false)
                    else
                      for (final (stage, _, color) in populated)
                        PieChartSectionData(value: summary.byStage[stage]!.toDouble(), color: color, radius: thickness, showTitle: false),
                  ],
                )),
              ),
              IgnorePointer(
                child: SizedBox(
                  width: hole * 2 - 8,
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    FittedBox(fit: BoxFit.scaleDown, child: Text(fmtNum(summary.open, decimals: 0), style: headingStyle(23, color: scheme.onSurface))),
                    Text(tr('Open'), maxLines: 1, overflow: TextOverflow.ellipsis, style: theme.textTheme.labelSmall?.copyWith(color: scheme.onSurfaceVariant)),
                  ]),
                ),
              ),
            ]),
          );
          final legend = Column(children: [
            for (final (stage, label, color) in _requestStages)
              InkWell(
                borderRadius: BorderRadius.circular(10),
                onTap: () => onStage(stage),
                child: Container(
                  constraints: const BoxConstraints(minHeight: 44),
                  padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
                  child: Row(children: [
                    Container(width: 8, height: 8, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
                    const SizedBox(width: 8),
                    Expanded(child: Text(tr(label), style: theme.textTheme.labelMedium)),
                    const SizedBox(width: 6),
                    Text(fmtNum(summary.byStage[stage], decimals: 0), style: theme.textTheme.labelLarge?.copyWith(fontWeight: FontWeight.w800)),
                    const SizedBox(width: 4),
                    Icon(Iconsax.arrow_right_3, size: 13, color: scheme.onSurfaceVariant),
                  ]),
                ),
              ),
          ]);
          if (constraints.maxWidth < 235 || MediaQuery.textScalerOf(context).scale(1) > 1.35) {
            return Column(children: [ring, const SizedBox(height: 8), legend]);
          }
          return Row(children: [ring, const SizedBox(width: 12), Expanded(child: legend)]);
        }),
        const SizedBox(height: 8),
        const Divider(height: 1),
        const SizedBox(height: 12),
        Wrap(
          spacing: 24,
          runSpacing: 12,
          children: [
            if (summary.currency != null)
              _PipelineTotal(label: tr('Estimated open value'), value: fmtMoneyCompact(summary.openValue, summary.currency)),
            _PipelineTotal(label: tr('Finished'), value: fmtNum(summary.done, decimals: 0)),
          ],
        ),
      ]),
    );
  }
}

class _PipelineTotal extends StatelessWidget {
  const _PipelineTotal({required this.label, required this.value});
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(label, style: theme.textTheme.labelSmall?.copyWith(color: theme.colorScheme.onSurfaceVariant)),
      const SizedBox(height: 3),
      Text(value, style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
    ]);
  }
}

class _QueueLink extends StatelessWidget {
  const _QueueLink({required this.label, this.subtitle, this.count, required this.icon, required this.color, required this.onTap});
  final String label;
  final String? subtitle;
  final int? count;
  final IconData icon;
  final Color color;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 2),
        child: Row(children: [
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(color: color.withValues(alpha: .13), borderRadius: BorderRadius.circular(10)),
            child: Icon(icon, size: 17, color: color),
          ),
          const SizedBox(width: 10),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(label, style: theme.textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w700)),
            if (subtitle != null)
              Text(subtitle!, style: theme.textTheme.labelSmall?.copyWith(color: scheme.onSurfaceVariant)),
          ])),
          if (count != null) ...[
            const SizedBox(width: 8),
            Text(fmtNum(count, decimals: 0), style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
          ],
          const SizedBox(width: 6),
          Icon(Iconsax.arrow_right_3, size: 15, color: scheme.onSurfaceVariant),
        ]),
      ),
    );
  }
}

class _DepartmentsChart extends StatelessWidget {
  const _DepartmentsChart({required this.departments, required this.onDepartment});
  final List<(String, int)> departments;
  final ValueChanged<String> onDepartment;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final barColor = scheme.brightness == Brightness.dark ? const Color(0xFFA78BFA) : Accents.violet;
    final maxCount = departments.first.$2;
    return SectionCard(
      padding: const EdgeInsets.fromLTRB(14, 4, 14, 4),
      child: Column(children: [
        for (final (department, count) in departments.take(8))
          InkWell(
            onTap: () => onDepartment(department),
            borderRadius: BorderRadius.circular(12),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 2),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Row(children: [
                  Expanded(child: Text(department, style: theme.textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w700))),
                  const SizedBox(width: 8),
                  Text(fmtNum(count, decimals: 0), style: theme.textTheme.labelLarge?.copyWith(fontWeight: FontWeight.w800)),
                  const SizedBox(width: 6),
                  Icon(Iconsax.arrow_right_3, size: 15, color: scheme.onSurfaceVariant),
                ]),
                const SizedBox(height: 7),
                ExcludeSemantics(
                  child: Container(
                    height: 9,
                    decoration: BoxDecoration(color: scheme.surfaceContainerHighest, borderRadius: BorderRadius.circular(8)),
                    child: FractionallySizedBox(
                      alignment: AlignmentDirectional.centerStart,
                      widthFactor: count / maxCount,
                      child: DecoratedBox(
                        decoration: BoxDecoration(color: barColor, borderRadius: BorderRadius.circular(8)),
                      ),
                    ),
                  ),
                ),
              ]),
            ),
          ),
      ]),
    );
  }
}
