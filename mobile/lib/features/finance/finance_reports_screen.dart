import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:printing/printing.dart';

import '../../core/display_currency.dart';
import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../leadership/cfo_tab.dart' show RevenueCostChart;
import 'finance_reports_data.dart';

/// Hero button that opens Profitability & statements, for those who may see them.
class ReportsHeroAction extends ConsumerWidget {
  const ReportsHeroAction({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (!canSeeFinanceReports(ref.watch(sessionProvider))) return const SizedBox.shrink();
    return HeroAction(
      key: const Key('reports-hero'),
      icon: Iconsax.chart_success,
      tooltip: ref.watch(trProvider)('Profitability & statements'),
      onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const FinanceReportsScreen())),
    );
  }
}

enum FinanceReportTab { growth, routes, trucks, statements }

/// Growth, route and truck profitability, and the financial statements.
class FinanceReportsScreen extends ConsumerWidget {
  const FinanceReportsScreen({super.key, this.initialTab = FinanceReportTab.growth, this.initialStatement = 'profit-and-loss'});
  final FinanceReportTab initialTab;
  final String initialStatement;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final s = ref.watch(sessionProvider);
    final tabs = <(FinanceReportTab, String, IconData, Widget)>[
      if (canSeeBooks(s)) (FinanceReportTab.growth, tr('Growth'), Iconsax.trend_up, const _GrowthTab()),
      if (canSeeProfitability(s)) (FinanceReportTab.routes, tr('Routes'), Iconsax.routing, const _RankedTab(path: '/finance/routes', trucks: false)),
      if (canSeeProfitability(s)) (FinanceReportTab.trucks, tr('Trucks'), Iconsax.truck, const _RankedTab(path: '/finance/trucks', trucks: true)),
      if (canSeeBooks(s)) (FinanceReportTab.statements, tr('Statements'), Iconsax.document_text, _StatementsTab(initialKind: initialStatement)),
    ];
    if (tabs.isEmpty) {
      return Scaffold(appBar: AppBar(title: Text(tr('Profitability & statements'))), body: EmptyView(title: tr('Finance reports are not available for your account.'), icon: Iconsax.lock));
    }
    return DefaultTabController(
      length: tabs.length,
      initialIndex: tabs.indexWhere((tab) => tab.$1 == initialTab).clamp(0, tabs.length - 1),
      child: Scaffold(
        appBar: AppBar(
          title: Text(tr('Profitability & statements')),
          // All tabs fit on a phone: no hidden tab off the edge.
          bottom: TabBar(
            labelPadding: const EdgeInsets.symmetric(horizontal: 4),
            labelStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800),
            unselectedLabelStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
            tabs: [for (final t in tabs) Tab(icon: Icon(t.$3, size: 18), iconMargin: const EdgeInsets.only(bottom: 2), child: FittedBox(fit: BoxFit.scaleDown, child: Text(t.$2, maxLines: 1)))],
          ),
        ),
        body: TabBarView(children: [for (final t in tabs) t.$4]),
      ),
    );
  }
}

/* ── Period picker ──────────────────────────────────────────────────────── */

class _PeriodPills extends ConsumerWidget {
  const _PeriodPills({required this.value, required this.onChanged});
  final String value;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final now = DateTime.now();
    return FilterPills<String>(options: periodKeys, value: value, label: (k) => tr(periodFor(k, now).label), onChanged: onChanged);
  }
}

String _signed(num? v) => v == null ? '—' : '${v >= 0 ? '▲' : '▼'} ${v.abs()}%';
Color? _goodBad(num? v, {bool invert = false}) => v == null ? null : ((invert ? v <= 0 : v >= 0) ? Accents.green : Accents.red);

/* ── Growth ─────────────────────────────────────────────────────────────── */

