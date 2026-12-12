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
import 'fuel_boards.dart';
import 'fuel_data.dart';
import 'fuel_loss.dart';
import 'fuel_routes.dart';
import 'fuel_stations.dart';

String _l(num? v) => v == null ? '—' : '${fmtNum(v, decimals: 0)} L';
void _push(BuildContext context, Widget screen) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));

/// Same colours as the web dashboard's route donut.
const routeColours = [Color(0xFF4F46E5), Color(0xFF3B82F6), Color(0xFF06B6D4), Color(0xFF22C55E), Color(0xFFF59E0B), Color(0xFF94A3B8)];

/// "↑ +6.2% vs last month", or null with nothing to compare.
String? changeText(Tr tr, double? pct) => pct == null ? null : '${pct >= 0 ? '↑ +' : '↓ '}${pct.toStringAsFixed(1)}% ${tr('vs last month')}';

/// Green when the change is good: more fuel moved is good, more cost or more requests is not.
Color changeColor(double? pct, {bool goodWhenUp = true}) => pct == null || pct == 0 ? Accents.slate : (pct > 0) == goodWhenUp ? Accents.green : Accents.red;

/* ── Home ────────────────────────────────────────────────────────────────── */

/// Fuel Manager / Officer home, the phone's version of the web Fuel dashboard:
/// fuel this month in the spotlight, cost, trucks fuelled and open requests
/// against the same days of last month, what needs attention, the daily
/// trend, fuel by route, the latest requests and the fuel pages as quick actions.
class FuelHomeTab extends ConsumerWidget {
  const FuelHomeTab({super.key, this.standalone = false});

