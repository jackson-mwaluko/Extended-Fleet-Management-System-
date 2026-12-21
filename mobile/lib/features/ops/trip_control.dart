import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';

/// What a trip still owes (GET /fleet/trips/:id/control): fuel source, driver
/// mileage, expenses, rate, weights, proof of delivery, invoice, closure.
final tripControlProvider = FutureProvider.autoDispose.family<Json, String>(
  (ref, id) async => asJson(await ref.watch(apiProvider).get('/fleet/trips/$id/control', cache: false)),
);

const _health = {
  'HEALTHY': ('Healthy', Accents.green),
  'ATTENTION_REQUIRED': ('Attention required', Accents.blue),
  'AT_RISK': ('At risk', Accents.amber),
  'CRITICAL': ('Critical', Accents.red),
};
const _severity = {'CRITICAL': Accents.red, 'HIGH': Accents.amber, 'MEDIUM': Accents.blue, 'LOW': Accents.slate, 'INFO': Accents.slate};
const _department = {'FLEET': 'Operations', 'FUEL': 'Fuel', 'TREASURY': 'Treasury', 'FINANCE': 'Finance', 'COMMERCIAL': 'Commercial'};
const _rank = {'CRITICAL': 0, 'HIGH': 1, 'MEDIUM': 2, 'LOW': 3, 'INFO': 4};

/// "AWAITING_PAYMENT" → "Awaiting payment".
String controlWords(String? s) {
  if (s == null || s.isEmpty) return '—';
  final t = s.replaceAll('_', ' ').toLowerCase();
  return t[0].toUpperCase() + t.substring(1);
}

/// The Trip control card on the trip screen. Hidden until it loads, and on error.
class TripControlCard extends ConsumerWidget {
  const TripControlCard({super.key, required this.tripId});
  final String tripId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final data = ref.watch(tripControlProvider(tripId)).value;
    if (data == null) return const SizedBox.shrink();
    final summary = data.obj('summary') ?? const {};
    final reqs = data.list('requirements');
    final open = reqs.where((r) => r['open'] == true).toList()
      ..sort((a, b) => (_rank[a['severity']] ?? 9).compareTo(_rank[b['severity']] ?? 9));
    final (healthLabel, healthColor) = _health[summary.str('health')] ?? _health['HEALTHY']!;
    final readiness = (summary.number('readinessPct') ?? 0).toDouble();
    final critical = (summary.number('criticalCount') ?? 0).toInt();
    final scheme = Theme.of(context).colorScheme;
    final blocking = open.where((r) => r['blocks'] != null).toList();
    final gate = blocking.isEmpty ? null : blocking.first['blocks'];

    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: scheme.surface,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: healthColor.withValues(alpha: 0.35)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(Icons.verified_user_outlined, color: healthColor),
          const SizedBox(width: 8),
          Expanded(child: Text(tr('Trip control'), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16))),
          Tag(tr(healthLabel), color: healthColor),
        ]),
        const SizedBox(height: 6),
        Text(
          open.isEmpty
              ? tr('Nothing outstanding on this trip')
              : '${open.length} ${tr('open items')}${critical > 0 ? ' · $critical ${tr('critical')}' : ''}',
          style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 13),
        ),
        const SizedBox(height: 8),
        Row(children: [
          Expanded(
            child: ClipRRect(
              borderRadius: BorderRadius.circular(4),
              child: LinearProgressIndicator(value: readiness / 100, minHeight: 6, color: healthColor, backgroundColor: healthColor.withValues(alpha: 0.15)),
            ),
          ),
          const SizedBox(width: 8),
          Text('${fmtNum(readiness, decimals: 0)}%', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12)),
        ]),
        const SizedBox(height: 10),
        Wrap(spacing: 6, runSpacing: 6, children: [
          for (final (label, key) in const [('Fuel', 'fuel'), ('Expenses', 'expense'), ('Billing', 'billing'), ('Financial', 'financial')])
            Tag('${tr(label)}: ${tr(controlWords(summary.str(key)))}', color: Accents.slate),
        ]),
        if (blocking.isNotEmpty) ...[
          const SizedBox(height: 10),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(color: Accents.red.withValues(alpha: 0.08), borderRadius: BorderRadius.circular(12), border: Border.all(color: Accents.red.withValues(alpha: 0.35))),
            child: Text(
              '${tr(gate == 'FINANCIAL_CLOSE' ? 'Finance cannot close this trip yet' : 'The truck cannot leave yet')}: '
              '${blocking.map((b) => tr(b.str('label') ?? '')).join(', ')}. ${tr('Fix them, or ask a manager to approve an exception.')}',
              style: TextStyle(color: Accents.red, fontWeight: FontWeight.w700, fontSize: 13),
            ),
          ),
        ],
        for (final r in open) ...[
          const SizedBox(height: 10),
          _Item(item: r, tripId: tripId),
        ],
      ]),
    );
  }
}