class _GrowthTab extends ConsumerWidget {
  const _GrowthTab();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(growthProvider);
    return RefreshIndicator(
      onRefresh: () async => ref.invalidate(financeReportProvider),
      child: value.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => ListView(children: [EmptyView(title: tr('Could not load growth figures'), subtitle: '$e', icon: Iconsax.warning_2)]),
        data: (r) {
          final g = r.growth;
          final ccy = r.currency;
          var i = 0;
          Widget compare(String title, String caption, Json now, Json before) => _CompareCard(title: title, caption: caption, now: now, before: before, currency: ccy).animateIn(i++);
          return ListView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 120), children: [
            compare(tr('This month vs last month'), tr('Month to date against the whole of last month'), g.month, g.lastMonth),
            const SizedBox(height: 12),
            compare(tr('This month vs a year ago'), tr('Against the same month last year'), g.month, g.sameMonthLastYear),
            const SizedBox(height: 12),
            compare(tr('Year to date vs last year'), tr('From 1 January to today, against the same days last year'), g.ytd, g.lastYtd),
            if (g.trend.isNotEmpty) ...[
              SectionHeader(tr('Last 12 months')),
              SectionCard(
                child: RevenueCostChart(revenueCurrency: ccy, costCurrency: ccy, rows: [
                  for (final m in g.trend) {'label': _shortMonth(m.str('month')), 'revenue': m.number('revenue') ?? 0, 'cost': m.number('costs') ?? 0},
                ]),
              ).animateIn(i++),
              SectionHeader(tr('Net profit by month')),
              for (final m in g.trend.reversed)
                Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: _MoneyLine(label: _longMonth(m.str('month')), value: m.number('netProfit') ?? 0, currency: ccy, sub: '${tr('Revenue')} ${fmtMoneyCompact(m.number('revenue'), ccy)}'),
                ),
            ],
          ]);
        },
      ),
    );
  }
}

const _monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
String _shortMonth(String? ym) {
  final m = int.tryParse((ym ?? '').split('-').elementAtOrNull(1) ?? '');
  return m == null || m < 1 || m > 12 ? (ym ?? '') : _monthNames[m - 1];
}

String _longMonth(String? ym) {
  final parts = (ym ?? '').split('-');
  return parts.length == 2 ? '${_shortMonth(ym)} ${parts[0]}' : (ym ?? '');
}

/// Revenue, costs and net profit now against before, with the change.
class _CompareCard extends ConsumerWidget {
  const _CompareCard({required this.title, required this.caption, required this.now, required this.before, required this.currency});
  final String title;
  final String caption;
  final Json now;
  final Json before;
  final String currency;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    num? costs(Json j) => j.number('costs') ?? ((j.number('direct') ?? 0) + (j.number('overheads') ?? 0));
    final rows = [
      (tr('Revenue'), now.number('revenue'), before.number('revenue'), false),
      (tr('Costs'), costs(now), costs(before), true),
      (tr('Net profit'), now.number('netProfit'), before.number('netProfit'), false),
    ];
    return SectionCard(
      title: title,
      icon: Iconsax.trend_up,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(caption, style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
        const SizedBox(height: 10),
        for (final r in rows)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 5),
            child: Row(children: [
              Expanded(child: Text(r.$1, style: const TextStyle(fontWeight: FontWeight.w700))),
              Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                Text(fmtMoneyCompact(r.$2, currency), style: const TextStyle(fontWeight: FontWeight.w900)),
                Text('${tr('was')} ${fmtMoneyCompact(r.$3, currency)}', style: TextStyle(fontSize: 11, color: scheme.onSurfaceVariant)),
              ]),
              const SizedBox(width: 12),
              SizedBox(
                width: 74,
                child: Text(_signed(changePct(r.$2, r.$3)), textAlign: TextAlign.end, style: TextStyle(fontWeight: FontWeight.w800, color: _goodBad(changePct(r.$2, r.$3), invert: r.$4) ?? scheme.onSurfaceVariant)),
              ),
            ]),
          ),
      ]),
    );
  }
}

class _MoneyLine extends StatelessWidget {
  const _MoneyLine({required this.label, required this.value, required this.currency, this.sub});
  final String label;
  final num value;
  final String currency;
  final String? sub;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return DecoratedBox(
      decoration: cardDecoration(context),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        child: Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(label, style: const TextStyle(fontWeight: FontWeight.w700)),
              if (sub != null) Text(sub!, style: TextStyle(fontSize: 11, color: scheme.onSurfaceVariant)),
            ]),
          ),
          Text(fmtMoneyCompact(value, currency), style: TextStyle(fontWeight: FontWeight.w900, color: value < 0 ? Accents.red : Accents.green)),
        ]),
      ),
    );
  }
}

/* ── Routes and trucks ──────────────────────────────────────────────────── */

class _RankedTab extends ConsumerStatefulWidget {
  const _RankedTab({required this.path, required this.trucks});
  final String path;
  final bool trucks;