  /// Opened from another screen (with a back button) rather than as a tab.
  final bool standalone;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final s = ref.watch(sessionProvider);
    final overview = ref.watch(fuelOverviewProvider).value;
    final currency = ref.watch(fuelCurrencyProvider);
    final body = AsyncBody<Json>(
      immersive: true,
      value: ref.watch(fuelDashboardProvider((30, currency))),
      resource: fuelDashboardResource(30, currency),
      provider: fuelDashboardProvider((30, currency)),
      onRefresh: () async {
        ref.invalidate(fuelDashboardProvider);
        ref.invalidate(fuelOverviewProvider);
      },
      builder: (d) {
        final ccy = d.str('currency') ?? 'TZS';
        final month = d.obj('month') ?? const {};
        final before = d.obj('previous') ?? const {};
        final trucks = d.obj('trucks') ?? const {};
        final req = d.obj('requests') ?? const {};
        final fuelChange = pctChange(month.number('litres'), before.number('litres'));
        final costChange = pctChange(month.number('cost'), before.number('cost'));
        final reqChange = pctChange(req.number('raised'), req.number('raisedBefore'));
        final unconverted = (month.obj('unconverted') ?? const {}).entries.toList();
        var i = 0;
        return AuroraListView(children: [
          GreetingHero(
            page: tr('Fuel'),
            actions: [
              if (standalone) HeroAction(icon: Iconsax.arrow_left, tooltip: tr('Back'), onPressed: () => Navigator.of(context).maybePop()),
              HeroAction(icon: Iconsax.dollar_circle, tooltip: '${tr('Currency')}: $ccy', onPressed: () => pickFuelCurrency(context, ref, shown: ccy)),
              const AlertsBell(onHero: true),
            ],
            kicker: tr('Total fuel (this month)'),
            stat: month.number('litres') ?? 0,
            statLabel: '${tr('litres')} · ${fmtNum(month.number('fills'), decimals: 0)} ${tr('fills')}',
            bottom: Wrap(spacing: 8, runSpacing: 8, children: [
              HeroStat(icon: fuelChange == null || fuelChange >= 0 ? Iconsax.arrow_up_3 : Iconsax.arrow_down, text: changeText(tr, fuelChange) ?? tr('no figure for last month yet')),
              HeroStat(icon: Iconsax.money_4, text: fmtMoneyCents(month.number('cost'), ccy)),
            ]),
          ),
          const SizedBox(height: 14),
          KpiGrid(children: [
            KpiTile(
              key: const Key('kpi-cost'),
              label: tr('Fuel cost (this month)'),
              value: month.number('cost'),
              prefix: '$ccy ',
              compact: true,
              icon: Iconsax.money_4,
              color: Accents.blue,
              caption: changeText(tr, costChange) ?? tr('no figure for last month yet'),
              captionColor: changeColor(costChange, goodWhenUp: false),
            ),
            KpiTile(
              key: const Key('kpi-trucks'),
              label: tr('Trucks fuelled'),
              value: trucks.number('fuelled'),
              icon: Iconsax.truck_fast,
              color: Accents.green,
              caption: '${tr('of')} ${fmtNum(trucks.number('active'), decimals: 0)} ${tr('active trucks')} · ${fmtNum(trucks.number('pct'), decimals: 0)}%',
            ),
            KpiTile(
              key: const Key('kpi-requests'),
              label: tr('Open requests'),
              value: req.number('open'),
              icon: Iconsax.message_question,
              color: Accents.red,
              caption: changeText(tr, reqChange) ?? '${fmtNum(req.number('requested'), decimals: 0)} ${tr('to approve')}',
              captionColor: changeColor(reqChange, goodWhenUp: false),
            ),
            KpiTile(
              key: const Key('kpi-prep'),
              label: tr('To prepare'),
              value: overview?.obj('prep')?.number('toPrepare') ?? 0,
              icon: Iconsax.box_tick,
              color: Accents.violet,
              caption: '${_l(overview?.obj('prep')?.number('litresToIssue'))} ${tr('to issue')}',
              highlight: (overview?.obj('prep')?.number('toPrepare') ?? 0) > 0,
              onTap: () => _push(context, const FuelPrepScreen()),
            ),
          ]).animateIn(i++),
          if (unconverted.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 10),
              child: AlertStrip(tone: AlertTone.warning, message: '${tr('Not included in the cost (no exchange rate)')}: ${unconverted.map((e) => fmtMoneyCompact(e.value as num?, e.key)).join(' · ')}'),
            ),
          ..._attention(context, tr, s, overview).map((w) => w.animateIn(i++)),
          SectionHeader(tr('Fuel consumption trend')),
          const _TrendCard().animateIn(i++),
          SectionHeader(tr('Fuel by route')),
          SectionCard(child: RouteDonut(slices: d.list('byRoute'), total: month.number('litres'))).animateIn(i++),
          SectionHeader(tr('Recent fuel requests'), count: d.list('recent').length),
          SectionCard(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
            child: d.list('recent').isEmpty
                ? Padding(padding: const EdgeInsets.symmetric(vertical: 12), child: Text(tr('No fuel requests yet.')))
                : Column(children: [
                    for (final (n, r) in d.list('recent').indexed) ...[
                      if (n > 0) Divider(height: 1, color: Theme.of(context).colorScheme.outlineVariant.withValues(alpha: .5)),
                      RecentRequestRow(r),
                    ],
                  ]),
          ).animateIn(i++),
          SectionHeader(tr('Quick actions')),
          QuickActions(actions: [
            (Iconsax.box_tick, Accents.blue, 'Fuel prep', const FuelPrepScreen() as Widget),
            (Iconsax.danger, Accents.red, 'Loaded, no fuel', const LoadedNoFuelScreen()),
            (Iconsax.routing, Accents.teal, 'On route', const OnRouteScreen()),
            (Iconsax.shop, Accents.violet, 'Stations', const StationsScreen()),
            (Iconsax.routing_2, const Color(0xFF06B6D4), 'Route fuel', const RoutePlansScreen()),
            if (s.fuelLoss) (Iconsax.warning_2, Accents.amber, 'Loss & recovery', const LossCasesScreen()),
          ]).animateIn(i++),
        ]);
      },
    );
    return Scaffold(body: body);
  }

  /// What needs someone now, from the overview figures; each opens its board.
  List<Widget> _attention(BuildContext context, Tr tr, Session s, Json? o) {
    if (o == null) return const [];
    final nf = o.obj('loadedNoFuel') ?? const {};
    final loss = o.obj('loss') ?? const {};
    final items = <(AlertTone, String, Widget?)>[
      if ((nf.number('noFuel') ?? 0) > 0)
        ((nf.number('red') ?? 0) > 0 ? AlertTone.error : AlertTone.warning, '${fmtNum(nf.number('noFuel'), decimals: 0)} ${tr('loaded with no fuel')} · ${fmtNum(nf.number('red'), decimals: 0)} ${tr('red')}', const LoadedNoFuelScreen()),
      if ((nf.number('stale') ?? 0) > 0) (AlertTone.warning, '${fmtNum(nf.number('stale'), decimals: 0)} ${tr('trucks with no fuel update')}', const LoadedNoFuelScreen(stale: true)),
      if (s.fuelLoss && (loss.number('openCount') ?? 0) > 0) (AlertTone.warning, '${fmtNum(loss.number('openCount'), decimals: 0)} ${tr('open fuel loss cases')} · ${_l(loss.number('openLitres'))}', const LossCasesScreen()),
      if (s.fuelLoss && (loss.number('readyForHrCount') ?? 0) > 0) (AlertTone.info, '${fmtNum(loss.number('readyForHrCount'), decimals: 0)} ${tr('loss cases ready for HR')}', const LossCasesScreen(initial: 'READY_FOR_HR')),
      for (final a in o.list('creditAlerts'))
        (a.str('creditAlert') == 'OVER' ? AlertTone.error : AlertTone.warning, '${a.str('name')}: ${fmtNum(a.number('creditUsedPct'), decimals: 0)}% ${tr('of credit used')} · ${fmtMoney(a.number('creditAvailable'), a.str('currency'))} ${tr('left')}', const StationsScreen()),
      for (final dp in o.list('lowDepots')) (AlertTone.warning, '${dp.str('name')}: ${_l(dp.number('balanceL'))} / ${_l(dp.number('capacityL'))}', null),
    ];
    if (items.isEmpty) return const [];
    return [
      SectionHeader(tr('Needs attention'), count: items.length),
      for (final (tone, message, screen) in items)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: screen == null
              ? AlertStrip(tone: tone, message: message)
              : InkWell(borderRadius: BorderRadius.circular(16), onTap: () => _push(context, screen), child: AlertStrip(tone: tone, message: message, action: const Icon(Iconsax.arrow_right_3, size: 16))),
        ),
    ];
  }
}