/// Who approves a rate typed on a trip (as the server: Finance Manager, GCFO, Super Admin).
const rateApproverRoles = {'SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO'};

/// The in-app action of a requirement, or null: (label, endpoint, done message).
(String, String, String)? controlAction(Json item, String tripId, String role) => switch (item.obj('action')?.str('kind')) {
      'planFromRoute' => ('Fill from the route', '/fleet/trips/$tripId/plan-from-route', 'Expenses planned from the route'),
      'approveTripRate' when rateApproverRoles.contains(role) => ('Approve the trip rate', '/fleet/trips/$tripId/rate/approve', 'Trip rate approved'),
      _ => null,
    };

class _Item extends ConsumerStatefulWidget {
  const _Item({required this.item, required this.tripId});
  final Json item;
  final String tripId;

  @override
  ConsumerState<_Item> createState() => _ItemState();
}

class _ItemState extends ConsumerState<_Item> {
  bool _busy = false;

  Future<void> _run(String endpoint, String done) async {
    final tr = ref.read(trProvider);
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).post(endpoint, const <String, dynamic>{});
      if (mounted) showMessage(context, tr(done));
      ref.invalidate(tripControlProvider(widget.tripId));
      ref.invalidate(tripProfitProvider(widget.tripId));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final item = widget.item;
    final tr = ref.watch(trProvider);
    final action = controlAction(item, widget.tripId, ref.watch(sessionProvider).role);
    final color = _severity[item.str('severity')] ?? Accents.slate;
    final amount = item.number('amount');
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.05),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: color.withValues(alpha: 0.3)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Container(width: 8, height: 8, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
          const SizedBox(width: 8),
          Expanded(child: Text(tr(item.str('label') ?? ''), style: const TextStyle(fontWeight: FontWeight.w800))),
          if (amount != null && amount > 0)
            Text('${item.str('currency') ?? ''} ${fmtNum(amount, decimals: 0)}'.trim(), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12)),
        ]),
        const SizedBox(height: 4),
        Wrap(spacing: 6, runSpacing: 4, children: [
          Tag(tr(controlWords(item.str('status'))), color: color),
          Tag(tr(_department[item.str('department')] ?? controlWords(item.str('department'))), color: Accents.slate),
          if (item['blocks'] != null) Tag(tr(item['blocks'] == 'FINANCIAL_CLOSE' ? 'Blocks financial close' : 'Blocks departure'), color: Accents.red),
        ]),
        if (item.str('detail') != null) ...[
          const SizedBox(height: 4),
          Text(item.str('detail')!, style: const TextStyle(fontSize: 13)),
        ],
        if (item.obj('exception') != null) ...[
          const SizedBox(height: 4),
          Text(
            item.obj('exception')!.str('status') == 'APPROVED'
                ? '${tr('Allowed by exception')}: ${item.obj('exception')!.str('correctiveAction') ?? ''}'
                : tr('Exception requested — waiting for approval'),
            style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: item.obj('exception')!.str('status') == 'APPROVED' ? Accents.green : Accents.amber),
          ),
        ],
        if (action != null) ...[
          const SizedBox(height: 8),
          Align(
            alignment: Alignment.centerRight,
            child: FilledButton.tonal(
              onPressed: _busy ? null : () => _run(action.$2, action.$3),
              child: _busy ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : Text(tr(action.$1)),
            ),
          ),
        ],
      ]),
    );
  }
}