  @override
  ConsumerState<_RankedTab> createState() => _RankedTabState();
}

class _RankedTabState extends ConsumerState<_RankedTab> with AutomaticKeepAliveClientMixin {
  final _search = TextEditingController();
  String _period = 'month';
  RankBy _rank = RankBy.profit;

  @override
  bool get wantKeepAlive => true;

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final tr = ref.watch(trProvider);
    final p = periodFor(_period, DateTime.now());
    final q = (path: widget.path, from: p.fromIso, to: p.toIso);
    return AsyncBody<Json>(
      value: ref.watch(financeReportProvider(q)),
      resource: reportResource(q, ref.watch(appCurrencyProvider)),
      provider: financeReportProvider(q),
      skeletonHeader: false,
      onRefresh: () => ref.refresh(financeReportProvider(q).future),
      builder: (d) {
        final ccy = d.str('currency') ?? 'TZS';
        final t = d.obj('totals') ?? const {};
        final prev = d.obj('previous') ?? const {};
        final query = _search.text.trim().toLowerCase();
        final searchFields = widget.trucks ? const ['registrationNumber'] : const ['label', 'key'];
        final rankedRows = rankRows(d.list('rows'), _rank);
        final rows = rankedRows.indexed.where((entry) {
          if (query.isEmpty) return true;
          return searchFields.any((field) => entry.$2.str(field)?.toLowerCase().contains(query) ?? false);
        }).toList();
        final emptyLabel = query.isNotEmpty
            ? (widget.trucks ? 'No matching trucks' : 'No matching routes')
            : (_rank == RankBy.loss ? 'Nothing is losing money in this period' : 'No trips with figures in this period');
        final margin = (t.number('revenue') ?? 0) == 0 ? null : ((t.number('contribution') ?? 0) / t.number('revenue')! * 1000).round() / 10;
        var i = 0;
        return ListView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 120), children: [
          _PeriodPills(value: _period, onChanged: (k) => setState(() => _period = k)),
          const SizedBox(height: 12),
          KpiGrid(children: [
            _kpi(tr('Revenue'), t.number('revenue'), prev.number('revenue'), ccy, Iconsax.money_recive, Accents.green),
            _kpi(tr('Cost'), t.number('cost'), prev.number('cost'), ccy, Iconsax.money_send, Accents.amber, invert: true),
            _kpi(tr('Profit'), t.number('contribution'), prev.number('contribution'), ccy, Iconsax.graph, (t.number('contribution') ?? 0) < 0 ? Accents.red : Accents.green),
            KpiTile(
              label: widget.trucks ? tr('Loss-making trucks') : tr('Margin'),
              value: widget.trucks ? t.number('lossMaking') : margin,
              decimals: widget.trucks ? 0 : 1,
              suffix: widget.trucks ? '' : '%',
              icon: widget.trucks ? Iconsax.warning_2 : Iconsax.percentage_circle,
              color: widget.trucks ? Accents.red : Accents.violet,
              caption: widget.trucks ? '${fmtNum(t.number('trips'), decimals: 0)} ${tr('trips')}' : '${fmtNum(t.number('trips'), decimals: 0)} ${tr('trips')} · ${fmtNum(t.number('routes'), decimals: 0)} ${tr('routes')}',
            ),
          ]).animateIn(i++),
          const SizedBox(height: 8),
          FilterPills<RankBy>(
            options: RankBy.values,
            value: _rank,
            label: (r) => tr(switch (r) { RankBy.profit => 'Most profit', RankBy.margin => 'Best margin', RankBy.revenue => 'Most revenue', RankBy.loss => 'Losing money' }),
            onChanged: (r) => setState(() => _rank = r),
          ),
          const SizedBox(height: 12),
          SearchField(
            controller: _search,
            hint: tr(widget.trucks ? 'Search by truck registration' : 'Search routes'),
            onChanged: (_) => setState(() {}),
          ),
          SectionHeader(widget.trucks ? tr('Trucks') : tr('Routes'), count: rows.length),
          if (rows.isEmpty)
            EmptyView(title: tr(emptyLabel), icon: widget.trucks ? Iconsax.truck : Iconsax.routing),
          for (final (index, row) in rows)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: _ProfitRow(
                rank: index + 1,
                row: row,
                currency: ccy,
                trucks: widget.trucks,
                onTap: widget.trucks && row.str('vehicleId') != null
                    ? () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => TruckStatementScreen(vehicleId: row.str('vehicleId')!, title: row.str('registrationNumber') ?? '', period: p)))
                    : null,
              ).animateIn(i < 13 ? i++ : i),
            ),
        ]);
      },
    );
  }

  Widget _kpi(String label, num? value, num? before, String ccy, IconData icon, Color color, {bool invert = false}) {
    final c = changePct(value, before);
    return KpiTile(label: label, value: value, compact: true, prefix: '$ccy ', icon: icon, color: color, caption: c == null ? null : '${_signed(c)} ${ref.read(trProvider)('vs previous period')}', captionColor: _goodBad(c, invert: invert));
  }
}