/* ── Trend ───────────────────────────────────────────────────────────────── */

/// Daily litres over the last 7, 30 or 90 days; only this card reloads when
/// the period changes.
class _TrendCard extends ConsumerStatefulWidget {
  const _TrendCard();

  @override
  ConsumerState<_TrendCard> createState() => _TrendCardState();
}

class _TrendCardState extends ConsumerState<_TrendCard> {
  int _days = 30;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(fuelDashboardProvider((_days, ref.watch(fuelCurrencyProvider))));
    final points = value.value?.obj('trend')?.list('points') ?? const <Json>[];
    return SectionCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        ChoicePills<int>(
          options: const [7, 30, 90],
          value: _days,
          label: (d) => tr('Last {n} days').replaceAll('{n}', '$d'),
          onChanged: (d) => setState(() => _days = d),
        ),
        const SizedBox(height: 12),
        if (value.isLoading && value.value == null)
          const SizedBox(height: 190, child: Center(child: CircularProgressIndicator(strokeWidth: 2)))
        else if (value.hasError && value.value == null)
          SizedBox(height: 60, child: Center(child: Text(tr('Could not load the trend.'))))
        else
          FuelTrendChart(points: points),
      ]),
    );
  }
}

class FuelTrendChart extends StatelessWidget {
  const FuelTrendChart({super.key, required this.points});
  final List<Json> points;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final colour = scheme.primary;
    final spots = [for (var i = 0; i < points.length; i++) FlSpot(i.toDouble(), (points[i].number('litres') ?? 0).toDouble())];
    final step = points.length <= 7 ? 1 : (points.length / 4).ceil();
    String label(int i) {
      final day = DateTime.tryParse(points[i].str('date') ?? '');
      return day == null ? '' : '${day.day}/${day.month}';
    }

