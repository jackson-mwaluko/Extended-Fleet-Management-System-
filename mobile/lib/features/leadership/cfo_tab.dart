import 'dart:math' as math;

import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../finance/finance_home.dart';
import '../finance/invoices_screen.dart';
import '../finance/finance_reports_screen.dart';
import 'leadership_data.dart';
import '../common/sync_status.dart';
import '../fuel/fuel_boards.dart';

/// GCFO / Finance Manager home (GET /dashboard/cfo). Management figures in
/// TZS, month-to-date against last month.
class CfoTab extends ConsumerWidget {
  const CfoTab({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Scaffold(
      body: AsyncBody<Json>(
        immersive: true,
        value: ref.watch(cfoProvider),
        resource: cfoResource,
        provider: cfoProvider,
        onRefresh: () => ref.refresh(cfoProvider.future),
        builder: (data) => _CfoBody(data: data),
      ),
    );
  }
}

/// Percentage change, same formula as the web Delta component.
double? deltaPct(num? now, num? before) {
  if (now == null || before == null || before == 0) return null;
  return ((now - before) / before.abs() * 1000).round() / 10;
}

class _CfoBody extends ConsumerWidget {
  const _CfoBody({required this.data});
  final Json data;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final finance = data.obj('finance');
    final fleet = data.obj('fleet');
    final mtd = finance?.obj('mtd');
    final prev = finance?.obj('previous');
    final ytd = finance?.obj('ytd');
    final perTruck = finance?.obj('perTruck');
    final profit = mtd?.str('resultType') != 'LOSS';
    final revenueCurrency = data.str('revenueCurrency') ?? 'TZS';
    final costCurrency = data.str('currency') ?? 'TZS';
    var i = 0;

    return AuroraListView(children: [
      GreetingHero(
        page: tr('Finance'),
        actions: [
        const ReportsHeroAction(),
        const InvoicesHeroAction(),
        const JournalsHeroAction(),
        const FuelHeroAction(),
        const AlertsBell(onHero: true),
      ],
        bottom: Wrap(spacing: 8, runSpacing: 8, children: [
          if (data.obj('period')?.str('label') != null) HeroStat(icon: Iconsax.calendar_1, text: data.obj('period')!.str('label')!),
          if (data.obj('scope')?.str('label') != null) HeroStat(icon: Iconsax.building_4, text: data.obj('scope')!.str('label')!),
        ]),
      ),
      if (finance == null) ...[
        const SizedBox(height: 16),
        AlertStrip(tone: AlertTone.warning, icon: Iconsax.lock, message: tr('Finance figures are restricted for your account.')),
      ] else ...[
        // Approvals and open documents first: they are what needs doing today.
        const FinanceAttention(),
        SectionHeader(tr('Month to date')),
        KpiGrid(children: [
          _DeltaTile(label: tr('Revenue'), value: mtd?.number('revenue'), before: prev?.number('revenue'), icon: Iconsax.money_recive, color: Accents.green, currency: revenueCurrency),
          _DeltaTile(label: tr('Operating cost'), value: mtd?.number('cost'), before: prev?.number('cost'), icon: Iconsax.money_send, color: Accents.amber, invert: true, currency: costCurrency),
          _DeltaTile(label: tr('Operating result'), value: mtd?.number('result'), before: prev?.number('result'), icon: profit ? Iconsax.trend_up : Iconsax.trend_down, color: profit ? Accents.green : Accents.red, currency: costCurrency),
          KpiTile(
            label: tr('Margin'),
            value: mtd?.number('marginPercent'),
            decimals: 1,
            suffix: '%',
            icon: Iconsax.percentage_circle,
            color: Accents.violet,
            caption: ytd?.number('marginPercent') == null ? null : '${tr('YTD')} ${fmtNum(ytd!.number('marginPercent'))}%',
          ),
        ]),
        if (finance.list('trend').isNotEmpty) ...[
          // Trends (6 to 24 months) opens from here; the header keeps room for Profitability & statements.
          SectionHeader(tr('Revenue vs operating cost'), action: tr('Trends'), onAction: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const CfoTrendsTab()))),
          SectionCard(child: RevenueCostChart(rows: finance.list('trend'))).animateIn(i++),
        ],
        if ((mtd?.list('breakdown') ?? const []).isNotEmpty) ...[
          SectionHeader(tr('Where the money goes')),
          CostBreakdown(lines: mtd!.list('breakdown')).animateIn(i++),
        ],
        SectionHeader(tr('Year to date & unit economics')),
        KpiGrid(children: [
          KpiTile(label: tr('YTD revenue'), value: ytd?.number('revenue'), compact: true, prefix: '$revenueCurrency ', icon: Iconsax.chart_2, color: Accents.blue),
          KpiTile(label: tr('YTD result'), value: ytd?.number('result'), compact: true, prefix: '$costCurrency ', icon: Iconsax.graph, color: ytd?.str('resultType') == 'LOSS' ? Accents.red : Accents.green),
          KpiTile(label: tr('Revenue / truck'), value: perTruck?.number('revenue'), compact: true, prefix: '$revenueCurrency ', icon: Iconsax.truck, color: Accents.teal),
          KpiTile(label: tr('Cost / truck'), value: perTruck?.number('cost'), compact: true, prefix: '$costCurrency ', icon: Iconsax.truck, color: Accents.amber),
        ]),
      ],
      if (fleet != null) ...[
        SectionHeader(tr('Fleet & trips')),
        KpiGrid(children: [
          KpiTile(label: tr('Active trips'), value: fleet.number('activeTrips'), icon: Iconsax.routing, color: Accents.blue),
          KpiTile(label: tr('Utilisation'), value: fleet.number('utilisationPercent'), suffix: '%', icon: Iconsax.activity, color: Accents.teal),
          KpiTile(label: tr('Delayed trips'), value: fleet.number('delayedTrips'), icon: Iconsax.timer_1, color: Accents.red),
          KpiTile(label: tr('At border'), value: fleet.number('atBorder'), icon: Iconsax.flag, color: Accents.amber),
        ]),
      ],
      if (data.list('companies').isNotEmpty) ...[
        SectionHeader(tr('Company performance'), count: data.list('companies').length),
        for (final row in data.list('companies'))
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: TileCard(
              icon: Iconsax.building_4,
              iconColor: AppTheme.parseHex(row.obj('company')?.str('brandPrimary')),
              title: row.obj('company')?.str('shortName') ?? row.obj('company')?.str('name') ?? '',
              subtitle: '${tr('Revenue')} ${fmtMoneyCompact(row.number('revenue'))} · ${tr('Cost')} ${fmtMoneyCompact(row.number('cost'))}',
              trailing: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.end, children: [
                Text(fmtCompact(row.number('result')),
                    style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16, color: row.str('resultType') == 'LOSS' ? Accents.red : Accents.green)),
                Text('${fmtNum(row.number('marginPercent'))}%', style: const TextStyle(fontSize: 12)),
              ]),
            ).animateIn(i++),
          ),
      ],
      if (finance?.str('note') != null) ...[
        const SizedBox(height: 12),
        Text(finance!.str('note')!, style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
      ],
    ]);
  }
}