class _ProfitRow extends ConsumerWidget {
  const _ProfitRow({required this.rank, required this.row, required this.currency, required this.trucks, this.onTap});
  final int rank;
  final Json row;
  final String currency;
  final bool trucks;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final profit = row.number('contribution') ?? 0;
    final margin = marginOf(row);
    final color = profit < 0 ? Accents.red : Accents.green;
    final trips = row.number(trucks ? 'completedTrips' : 'trips');
    final title = trucks ? (row.str('registrationNumber') ?? '—') : (row.str('label') ?? row.str('key') ?? '—');
    final perKm = row.number('costPerKm');
    return Material(
      color: Colors.transparent,
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: onTap,
        child: Ink(
          decoration: cardDecoration(context),
          padding: const EdgeInsets.all(14),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              CircleAvatar(radius: 14, backgroundColor: color.withValues(alpha: .12), child: Text('$rank', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w900, color: color))),
              const SizedBox(width: 10),
              Expanded(child: Text(title, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800))),
              Text(fmtMoneyCompact(profit, currency), style: TextStyle(fontWeight: FontWeight.w900, color: color)),
              if (onTap != null) ...[const SizedBox(width: 4), Icon(Iconsax.arrow_right_3, size: 16, color: scheme.onSurfaceVariant)],
            ]),
            const SizedBox(height: 8),
            ClipRRect(
              borderRadius: BorderRadius.circular(6),
              child: LinearProgressIndicator(
                minHeight: 6,
                value: margin == null ? 0 : (margin.abs() / 100).clamp(0, 1).toDouble(),
                color: color,
                backgroundColor: scheme.surfaceContainerHighest,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              [
                '${tr('Margin')} ${margin == null ? '—' : '${fmtNum(margin)}%'}',
                '${tr('Revenue')} ${fmtMoneyCompact(row.number('revenue'), currency)}',
                '${tr('Cost')} ${fmtMoneyCompact(row.number('totalCost'), currency)}',
                if (trips != null) '${fmtNum(trips, decimals: 0)} ${tr('trips')}',
                if (perKm != null) '${fmtNum(perKm)} /km',
              ].join(' · '),
              style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
            ),
          ]),
        ),
      ),
    );
  }
}