    return Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
      if (points.isNotEmpty)
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
          decoration: BoxDecoration(color: colour, borderRadius: BorderRadius.circular(999)),
          child: Text(_l(points.last.number('litres')), style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 12)),
        ),
      const SizedBox(height: 6),
      SizedBox(
        height: 190,
        child: LineChart(
          LineChartData(
            minY: 0,
            gridData: FlGridData(drawVerticalLine: false, getDrawingHorizontalLine: (_) => FlLine(color: scheme.outlineVariant.withValues(alpha: .4), strokeWidth: 1)),
            borderData: FlBorderData(show: false),
            titlesData: FlTitlesData(
              topTitles: const AxisTitles(),
              rightTitles: const AxisTitles(),
              leftTitles: AxisTitles(sideTitles: SideTitles(showTitles: true, reservedSize: 40, getTitlesWidget: (v, meta) => v == meta.max ? const SizedBox.shrink() : Text(fmtCompact(v), style: const TextStyle(fontSize: 10)))),
              bottomTitles: AxisTitles(
                sideTitles: SideTitles(
                  showTitles: true,
                  interval: step.toDouble(),
                  getTitlesWidget: (v, _) {
                    final idx = v.toInt();
                    if (idx < 0 || idx >= points.length || v != idx.toDouble()) return const SizedBox.shrink();
                    return Padding(padding: const EdgeInsets.only(top: 6), child: Text(label(idx), style: const TextStyle(fontSize: 10)));
                  },
                ),
              ),
            ),
            lineTouchData: LineTouchData(
              touchTooltipData: LineTouchTooltipData(
                getTooltipItems: (spots) => [for (final sp in spots) LineTooltipItem('${label(sp.x.toInt())}\n${_l(sp.y)}', const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 12))],
              ),
            ),
            lineBarsData: [
              LineChartBarData(
                spots: spots,
                isCurved: true,
                preventCurveOverShooting: true,
                color: colour,
                barWidth: 3,
                dotData: FlDotData(show: true, checkToShowDot: (spot, _) => spot.x == spots.length - 1),
                belowBarData: BarAreaData(
                  show: true,
                  gradient: LinearGradient(colors: [colour.withValues(alpha: .28), colour.withValues(alpha: 0)], begin: Alignment.topCenter, end: Alignment.bottomCenter),
                ),
              ),
            ],
          ),
          duration: const Duration(milliseconds: 600),
        ),
      ),
    ]);
  }
}

/* ── Fuel by route ───────────────────────────────────────────────────────── */

class RouteDonut extends ConsumerWidget {
  const RouteDonut({super.key, required this.slices, required this.total});
  final List<Json> slices;
  final num? total;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final filled = slices.where((x) => (x.number('litres') ?? 0) > 0).toList();
    return Row(children: [
      SizedBox(
        width: 132,
        height: 132,
        child: Stack(alignment: Alignment.center, children: [
          PieChart(PieChartData(
            centerSpaceRadius: 42,
            sectionsSpace: filled.length > 1 ? 2 : 0,
            startDegreeOffset: -90,
            sections: filled.isEmpty
                ? [PieChartSectionData(value: 1, color: scheme.outlineVariant.withValues(alpha: .4), radius: 20, showTitle: false)]
                : [for (final (n, x) in filled.indexed) PieChartSectionData(value: (x.number('litres') ?? 0).toDouble(), color: routeColours[n % routeColours.length], radius: 20, showTitle: false)],
          )),
          Column(mainAxisSize: MainAxisSize.min, children: [
            FittedBox(child: Text(_l(total), style: headingStyle(14, color: scheme.onSurface))),
            Text(tr('Total'), style: TextStyle(fontSize: 11, color: scheme.onSurfaceVariant)),
          ]),
        ]),
      ),
      const SizedBox(width: 16),
      Expanded(
        child: filled.isEmpty
            ? Text(tr('No fuel issued yet this month.'), style: TextStyle(color: scheme.onSurfaceVariant))
            : Column(children: [
                for (final (n, x) in filled.indexed)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(children: [
                      Container(width: 10, height: 10, decoration: BoxDecoration(color: routeColours[n % routeColours.length], shape: BoxShape.circle)),
                      const SizedBox(width: 8),
                      Expanded(child: Text(_routeName(tr, x), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 13))),
                      Text('${(x.number('pct') ?? 0).round()}%', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13)),
                    ]),
                  ),
              ]),
      ),
    ]);
  }

  static String _routeName(Tr tr, Json x) => switch (x.str('key')) {
        'other' => tr('Other routes'),
        'none' => tr('No route recorded'),
        _ => x.str('name') ?? tr('Route'),
      };
}