/* ── Trip profit (GET /fleet/trips/:id/profit), not shown to drivers ─────── */

final tripProfitProvider = FutureProvider.autoDispose.family<Json, String>(
  (ref, id) async => asJson(await ref.watch(apiProvider).get('/fleet/trips/$id/profit', cache: false)),
);

const _revenueSource = {
  'INVOICE': 'invoiced',
  'RATE': 'from the rate, not invoiced yet',
  'BILLING': 'billed',
  'ACTUAL': 'recorded at offload',
  'EXPECTED': 'expected',
  'NONE': 'no rate',
};

/// Revenue, costs and profit as Finance computes them, against the plan frozen at departure.
class TripProfitCard extends ConsumerWidget {
  const TripProfitCard({super.key, required this.tripId});
  final String tripId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    if (ref.watch(sessionProvider).role == 'DRIVER') return const SizedBox.shrink();
    final p = ref.watch(tripProfitProvider(tripId)).value;
    if (p == null) return const SizedBox.shrink();
    final scheme = Theme.of(context).colorScheme;
    final ccy = p.str('currency') ?? '';
    final profit = p.number('contribution');
    final tone = profit == null ? scheme.onSurfaceVariant : (profit < 0 ? Accents.red : Accents.green);
    final provisional = p['provisional'] == true;
    final reasons = [for (final e in (p['provisionalReasons'] as List?) ?? const []) e.toString()];
    final baseline = p.obj('baseline');
    final vs = p.obj('vsBaseline');
    String money(num? v) => v == null ? '—' : '$ccy ${fmtNum(v, decimals: 0)}'.trim();
    String? diff(num? v) => v == null || v == 0 ? null : '${v > 0 ? '+' : '−'}${fmtNum(v.abs(), decimals: 0)} ${tr('vs plan')}';
    Widget figure(String label, num? value, {Color? color, String? foot}) => Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(tr(label), style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: scheme.onSurfaceVariant)),
            Text(money(value), style: TextStyle(fontWeight: FontWeight.w900, color: color)),
            if (foot != null) Text(foot, style: TextStyle(fontSize: 11, color: scheme.onSurfaceVariant)),
          ]),
        );
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: scheme.surface, borderRadius: BorderRadius.circular(18), border: Border.all(color: scheme.outlineVariant)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(Icons.trending_up_rounded, color: scheme.primary),
          const SizedBox(width: 8),
          Expanded(child: Text(tr('Trip profit'), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16))),
          Tag(tr(provisional ? 'Provisional' : 'Final'), color: provisional ? Accents.amber : Accents.green),
        ]),
        const SizedBox(height: 2),
        Text('${tr('Revenue')} ${tr(_revenueSource[p.str('revenueSource')] ?? 'estimated')}', style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
        const SizedBox(height: 10),
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          figure('Revenue', p.number('revenue'), foot: diff(vs?.number('revenue'))),
          figure('Costs', p.number('totalCost'), foot: diff(vs?.number('totalCost'))),
          figure('Profit', profit, color: tone, foot: [
            if (p.number('marginPct') != null) '${fmtNum(p.number('marginPct'), decimals: 1)}% ${tr('margin')}',
            if (diff(vs?.number('contribution')) != null) diff(vs?.number('contribution')),
          ].join(' · ')),
        ]),
        if ((p.number('pendingAmount') ?? 0) > 0) ...[
          const SizedBox(height: 6),
          Text('${money(p.number('pendingAmount'))} ${tr('still waiting for approval')}', style: TextStyle(fontSize: 12, color: Accents.amber, fontWeight: FontWeight.w700)),
        ],
        const SizedBox(height: 6),
        Text(
          baseline == null
              ? tr('The plan is frozen as the baseline when the truck leaves.')
              : '${tr('Plan when the truck left')}: ${tr('profit')} ${money(baseline.number('contribution'))}',
          style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
        ),
        if (provisional && reasons.isNotEmpty) ...[
          const SizedBox(height: 4),
          Text(reasons.map((r) => tr(r)).join(' · '), style: TextStyle(fontSize: 12, color: Accents.amber)),
        ],
      ]),
    );
  }
}