/// One truck: its totals, month by month, and recent trips.
class TruckStatementScreen extends ConsumerWidget {
  const TruckStatementScreen({super.key, required this.vehicleId, required this.title, required this.period});
  final String vehicleId;
  final String title;
  final ReportPeriod period;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final q = (path: '/finance/trucks/$vehicleId', from: period.fromIso, to: period.toIso);
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: AsyncBody<Json>(
        value: ref.watch(financeReportProvider(q)),
        resource: reportResource(q, ref.watch(appCurrencyProvider)),
        provider: financeReportProvider(q),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(financeReportProvider(q).future),
        builder: (d) {
          final ccy = d.str('currency') ?? 'TZS';
          final s = d.obj('statement') ?? const {};
          final months = d.list('months');
          final trips = d.list('trips');
          final profit = s.number('contribution') ?? 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 120), children: [
            Text('${tr(period.label)} · ${period.fromIso} – ${period.toIso}', style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
            const SizedBox(height: 10),
            KpiGrid(children: [
              KpiTile(label: tr('Revenue'), value: s.number('revenue'), compact: true, prefix: '$ccy ', icon: Iconsax.money_recive, color: Accents.green),
              KpiTile(label: tr('Cost'), value: s.number('totalCost'), compact: true, prefix: '$ccy ', icon: Iconsax.money_send, color: Accents.amber),
              KpiTile(label: tr('Profit'), value: profit, compact: true, prefix: '$ccy ', icon: Iconsax.graph, color: profit < 0 ? Accents.red : Accents.green),
              KpiTile(label: tr('Margin'), value: marginOf(s), decimals: 1, suffix: '%', icon: Iconsax.percentage_circle, color: Accents.violet, caption: '${fmtNum(s.number('completedTrips'), decimals: 0)} ${tr('trips')}'),
            ]),
            if (months.length > 1) ...[
              SectionHeader(tr('Month by month')),
              SectionCard(child: RevenueCostChart(revenueCurrency: ccy, costCurrency: ccy, rows: [for (final m in months) {'label': _shortMonth(m.str('month')), 'revenue': m.number('revenue') ?? 0, 'cost': m.number('cost') ?? 0}])),
            ],
            if (months.isNotEmpty) ...[
              SectionHeader(tr('Profit by month')),
              for (final m in months.reversed)
                Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: _MoneyLine(label: _longMonth(m.str('month')), value: m.number('contribution') ?? 0, currency: ccy, sub: '${fmtNum(m.number('trips'), decimals: 0)} ${tr('trips')} · ${tr('Fuel')} ${fmtMoneyCompact(m.number('fuel'), ccy)}'),
                ),
            ],
            SectionHeader(tr('Trips'), count: trips.length),
            if (trips.isEmpty) EmptyView(title: tr('No trips in this period'), icon: Iconsax.routing),
            for (final t in trips.take(30))
              Padding(
                padding: const EdgeInsets.only(bottom: 6),
                child: _MoneyLine(
                  label: t.str('number') ?? t.str('tripNumber') ?? t.str('route') ?? tr('Trip'),
                  value: t.number('value') ?? t.number('amount') ?? 0,
                  currency: ccy,
                  sub: [t.str('route') ?? t.str('routeLabel'), fmtDate(t.date('date'))].whereType<String>().where((x) => x.isNotEmpty).join(' · '),
                ),
              ),
          ]);
        },
      ),
    );
  }
}

/* ── Statements ─────────────────────────────────────────────────────────── */

class _StatementsTab extends ConsumerStatefulWidget {
  const _StatementsTab({required this.initialKind});
  final String initialKind;

  @override
  ConsumerState<_StatementsTab> createState() => _StatementsTabState();
}

class _StatementsTabState extends ConsumerState<_StatementsTab> with AutomaticKeepAliveClientMixin {
  late String _kind = widget.initialKind;
  String _period = 'month';
  bool _busy = false;

  @override
  bool get wantKeepAlive => true;