class _DeltaTile extends StatelessWidget {
  const _DeltaTile({required this.label, required this.value, required this.before, required this.icon, required this.color, this.invert = false, this.currency = 'TZS'});
  final String currency;
  final String label;
  final num? value;
  final num? before;
  final IconData icon;
  final Color color;

  /// For costs, going up is bad.
  final bool invert;

  @override
  Widget build(BuildContext context) {
    final d = deltaPct(value, before);
    final good = d == null ? null : (invert ? d <= 0 : d >= 0);
    return KpiTile(
      label: label,
      value: value,
      compact: true,
      prefix: '$currency ',
      icon: icon,
      color: color,
      caption: d == null ? null : '${d >= 0 ? '▲' : '▼'} ${d.abs()}% vs last month',
      captionColor: good == null ? null : (good ? Accents.green : Accents.red),
    );
  }
}

/// Grouped revenue / cost bars with a result line, animated on load.
class RevenueCostChart extends ConsumerWidget {
  const RevenueCostChart({super.key, required this.rows, this.height = 220});
  final List<Json> rows;
  final double height;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final maxY = rows.fold<double>(1, (m, r) => math.max(m, math.max(r.number('revenue') ?? 0, r.number('cost') ?? 0)));
    return Column(children: [
      Row(children: [
        _Legend(color: Accents.green, label: tr('Revenue')),
        const SizedBox(width: 14),
        _Legend(color: Accents.amber, label: tr('Cost')),
      ]),
      const SizedBox(height: 14),
      SizedBox(
        height: height,
        child: BarChart(
          BarChartData(
            maxY: maxY * 1.15,
            alignment: BarChartAlignment.spaceAround,
            gridData: FlGridData(drawVerticalLine: false, horizontalInterval: maxY / 4, getDrawingHorizontalLine: (_) => FlLine(color: scheme.outlineVariant.withValues(alpha: .4), strokeWidth: 1)),
            borderData: FlBorderData(show: false),
            titlesData: FlTitlesData(
              topTitles: const AxisTitles(),
              rightTitles: const AxisTitles(),
              leftTitles: AxisTitles(
                sideTitles: SideTitles(showTitles: true, reservedSize: 44, interval: maxY / 4, getTitlesWidget: (v, _) => Text(fmtCompact(v), style: TextStyle(fontSize: 10, color: scheme.onSurfaceVariant))),
              ),
              bottomTitles: AxisTitles(
                sideTitles: SideTitles(
                  showTitles: true,
                  getTitlesWidget: (v, _) {
                    final idx = v.toInt();
                    if (idx < 0 || idx >= rows.length) return const SizedBox.shrink();
                    return Padding(padding: const EdgeInsets.only(top: 6), child: Text(rows[idx].str('label') ?? rows[idx].str('month') ?? '', style: const TextStyle(fontSize: 11)));
                  },
                ),
              ),
            ),
            barTouchData: BarTouchData(
              touchTooltipData: BarTouchTooltipData(
                getTooltipColor: (_) => scheme.inverseSurface,
                getTooltipItem: (group, _, rod, rodIndex) => BarTooltipItem(
                  '${rodIndex == 0 ? tr('Revenue') : tr('Cost')}\n${fmtMoney(rod.toY)}',
                  TextStyle(color: scheme.onInverseSurface, fontWeight: FontWeight.w700, fontSize: 12),
                ),
              ),
            ),
            barGroups: [
              for (var i = 0; i < rows.length; i++)
                BarChartGroupData(x: i, barsSpace: 4, barRods: [
                  BarChartRodData(toY: (rows[i].number('revenue') ?? 0).toDouble(), color: Accents.green, width: rows.length > 8 ? 6 : 12, borderRadius: BorderRadius.circular(4)),
                  BarChartRodData(toY: (rows[i].number('cost') ?? 0).toDouble(), color: Accents.amber, width: rows.length > 8 ? 6 : 12, borderRadius: BorderRadius.circular(4)),
                ]),
            ],
          ),
          duration: const Duration(milliseconds: 700),
          curve: Curves.easeOutCubic,
        ),
      ),
    ]);
  }
}

