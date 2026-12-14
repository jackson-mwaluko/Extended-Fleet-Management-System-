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

/// What a trip is expected to cost (and, for Operations, earn and make),
/// worked out before it leaves from the route plan, the tonnes loaded and the
/// fuel planned, plus whether Finance has released the driver's mileage.
/// The `budget` of GET /fleet/trips/:id/plan; a driver's has no revenue or profit.
final tripBudgetProvider = FutureProvider.autoDispose.family<Json?, String>((ref, tripId) async {
  final data = asJson(await ref.read(apiProvider).get('/fleet/trips/$tripId/plan', cache: false));
  return data.obj('budget');
});

/// The mileage line: null when the trip has no outbound mileage to wait for.
(String, bool)? mileageState(Json? budget, Tr tr) {
  final m = budget?.obj('mileage');
  if (m == null || !m.flag('needed')) return null;
  final amount = 'TZS ${fmtNum(m.number('amount'), decimals: 0)}';
  return m.flag('released') ? ('${tr('Mileage released')} · $amount', true) : ('${tr('Mileage waiting for Finance')} · $amount', false);
}

class TripBudgetCard extends ConsumerWidget {
  const TripBudgetCard({super.key, required this.budget});
  final Json budget;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final cur = budget.str('currency') ?? 'TZS';
    String money(num? v) => v == null ? tr('Not known') : '$cur ${fmtNum(v, decimals: 0)}';
    final hasRevenue = budget.containsKey('revenue');
    final profit = budget.number('profit');
    final mileage = mileageState(budget, tr);
    final tonnes = budget.number('loadedTonnes');
    final charges = budget.list('charges');
    return SectionCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          const Icon(Iconsax.calculator, color: Accents.teal),
          const SizedBox(width: 10),
          Expanded(child: Text(tr('Expected budget'), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15))),
          if (tonnes != null) Tag('${fmtNum(tonnes, decimals: 1)} t', color: Accents.blue),
        ]),
        const SizedBox(height: 4),
        Text(tr('From the route plan, the tonnes loaded and the fuel planned. Extra or emergency spending goes for approval.'),
            style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
        const SizedBox(height: 12),
        if (hasRevenue)
          Row(children: [
            Expanded(child: _Figure(label: tr('Revenue'), value: money(budget.number('revenue')), color: Accents.blue)),
            const SizedBox(width: 8),
            Expanded(child: _Figure(label: tr('Cost'), value: money(budget.number('totalCost')), color: Accents.amber)),
            const SizedBox(width: 8),
            Expanded(child: _Figure(label: tr('Profit'), value: money(profit), color: profit != null && profit < 0 ? Accents.red : Accents.green)),
          ])
        else
          _Figure(label: tr('Expected cost'), value: money(budget.number('totalCost')), color: Accents.amber),
        const SizedBox(height: 10),
        Wrap(spacing: 6, runSpacing: 6, children: [
          if (budget.number('fuelLitres') != null) Tag('${tr('Fuel')} ${fmtNum(budget.number('fuelLitres'), decimals: 0)} L', color: Accents.teal, icon: Iconsax.gas_station),
          if (mileage != null) Tag(mileage.$1, color: mileage.$2 ? Accents.green : Accents.amber, icon: Iconsax.wallet_money),
          if (hasRevenue && budget.number('marginPct') != null) Tag('${fmtNum(budget.number('marginPct'))}% ${tr('margin')}', color: Accents.violet),
        ]),
        if (charges.isNotEmpty) ...[
          const SizedBox(height: 12),
          Text(tr('Planned on the road'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13)),
          const SizedBox(height: 4),
          for (final c in charges.take(8))
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 3),
              child: Row(children: [
                Expanded(child: Text([c.str('label'), c.str('location')].whereType<String>().join(' · '), style: const TextStyle(fontSize: 13), overflow: TextOverflow.ellipsis)),
                Text('${c.str('currency') ?? cur} ${fmtNum(c.number('amount'), decimals: 0)}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
              ]),
            ),
          if (charges.length > 8) Text('+${charges.length - 8} ${tr('more')}', style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
        ],
      ]),
    );
  }
}

class _Figure extends StatelessWidget {
  const _Figure({required this.label, required this.value, required this.color});
  final String label;
  final String value;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(color: color.withValues(alpha: 0.09), borderRadius: BorderRadius.circular(12)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: Theme.of(context).colorScheme.onSurfaceVariant)),
          const SizedBox(height: 2),
          FittedBox(fit: BoxFit.scaleDown, alignment: Alignment.centerLeft, child: Text(value, style: TextStyle(fontWeight: FontWeight.w900, fontSize: 15, color: color))),
        ]),
      );
}

/// The budget of one trip, loaded on its own (driver home). Shows nothing until loaded or on error.
class TripBudgetLoader extends ConsumerWidget {
  const TripBudgetLoader({super.key, required this.tripId});
  final String tripId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final budget = ref.watch(tripBudgetProvider(tripId)).value;
    if (budget == null || budget.number('totalCost') == null) return const SizedBox.shrink();
    return Padding(padding: const EdgeInsets.only(top: 12), child: TripBudgetCard(budget: budget));
  }
}