  Future<void> _pdf(ReportPeriod p, {bool share = false}) async {
    final tr = ref.read(trProvider);
    final name = '$_kind-${p.toIso}.pdf';
    setState(() => _busy = true);
    try {
      final bytes = await ref.read(apiProvider).getBytes('/finance/statements/$_kind', query: {
        'from': p.fromIso,
        'to': p.toIso,
        'format': 'pdf',
        'currency': ?ref.read(appCurrencyProvider),
      });
      if (share) {
        await Printing.sharePdf(bytes: bytes, filename: name);
      } else {
        await Printing.layoutPdf(name: name, onLayout: (_) async => bytes);
      }
    } catch (e) {
      if (mounted) showMessage(context, '${tr('Could not build the PDF')}: $e', error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final p = periodFor(_period, DateTime.now());
    final q = (path: '/finance/statements/$_kind', from: p.fromIso, to: p.toIso);
    return AsyncBody<Json>(
      value: ref.watch(financeReportProvider(q)),
      resource: reportResource(q, ref.watch(appCurrencyProvider)),
      provider: financeReportProvider(q),
      skeletonHeader: false,
      onRefresh: () => ref.refresh(financeReportProvider(q).future),
      builder: (d) {
        final ccy = d.str('currency') ?? 'TZS';
        final rows = statementRows(_kind, d);
        final trial = _kind == 'trial-balance';
        return ListView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 120), children: [
          FilterPills<String>(
            options: [for (final k in statementKinds) k.$1],
            value: _kind,
            label: (k) => tr(statementKinds.firstWhere((x) => x.$1 == k).$2),
            onChanged: (k) => setState(() => _kind = k),
          ),
          const SizedBox(height: 8),
          _PeriodPills(value: _period, onChanged: (k) => setState(() => _period = k)),
          const SizedBox(height: 10),
          Row(children: [
            Expanded(
              child: Text(
                isPointInTime(_kind) ? '${tr('As at')} ${p.toIso} · $ccy' : '${p.fromIso} – ${p.toIso} · $ccy',
                style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: scheme.onSurfaceVariant),
              ),
            ),
            IconButton(key: const Key('statement-share'), tooltip: tr('Share'), onPressed: _busy ? null : () => _pdf(p, share: true), icon: const Icon(Iconsax.share)),
            FilledButton.tonalIcon(
              key: const Key('statement-pdf'),
              onPressed: _busy ? null : () => _pdf(p),
              icon: _busy ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.document_download, size: 18),
              label: Text(tr('PDF')),
            ),
          ]),
          if ((d.number('unconverted') ?? 0) > 0 || d.list('unconverted').isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: AlertStrip(tone: AlertTone.warning, icon: Iconsax.dollar_circle, message: tr('Some amounts could not be converted to the reporting currency and are left out.')),
            ),
          const SizedBox(height: 8),
          DecoratedBox(
            decoration: cardDecoration(context),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Column(children: [
                if (trial)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(14, 6, 14, 6),
                    child: Row(children: [
                      Expanded(child: Text(tr('Account'), style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800))),
                      SizedBox(width: 92, child: Text(tr('Debit'), textAlign: TextAlign.end, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800))),
                      SizedBox(width: 92, child: Text(tr('Credit'), textAlign: TextAlign.end, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800))),
                    ]),
                  ),
                for (final r in rows) _StatementLine(row: r, tr: tr.call),
                if (rows.length <= 2 && !trial) Padding(padding: const EdgeInsets.all(16), child: Text(tr('Nothing posted in this period.'), style: TextStyle(color: scheme.onSurfaceVariant))),
              ]),
            ),
          ),
        ]);
      },
    );
  }
}

class _StatementLine extends StatelessWidget {
  const _StatementLine({required this.row, required this.tr});
  final StatementRow row;
  final String Function(String) tr;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    String money(num? v) => v == null ? '' : fmtNum(v, decimals: 0);
    switch (row.kind) {
      case 'heading':
        return Padding(
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 4),
          child: Text(tr(row.label.trim()), style: TextStyle(fontSize: row.label.startsWith(' ') ? 12 : 13, fontWeight: FontWeight.w900, color: row.label.startsWith(' ') ? scheme.onSurfaceVariant : scheme.primary)),
        );
      case 'trial':
        final total = row.label == 'Total';
        return Container(
          color: total ? scheme.primary.withValues(alpha: .06) : null,
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
          child: Row(children: [
            Expanded(child: Text(total ? tr('Total') : row.label, style: TextStyle(fontWeight: total ? FontWeight.w900 : FontWeight.w500))),
            SizedBox(width: 92, child: Text(row.debit == 0 && !total ? '' : money(row.debit), textAlign: TextAlign.end, style: TextStyle(fontWeight: total ? FontWeight.w900 : FontWeight.w600))),
            SizedBox(width: 92, child: Text(row.credit == 0 && !total ? '' : money(row.credit), textAlign: TextAlign.end, style: TextStyle(fontWeight: total ? FontWeight.w900 : FontWeight.w600))),
          ]),
        );
      default:
        final strong = row.kind != 'line';
        final grand = row.kind == 'grand';
        final negative = (row.amount ?? 0) < 0;
        return Container(
          margin: grand ? const EdgeInsets.only(top: 4) : null,
          color: grand ? scheme.primary.withValues(alpha: .07) : null,
          padding: EdgeInsets.fromLTRB(strong ? 14 : 24, grand ? 10 : 6, 14, grand ? 10 : 6),
          child: Row(children: [
            Expanded(child: Text(strong ? tr(row.label) : row.label, style: TextStyle(fontWeight: strong ? FontWeight.w800 : FontWeight.w500))),
            Text(
              negative ? '(${money(row.amount!.abs())})' : money(row.amount),
              style: TextStyle(fontWeight: strong ? FontWeight.w900 : FontWeight.w600, color: grand ? (negative ? Accents.red : Accents.green) : null),
            ),
          ]),
        );
    }
  }
}
