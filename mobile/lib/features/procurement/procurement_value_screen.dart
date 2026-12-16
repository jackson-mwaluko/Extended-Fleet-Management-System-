import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import 'procurement_data.dart';
import 'procurement_screens.dart';

/// The dashboard shortcut and the ICT figure from the current queue.
class ProcurementValueCard extends ConsumerWidget {
  const ProcurementValueCard({super.key, required this.rows});
  final List<Json> rows;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final ictRows = rows.where((row) => purchaseInValueSummary(row) && purchaseCategory(row).key == 'ICT').toList();
    return SectionCard(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
      child: Column(children: [
        _ValueLink(
          title: tr('Total procurement value'),
          totals: procurementValueTotals(rows),
          icon: Iconsax.wallet_money,
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ProcurementValueScreen())),
        ),
        if (ictRows.isNotEmpty) ...[
          const Divider(height: 1),
          _ValueLink(
            title: tr(purchaseCategory(ictRows.first).label),
            totals: procurementValueTotals(ictRows),
            icon: Iconsax.monitor,
            onTap: () => _openCategory(context, purchaseCategory(ictRows.first)),
          ),
        ],
      ]),
    );
  }
}

void _openCategory(BuildContext context, PurchaseCategory category) {
  Navigator.of(context).push(MaterialPageRoute(
    builder: (_) => PurchaseQueueScreen(initialFilter: 'all', category: category, valueSummary: true),
  ));
}

class ProcurementValueScreen extends ConsumerWidget {
  const ProcurementValueScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Procurement value by category'))),
      body: AsyncBody<List<Json>>(
        value: ref.watch(procurementQueueProvider),
        onRefresh: () async { await ref.refresh(procurementQueueProvider.future); },
        builder: (queue) {
          final grouped = <String, List<Json>>{};
          for (final row in queue.where(purchaseInValueSummary)) {
            grouped.putIfAbsent(purchaseCategory(row).key, () => []).add(row);
          }
          final categories = grouped.values.toList()
            ..sort((a, b) => tr(purchaseCategory(a.first).label).compareTo(tr(purchaseCategory(b.first).label)));
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
            SectionCard(
              title: tr('Total procurement value'),
              icon: Iconsax.wallet_money,
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                _ValueAmounts(totals: procurementValueTotals(queue)),
                const SizedBox(height: 8),
                Text(tr('Open and finished requests in the procurement queue.'), style: Theme.of(context).textTheme.bodySmall),
              ]),
            ),
            SectionHeader(tr('Item categories'), count: categories.length),
            if (categories.isEmpty) EmptyView(title: tr('No requests here'), icon: Iconsax.box),
            for (final rows in categories)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: SectionCard(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
                  child: _ValueLink(
                    title: tr(purchaseCategory(rows.first).label),
                    totals: procurementValueTotals(rows),
                    icon: Iconsax.box,
                    onTap: () => _openCategory(context, purchaseCategory(rows.first)),
                  ),
                ),
              ),
          ]);
        },
      ),
    );
  }
}

class _ValueLink extends StatelessWidget {
  const _ValueLink({required this.title, required this.totals, required this.icon, required this.onTap});
  final String title;
  final ProcurementValueTotals totals;
  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return InkWell(
      borderRadius: BorderRadius.circular(16),
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 2),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Container(
            width: 36,
            height: 36,
            decoration: BoxDecoration(color: Accents.teal.withValues(alpha: .14), borderRadius: BorderRadius.circular(11)),
            child: Icon(icon, size: 19, color: Accents.teal),
          ),
          const SizedBox(width: 10),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title, style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800)),
            const SizedBox(height: 5),
            _ValueAmounts(totals: totals),
          ])),
          const SizedBox(width: 8),
          Icon(Iconsax.arrow_right_3, size: 16, color: theme.colorScheme.onSurfaceVariant),
        ]),
      ),
    );
  }
}

class _ValueAmounts extends ConsumerWidget {
  const _ValueAmounts({required this.totals});
  final ProcurementValueTotals totals;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final theme = Theme.of(context);
    final style = theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant);
    String formatAmounts(Map<String, num> amounts) => amounts.isEmpty
        ? '—'
        : amounts.entries.map((e) => fmtMoneyCents(e.value, e.key)).join('  ·  ');
    Widget amountLine(String label, Map<String, num> amounts) => Text.rich(TextSpan(children: [
      TextSpan(text: '$label: '),
      TextSpan(text: formatAmounts(amounts), style: TextStyle(color: theme.colorScheme.onSurface, fontWeight: FontWeight.w800)),
    ]), style: style);

    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text('${fmtNum(totals.requestCount, decimals: 0)} ${tr('requests')}', style: style),
      const SizedBox(height: 4),
      amountLine(tr('Estimated request value'), totals.estimated),
      amountLine(tr('Purchase order value'), totals.ordered),
    ]);
  }
}