/// Swahili for the card.
const tripControlSw = <String, String>{
  'Fill from the route': 'Jaza kutoka kwenye njia',
  'Approve the trip rate': 'Idhinisha bei ya safari',
  'Expenses planned from the route': 'Gharama zimepangwa kutoka kwenye njia',
  'Trip rate approved': 'Bei ya safari imeidhinishwa',
  'Trip profit': 'Faida ya safari',
  'vs plan': 'dhidi ya mpango',
  'still waiting for approval': 'bado zinasubiri idhini',
  'The plan is frozen as the baseline when the truck leaves.': 'Mpango unahifadhiwa kama msingi lori linapoondoka.',
  'Plan when the truck left': 'Mpango lori lilipoondoka',
  'profit': 'faida',
  'invoiced': 'imetolewa ankara',
  'from the rate, not invoiced yet': 'kutoka kwenye bei, bado haijatolewa ankara',
  'billed': 'imetozwa',
  'recorded at offload': 'imerekodiwa wakati wa kushusha',
  'no rate': 'hakuna bei',
  'estimated': 'makadirio',
  'The trip is not delivered yet': 'Safari bado haijafikishwa',
  'No revenue: the trip has no rate': 'Hakuna mapato: safari haina bei',
  'Revenue is estimated: the trip is not invoiced yet': 'Mapato ni makadirio: safari bado haijatolewa ankara',
  'Finance has not closed the trip': 'Fedha bado haijafunga safari',
  'Trip Control Centre': 'Kituo cha Udhibiti wa Safari',
  'Critical trips': 'Safari hatari',
  'Overdue items': 'Mambo yaliyochelewa',
  'Escalated': 'Yamepandishwa',
  'Cannot depart': 'Haiwezi kuondoka',
  'Making a loss': 'Inapata hasara',
  'Delivered, not invoiced': 'Imefikishwa, haijatolewa ankara',
  'Owed on open trips': 'Deni kwenye safari zilizo wazi',
  'Losses': 'Hasara',
  'Exceptions waiting for a decision': 'Misamaha inayosubiri uamuzi',
  'Department queues': 'Foleni za idara',
  'No open trip control items': 'Hakuna mambo ya udhibiti wa safari yanayosubiri',
  'overdue': 'yamechelewa',
  'escalated': 'yamepandishwa',
  'oldest': 'la zamani zaidi',
  'No trip is making a loss': 'Hakuna safari inayopata hasara',
  'No trip is held at departure': 'Hakuna safari iliyozuiwa kuondoka',
  'Escalated to management': 'Limepandishwa kwa uongozi',
  'Escalated to the manager': 'Limepandishwa kwa meneja',
  'Trips making a loss': 'Safari zinazopata hasara',
  'Trip control': 'Udhibiti wa safari',
  'Nothing outstanding on this trip': 'Hakuna kinachosubiri kwenye safari hii',
  'open items': 'mambo yanayosubiri',
  'critical': 'hatari',
  'Healthy': 'Salama',
  'Attention required': 'Inahitaji uangalizi',
  'At risk': 'Iko hatarini',
  'Critical': 'Hatari',
  'Expenses': 'Matumizi',
  'Billing': 'Ankara',
  'Financial': 'Fedha',
  'Operations': 'Uendeshaji',
  'Treasury': 'Hazina',
  'Commercial': 'Biashara',
  'The truck cannot leave yet': 'Lori haliwezi kuondoka bado',
  'Finance cannot close this trip yet': 'Fedha hawawezi kufunga safari hii bado',
  'Fix them, or ask a manager to approve an exception.': 'Yarekebishe, au mwombe meneja aidhinishe ruhusa maalum.',
  'Blocks departure': 'Inazuia kuondoka',
  'Blocks financial close': 'Inazuia kufunga kifedha',
  'Allowed by exception': 'Imeruhusiwa kwa ruhusa maalum',
  'Exception requested — waiting for approval': 'Ruhusa maalum imeombwa — inasubiri idhini',
};