class _Legend extends StatelessWidget {
  const _Legend({required this.color, required this.label});
  final Color color;
  final String label;

  @override
  Widget build(BuildContext context) => Row(mainAxisSize: MainAxisSize.min, children: [
        Container(width: 10, height: 10, decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(3))),
        const SizedBox(width: 6),
        Text(label, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
      ]);
}

/// Cost lines as proportional bars, largest first.
class CostBreakdown extends ConsumerWidget {
  const CostBreakdown({super.key, required this.lines});
  final List<Json> lines;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final total = lines.fold<num>(0, (s, l) => s + (l.number('value') ?? 0));
    return SectionCard(
      child: Column(children: [
        for (var i = 0; i < lines.length; i++)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 7),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Row(children: [
                Container(width: 10, height: 10, decoration: BoxDecoration(color: Accents.all[i % Accents.all.length], shape: BoxShape.circle)),
                const SizedBox(width: 8),
                Expanded(child: Text(tr(lines[i].str('name') ?? ''), style: const TextStyle(fontWeight: FontWeight.w600))),
                Text(fmtMoneyCompact(lines[i].number('value')), style: const TextStyle(fontWeight: FontWeight.w800)),
                SizedBox(width: 48, child: Text(total == 0 ? '' : '${((lines[i].number('value') ?? 0) / total * 100).round()}%', textAlign: TextAlign.end, style: const TextStyle(fontSize: 12))),
              ]),
              const SizedBox(height: 6),
              ClipRRect(
                borderRadius: BorderRadius.circular(6),
                child: TweenAnimationBuilder<double>(
                  tween: Tween(begin: 0, end: total == 0 ? 0 : (lines[i].number('value') ?? 0) / total),
                  duration: Duration(milliseconds: 700 + i * 120),
                  curve: Curves.easeOutCubic,
                  builder: (_, v, _) => LinearProgressIndicator(value: v.toDouble(), minHeight: 8, color: Accents.all[i % Accents.all.length], backgroundColor: Accents.all[i % Accents.all.length].withValues(alpha: .1)),
                ),
              ),
            ]),
          ),
      ]),
    );
  }
}

/// Monthly analytics (GET /dashboard/cfo/analytics) with a 6/12/24 month toggle.
class CfoTrendsTab extends ConsumerStatefulWidget {
  const CfoTrendsTab({super.key});

  @override
  ConsumerState<CfoTrendsTab> createState() => _CfoTrendsTabState();
}