/* ── Recent requests and quick actions ──────────────────────────────────── */

class RecentRequestRow extends ConsumerWidget {
  const RecentRequestRow(this.r, {super.key});
  final Json r;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final status = r.str('status');
    final created = DateTime.tryParse(r.str('createdAt') ?? '')?.toLocal();
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: Row(children: [
        if (r.str('truck') != null) PlateChip(r.str('truck')!) else const SizedBox(width: 52, child: Icon(Iconsax.truck)),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(r.str('driver') ?? tr('No driver'), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800)),
            const SizedBox(height: 2),
            Text(
              [r.str('route'), r.str('trip'), if (created != null) fmtDateTime(created, lang: tr.lang)].whereType<String>().join(' · '),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
            ),
          ]),
        ),
        const SizedBox(width: 8),
        Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Text(_l(r.number('litres')), style: const TextStyle(fontWeight: FontWeight.w900)),
          const SizedBox(height: 4),
          Tag(tr(requestStatusLabel[status] ?? status ?? '—'), color: r['isEmergency'] == true ? Accents.red : requestStatusColor(status)),
        ]),
      ]),
    );
  }
}

/// The fuel pages as a grid of square buttons (icon over label).
class QuickActions extends ConsumerWidget {
  const QuickActions({super.key, required this.actions});
  final List<(IconData, Color, String, Widget)> actions;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return GridView.count(
      crossAxisCount: 3,
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      padding: EdgeInsets.zero,
      mainAxisSpacing: 10,
      crossAxisSpacing: 10,
      childAspectRatio: .95,
      children: [
        for (final (icon, color, label, screen) in actions)
          Semantics(
            button: true,
            label: tr(label),
            excludeSemantics: true,
            child: Pressable(
              onTap: () => _push(context, screen),
              child: Container(
                decoration: cardDecoration(context),
                padding: const EdgeInsets.all(10),
                child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                  Container(
                    width: 46,
                    height: 46,
                    decoration: BoxDecoration(color: color.withValues(alpha: .12), borderRadius: BorderRadius.circular(14)),
                    child: Icon(icon, color: color, size: 24),
                  ),
                  const SizedBox(height: 8),
                  Text(tr(label), textAlign: TextAlign.center, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5, height: 1.2)),
                ]),
              ),
            ),
          ),
      ],
    );
  }
}

/// Currency for the Fuel figures, like the Currency box on the web Fuel
/// Dashboard: the company's reporting currency, or TZS / USD at Finance's rates.
Future<void> pickFuelCurrency(BuildContext context, WidgetRef ref, {required String shown}) async {
  final tr = ref.read(trProvider);
  final current = ref.read(fuelCurrencyProvider);
  final picked = await showActionSheet<String>(
    context,
    title: tr('Show fuel money in'),
    builder: (ctx) => Column(mainAxisSize: MainAxisSize.min, children: [
      for (final (value, label) in [('', tr('Company currency')), ('TZS', 'TZS'), ('USD', 'USD')])
        ListTile(
          title: Text(label),
          trailing: (current ?? '') == value ? const Icon(Iconsax.tick_circle) : null,
          onTap: () => Navigator.of(ctx).pop(value),
        ),
      const SizedBox(height: 4),
      Text(tr('Converted at Finance\'s rate on each fill\'s date.'), style: TextStyle(fontSize: 12, color: Theme.of(ctx).colorScheme.onSurfaceVariant)),
    ]),
  );
  if (picked == null) return;
  ref.read(fuelCurrencyProvider.notifier).set(picked.isEmpty ? null : picked);
}
