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
import '../treasury/treasury_screen.dart';
import '../finance/finance_home.dart';
import '../finance/invoices_screen.dart';
import '../finance/finance_reports_screen.dart';
import '../finance/finance_reports_data.dart';
import '../ops/trips_screens.dart';
import 'leadership_data.dart';
import '../common/currency_setting.dart';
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
    final display = DashboardCurrency.watch(ref);
    final session = ref.watch(sessionProvider);
    void open(Widget screen) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
    void trends() => open(const CfoTrendsTab());
    final truckProfitability = canSeeProfitability(session) ? () => open(const FinanceReportsScreen(initialTab: FinanceReportTab.trucks)) : null;
    VoidCallback? trips(TripFilter filter) => session.can('fleet.trip.view') ? () => open(TripsTab(initialFilter: filter)) : null;
    num? revenue(Json? row) => display.amount(row?.number('revenue'), revenueCurrency);
    num? cost(Json? row, [String field = 'cost']) => display.amount(row?.number(field), costCurrency);
    var i = 0;

    return AuroraListView(children: [
      GreetingHero(
        page: tr('Finance'),
        scrollActions: true,
        actions: [
          CurrencyHeroAction(shown: display.code(costCurrency)),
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
      const SizedBox(height: 12),
      const TreasuryCard(hideWhenEmpty: true),
      if (finance == null) ...[
        const SizedBox(height: 16),
        AlertStrip(tone: AlertTone.warning, icon: Iconsax.lock, message: tr('Finance figures are restricted for your account.')),
      ] else ...[
        // Approvals and open documents first: they are what needs doing today.
        const FinanceAttention(),
        SectionHeader(tr('Month to date')),
        KpiGrid(children: [
          _DeltaTile(label: tr('Revenue'), value: revenue(mtd), before: revenue(prev), icon: Iconsax.money_recive, color: Accents.green, currency: display.code(revenueCurrency), onTap: trends),
          _DeltaTile(label: tr('Operating cost'), value: cost(mtd), before: cost(prev), icon: Iconsax.money_send, color: Accents.amber, invert: true, currency: display.code(costCurrency), onTap: trends),
          _DeltaTile(label: tr('Operating result'), value: cost(mtd, 'result'), before: cost(prev, 'result'), icon: profit ? Iconsax.trend_up : Iconsax.trend_down, color: profit ? Accents.green : Accents.red, currency: display.code(costCurrency), onTap: trends),
          KpiTile(
            label: tr('Margin'),
            value: mtd?.number('marginPercent'),
            decimals: 1,
            suffix: '%',
            icon: Iconsax.percentage_circle,
            color: Accents.violet,
            onTap: trends,
            caption: ytd?.number('marginPercent') == null ? null : '${tr('YTD')} ${fmtNum(ytd!.number('marginPercent'))}%',
          ),
        ]),
        if (finance.list('trend').isNotEmpty) ...[
          // Trends (6 to 24 months) opens from here; the header keeps room for Profitability & statements.
          SectionHeader(tr('Revenue vs operating cost'), action: tr('Trends'), onAction: trends),
          SectionCard(child: RevenueCostChart(rows: finance.list('trend'), display: display, revenueCurrency: revenueCurrency, costCurrency: costCurrency)).animateIn(i++),
        ],
        if ((mtd?.list('breakdown') ?? const []).isNotEmpty) ...[
          SectionHeader(tr('Where the money goes')),
          CostBreakdown(lines: mtd!.list('breakdown'), display: display, currency: costCurrency).animateIn(i++),
        ],
        SectionHeader(tr('Year to date & unit economics')),
        KpiGrid(children: [
          KpiTile(label: tr('YTD revenue'), value: revenue(ytd), compact: true, prefix: '${display.code(revenueCurrency)} ', icon: Iconsax.chart_2, color: Accents.blue, onTap: trends),
          KpiTile(label: tr('YTD result'), value: cost(ytd, 'result'), compact: true, prefix: '${display.code(costCurrency)} ', icon: Iconsax.graph, color: ytd?.str('resultType') == 'LOSS' ? Accents.red : Accents.green, onTap: trends),
          KpiTile(label: tr('Revenue / truck'), value: revenue(perTruck), compact: true, prefix: '${display.code(revenueCurrency)} ', icon: Iconsax.truck, color: Accents.teal, onTap: truckProfitability),
          KpiTile(label: tr('Cost / truck'), value: cost(perTruck), compact: true, prefix: '${display.code(costCurrency)} ', icon: Iconsax.truck, color: Accents.amber, onTap: truckProfitability),
        ]),
      ],
      if (fleet != null) ...[
        SectionHeader(tr('Fleet & trips')),
        KpiGrid(children: [
          KpiTile(label: tr('Active trips'), value: fleet.number('activeTrips'), icon: Iconsax.routing, color: Accents.blue, onTap: trips(TripFilter.active)),
          KpiTile(label: tr('Utilisation'), value: fleet.number('utilisationPercent'), suffix: '%', icon: Iconsax.activity, color: Accents.teal),
          KpiTile(label: tr('Delayed trips'), value: fleet.number('delayedTrips'), icon: Iconsax.timer_1, color: Accents.red, onTap: trips(TripFilter.delayed)),
          KpiTile(label: tr('At border'), value: fleet.number('atBorder'), icon: Iconsax.flag, color: Accents.amber, onTap: trips(TripFilter.border)),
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
              subtitle: '${tr('Revenue')} ${fmtMoneyCompact(revenue(row), display.code(revenueCurrency))} · ${tr('Cost')} ${fmtMoneyCompact(cost(row), display.code(costCurrency))}',
              trailing: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.end, children: [
                Text(fmtMoneyCompact(cost(row, 'result'), display.code(costCurrency)),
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
  const _DeltaTile({required this.label, required this.value, required this.before, required this.icon, required this.color, required this.onTap, this.invert = false, this.currency = 'TZS'});
  final String currency;
  final String label;
  final num? value;
  final num? before;
  final IconData icon;
  final Color color;
  final VoidCallback onTap;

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
      onTap: onTap,
      caption: d == null ? null : '${d >= 0 ? '▲' : '▼'} ${d.abs()}% vs last month',
      captionColor: good == null ? null : (good ? Accents.green : Accents.red),
    );
  }
}

String _monthLabel(Json row) => row.str('label') ?? row.str('month') ?? '';

class _MonthLabels {
  _MonthLabels(BuildContext context, List<Json> rows)
      : labels = rows.map(_monthLabel).toList(),
        style = DefaultTextStyle.of(context).style.copyWith(fontSize: 11) {
    final painter = TextPainter(
      textDirection: Directionality.of(context),
      textScaler: MediaQuery.textScalerOf(context),
      maxLines: 1,
    );
    for (final label in labels) {
      painter.text = TextSpan(text: label, style: style);
      painter.layout();
      widest = math.max(widest, painter.width);
      tallest = math.max(tallest, painter.height);
    }
    painter.dispose();
  }

  final List<String> labels;
  final TextStyle style;
  var widest = 0.0;
  var tallest = 0.0;

  // Leave room for the end labels to move inwards at the edges of the plot.
  double get minPlotWidth => (labels.length * (widest * 1.5 + 8)).ceilToDouble();

  AxisTitles get axisTitles {
    if (labels.isEmpty) return const AxisTitles();
    return AxisTitles(sideTitles: SideTitles(
      showTitles: true,
      interval: 1,
      reservedSize: tallest + 8,
      getTitlesWidget: (value, meta) {
        final index = value.toInt();
        if (index < 0 || index >= labels.length || meta.parentAxisSize <= 0) {
          return const SizedBox.shrink();
        }
        final step = math.max(1, (minPlotWidth / meta.parentAxisSize).ceil());
        if ((labels.length - 1 - index) % step != 0) return const SizedBox.shrink();

        return SideTitleWidget(
          meta: meta,
          space: 6,
          fitInside: SideTitleFitInsideData.fromTitleMeta(meta, distanceFromEdge: 0),
          child: ConstrainedBox(
            constraints: BoxConstraints(maxWidth: meta.parentAxisSize),
            child: Text(labels[index], style: style, maxLines: 1, overflow: TextOverflow.ellipsis),
          ),
        );
      },
    ));
  }
}

class _ScrollableMonths extends StatefulWidget {
  const _ScrollableMonths({required this.minWidth, required this.child});
  final double minWidth;
  final Widget child;

  @override
  State<_ScrollableMonths> createState() => _ScrollableMonthsState();
}

class _ScrollableMonthsState extends State<_ScrollableMonths> {
  final _controller = ScrollController(keepScrollOffset: false);

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => LayoutBuilder(builder: (context, constraints) {
    if (widget.minWidth <= constraints.maxWidth) return widget.child;

    return RawScrollbar(
      controller: _controller,
      thumbVisibility: true,
      thumbColor: Theme.of(context).colorScheme.onSurfaceVariant.withValues(alpha: .55),
      radius: const Radius.circular(4),
      thickness: 4,
      crossAxisMargin: 4,
      mainAxisMargin: 4,
      scrollbarOrientation: ScrollbarOrientation.bottom,
      child: SingleChildScrollView(
        controller: _controller,
        scrollDirection: Axis.horizontal,
        reverse: true,
        padding: const EdgeInsets.only(bottom: 20),
        child: SizedBox(width: widget.minWidth, child: widget.child),
      ),
    );
  });
}

/// Grouped revenue / cost bars, animated on load.
class RevenueCostChart extends ConsumerWidget {
  const RevenueCostChart({super.key, required this.rows, this.height = 220, this.display = const DashboardCurrency(null, {}), this.revenueCurrency = 'TZS', this.costCurrency = 'TZS', this.scrollMonths = false});
  final List<Json> rows;
  final double height;
  final DashboardCurrency display;
  final String revenueCurrency;
  final String costCurrency;
  final bool scrollMonths;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    double amount(Json row, bool revenue) => display.amount(row.number(revenue ? 'revenue' : 'cost'), revenue ? row.str('revenueCurrency') ?? revenueCurrency : costCurrency)?.toDouble() ?? 0;
    final maxY = rows.fold<double>(1, (m, r) => math.max(m, math.max(amount(r, true), amount(r, false))));
    const yAxisWidth = 44.0;
    final months = _MonthLabels(context, rows);
    final chart = SizedBox(
        height: height,
        child: LayoutBuilder(
          builder: (context, constraints) {
            final monthWidth = math.max(0.0, constraints.maxWidth - yAxisWidth) / math.max(1, rows.length);
            final barWidth = math.min(rows.length > 8 ? 6.0 : 12.0, monthWidth * .3);
            final barGap = math.min(4.0, monthWidth * .2);
            return BarChart(
              BarChartData(
                maxY: maxY * 1.15,
                alignment: BarChartAlignment.spaceAround,
                gridData: FlGridData(drawVerticalLine: false, horizontalInterval: maxY / 4, getDrawingHorizontalLine: (_) => FlLine(color: scheme.outlineVariant.withValues(alpha: .4), strokeWidth: 1)),
                borderData: FlBorderData(show: false),
                titlesData: FlTitlesData(
                  topTitles: const AxisTitles(),
                  rightTitles: const AxisTitles(),
                  leftTitles: AxisTitles(
                    sideTitles: SideTitles(showTitles: true, reservedSize: yAxisWidth, interval: maxY / 4, getTitlesWidget: (v, _) => Text(fmtCompact(v), style: TextStyle(fontSize: 10, color: scheme.onSurfaceVariant))),
                  ),
                  bottomTitles: months.axisTitles,
                ),
                barTouchData: BarTouchData(
                  touchTooltipData: BarTouchTooltipData(
                    fitInsideHorizontally: true,
                    getTooltipColor: (_) => scheme.inverseSurface,
                    getTooltipItem: (group, _, rod, rodIndex) {
                      final row = rows[group.x];
                      final revenue = rodIndex == 0;
                      final currency = revenue ? row.str('revenueCurrency') ?? revenueCurrency : costCurrency;
                      return BarTooltipItem(
                        '${_monthLabel(row)}\n${tr(revenue ? 'Revenue' : 'Cost')}\n${fmtMoney(rod.toY, display.code(currency))}',
                        TextStyle(color: scheme.onInverseSurface, fontWeight: FontWeight.w700, fontSize: 12),
                      );
                    },
                  ),
                ),
                barGroups: [
                  for (var i = 0; i < rows.length; i++)
                    BarChartGroupData(x: i, barsSpace: barGap, barRods: [
                      BarChartRodData(toY: amount(rows[i], true), color: Accents.green, width: barWidth, borderRadius: BorderRadius.circular(4)),
                      BarChartRodData(toY: amount(rows[i], false), color: Accents.amber, width: barWidth, borderRadius: BorderRadius.circular(4)),
                    ]),
                ],
              ),
              duration: const Duration(milliseconds: 700),
              curve: Curves.easeOutCubic,
            );
          },
        ),
    );
    return Column(children: [
      Row(children: [
        _Legend(color: Accents.green, label: tr('Revenue')),
        const SizedBox(width: 14),
        _Legend(color: Accents.amber, label: tr('Cost')),
      ]),
      const SizedBox(height: 14),
      if (scrollMonths) _ScrollableMonths(minWidth: months.minPlotWidth + yAxisWidth, child: chart) else chart,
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
  const CostBreakdown({super.key, required this.lines, required this.display, required this.currency});
  final List<Json> lines;
  final DashboardCurrency display;
  final String currency;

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
                Text(fmtMoneyCompact(display.amount(lines[i].number('value'), currency), display.code(currency)), style: const TextStyle(fontWeight: FontWeight.w800)),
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
    final display = DashboardCurrency.watch(ref);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Trends'))),
      body: AsyncBody<Json>(
        value: ref.watch(cfoAnalyticsProvider(_months)),
        resource: cfoAnalyticsResource(_months),
        provider: cfoAnalyticsProvider(_months),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(cfoAnalyticsProvider(_months).future),
        builder: (data) {
          final revenueCurrency = data.str('revenueCurrency') ?? 'TZS';
          final costCurrency = data.str('currency') ?? 'TZS';
          final series = data.list('series');
          final costLines = data.list('costLines');
          final totals = {for (final l in costLines) l.str('key')!: series.fold<num>(0, (s, r) => s + (r.number(l.str('key')!) ?? 0))};
          final revenue = series.fold<num>(0, (s, r) => s + (display.amount(r.number('revenue'), r.str('revenueCurrency') ?? revenueCurrency) ?? 0));
          final cost = series.fold<num>(0, (s, r) => s + (display.amount(r.number('cost'), costCurrency) ?? 0));
          final sameCurrency = display.code(revenueCurrency) == display.code(costCurrency);
          final trips = series.fold<num>(0, (s, r) => s + (r.number('trips') ?? 0));
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
            FilterPills<int>(options: const [6, 12, 24], value: _months, label: (m) => '$m ${tr('months')}', onChanged: (m) => setState(() => _months = m)),
            const SizedBox(height: 14),
            KpiGrid(children: [
              KpiTile(label: tr('Revenue'), value: revenue, compact: true, prefix: '${display.code(revenueCurrency)} ', icon: Iconsax.money_recive, color: Accents.green),
              KpiTile(label: tr('Operating cost'), value: cost, compact: true, prefix: '${display.code(costCurrency)} ', icon: Iconsax.money_send, color: Accents.amber),
              KpiTile(label: tr('Operating result'), value: sameCurrency ? revenue - cost : null, compact: true, prefix: '${display.code(costCurrency)} ', icon: Iconsax.graph, color: revenue >= cost ? Accents.green : Accents.red),
              KpiTile(label: tr('Trips'), value: trips, icon: Iconsax.routing, color: Accents.blue),
            ]),
            if (series.isNotEmpty) ...[
              SectionHeader(tr('Revenue vs operating cost')),
              SectionCard(child: RevenueCostChart(key: ValueKey(_months), rows: series, display: display, revenueCurrency: revenueCurrency, costCurrency: costCurrency, scrollMonths: true)).animateIn(i++),
              SectionHeader(tr('Margin trend')),
              SectionCard(child: _MarginLine(key: ValueKey(_months), series: series)).animateIn(i++),
            ],
            if (costLines.isNotEmpty) ...[
              SectionHeader(tr('Cost lines')),
              CostBreakdown(display: display, currency: costCurrency, lines: [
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
                    subtitle: '${tr('Revenue')} ${fmtMoneyCompact(display.amount(c.number('revenue'), revenueCurrency), display.code(revenueCurrency))}',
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
  const _MarginLine({super.key, required this.series});
  final List<Json> series;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final spots = [for (var i = 0; i < series.length; i++) FlSpot(i.toDouble(), (series[i].number('marginPercent') ?? 0).toDouble())];
    final months = _MonthLabels(context, series);
    const yAxisWidth = 36.0;
    final chart = SizedBox(
      height: 180,
      child: LineChart(
        LineChartData(
          gridData: FlGridData(drawVerticalLine: false, getDrawingHorizontalLine: (_) => FlLine(color: scheme.outlineVariant.withValues(alpha: .4), strokeWidth: 1)),
          borderData: FlBorderData(show: false),
          titlesData: FlTitlesData(
            topTitles: const AxisTitles(),
            rightTitles: const AxisTitles(),
            leftTitles: AxisTitles(sideTitles: SideTitles(showTitles: true, reservedSize: yAxisWidth, getTitlesWidget: (v, _) => Text('${v.round()}%', style: const TextStyle(fontSize: 10)))),
            bottomTitles: months.axisTitles,
          ),
          lineTouchData: LineTouchData(touchTooltipData: LineTouchTooltipData(
            fitInsideHorizontally: true,
            getTooltipColor: (_) => scheme.inverseSurface,
            getTooltipItems: (spots) => [
              for (final spot in spots)
                LineTooltipItem('${_monthLabel(series[spot.spotIndex])}\n${fmtNum(spot.y)}%', TextStyle(color: scheme.onInverseSurface, fontSize: 12)),
            ],
          )),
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
    return _ScrollableMonths(minWidth: months.minPlotWidth + yAxisWidth, child: chart);
  }
}