class _CfoTrendsTabState extends ConsumerState<CfoTrendsTab> {
  int _months = 12;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Trends'))),
      body: AsyncBody<Json>(
        value: ref.watch(cfoAnalyticsProvider(_months)),
        resource: cfoAnalyticsResource(_months),
        provider: cfoAnalyticsProvider(_months),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(cfoAnalyticsProvider(_months).future),
        builder: (data) {
          final series = data.list('series');
          final costLines = data.list('costLines');
          final totals = {for (final l in costLines) l.str('key')!: series.fold<num>(0, (s, r) => s + (r.number(l.str('key')!) ?? 0))};
          final revenue = series.fold<num>(0, (s, r) => s + (r.number('revenue') ?? 0));
          final cost = series.fold<num>(0, (s, r) => s + (r.number('cost') ?? 0));
          final trips = series.fold<num>(0, (s, r) => s + (r.number('trips') ?? 0));
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
            FilterPills<int>(options: const [6, 12, 24], value: _months, label: (m) => '$m ${tr('months')}', onChanged: (m) => setState(() => _months = m)),
            const SizedBox(height: 14),
            KpiGrid(children: [
              KpiTile(label: tr('Revenue'), value: revenue, compact: true, prefix: '${data.str('revenueCurrency') ?? 'TZS'} ', icon: Iconsax.money_recive, color: Accents.green),
              KpiTile(label: tr('Operating cost'), value: cost, compact: true, prefix: '${data.str('currency') ?? 'TZS'} ', icon: Iconsax.money_send, color: Accents.amber),
              KpiTile(label: tr('Operating result'), value: revenue - cost, compact: true, prefix: '${data.str('currency') ?? 'TZS'} ', icon: Iconsax.graph, color: revenue >= cost ? Accents.green : Accents.red),
              KpiTile(label: tr('Trips'), value: trips, icon: Iconsax.routing, color: Accents.blue),
            ]),
            if (series.isNotEmpty) ...[
              SectionHeader(tr('Revenue vs operating cost')),
              SectionCard(child: RevenueCostChart(rows: series)).animateIn(i++),
              SectionHeader(tr('Margin trend')),
              SectionCard(child: _MarginLine(series: series)).animateIn(i++),
            ],
            if (costLines.isNotEmpty) ...[
              SectionHeader(tr('Cost lines')),
              CostBreakdown(lines: [
                for (final l in costLines) {'name': l.str('name'), 'value': totals[l.str('key')] ?? 0},
              ]..sort((a, b) => (b['value'] as num).compareTo(a['value'] as num))).animateIn(i++),
            ],
            if (data.list('companies').length > 1) ...[
              SectionHeader(tr('Company performance')),
              for (final c in data.list('companies'))
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: TileCard(
                    icon: Iconsax.building_4,
                    iconColor: AppTheme.parseHex(c.str('brandPrimary')),
                    title: c.str('name') ?? '',
                    subtitle: '${tr('Revenue')} ${fmtMoneyCompact(c.number('revenue'))}',
                    trailing: Text('${fmtNum(c.number('marginPercent'))}%', style: TextStyle(fontWeight: FontWeight.w900, color: c.str('resultType') == 'LOSS' ? Accents.red : Accents.green)),
                  ).animateIn(i++),
                ),
            ],
            if (data.str('note') != null) Text(data.str('note')!, style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
          ]);
        },
      ),
    );
  }
}

class _MarginLine extends StatelessWidget {
  const _MarginLine({required this.series});
  final List<Json> series;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final spots = [for (var i = 0; i < series.length; i++) FlSpot(i.toDouble(), (series[i].number('marginPercent') ?? 0).toDouble())];
    return SizedBox(
      height: 180,
      child: LineChart(
        LineChartData(
          gridData: FlGridData(drawVerticalLine: false, getDrawingHorizontalLine: (_) => FlLine(color: scheme.outlineVariant.withValues(alpha: .4), strokeWidth: 1)),
          borderData: FlBorderData(show: false),
          titlesData: FlTitlesData(
            topTitles: const AxisTitles(),
            rightTitles: const AxisTitles(),
            leftTitles: AxisTitles(sideTitles: SideTitles(showTitles: true, reservedSize: 36, getTitlesWidget: (v, _) => Text('${v.round()}%', style: const TextStyle(fontSize: 10)))),
            bottomTitles: AxisTitles(
              sideTitles: SideTitles(
                showTitles: true,
                interval: series.length > 12 ? 3 : 1,
                getTitlesWidget: (v, _) {
                  final idx = v.toInt();
                  if (idx < 0 || idx >= series.length) return const SizedBox.shrink();
                  return Padding(padding: const EdgeInsets.only(top: 6), child: Text(series[idx].str('month') ?? '', style: const TextStyle(fontSize: 10)));
                },
              ),
            ),
          ),
          lineBarsData: [
            LineChartBarData(
              spots: spots,
              isCurved: true,
              preventCurveOverShooting: true,
              color: Accents.violet,
              barWidth: 3,
              dotData: const FlDotData(show: false),
              belowBarData: BarAreaData(
                show: true,
                gradient: LinearGradient(colors: [Accents.violet.withValues(alpha: .25), Accents.violet.withValues(alpha: 0)], begin: Alignment.topCenter, end: Alignment.bottomCenter),
              ),
            ),
          ],
        ),
        duration: const Duration(milliseconds: 700),
      ),
    );
  }
}
