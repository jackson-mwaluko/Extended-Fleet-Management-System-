import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/display_currency.dart';
import '../../core/json.dart';
import '../../core/resource.dart';
import '../../core/session.dart';

/// Profitability, growth and financial statements on the phone. The same
/// server reports the web uses: /finance/routes, /finance/trucks,
/// /finance/overview and /finance/statements/:kind.

/// Roles that may read the books (statements, overview): FINANCE_VIEW_ROLES on the server.
const financeViewRoles = {'SUPER_ADMIN', 'GCFO', 'GCEO', 'GENERAL_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY'};

/// Roles that may read route and truck profitability: COSTING_VIEW_ROLES on the server.
const costingViewRoles = {...financeViewRoles, 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER'};

bool _financeOn(Session s) => (s.user?['modules'] as Map?)?['finance'] != false;
bool canSeeBooks(Session s) => _financeOn(s) && financeViewRoles.contains(s.role);
bool canSeeProfitability(Session s) => _financeOn(s) && costingViewRoles.contains(s.role);
bool canSeeFinanceReports(Session s) => canSeeBooks(s) || canSeeProfitability(s);

/// A reporting period: inclusive dates as YYYY-MM-DD.
class ReportPeriod {
  const ReportPeriod(this.key, this.label, this.from, this.to);
  final String key;
  final String label;
  final DateTime from;
  final DateTime to;

  String get fromIso => isoDay(from);
  String get toIso => isoDay(to);
}

String isoDay(DateTime d) => '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

const periodKeys = ['month', 'lastMonth', 'quarter', 'ytd', 'last12'];

/// The period a key stands for, as of [now].
ReportPeriod periodFor(String key, DateTime now) {
  final today = DateTime(now.year, now.month, now.day);
  switch (key) {
    case 'lastMonth':
      final start = DateTime(now.year, now.month - 1, 1);
      return ReportPeriod(key, 'Last month', start, DateTime(now.year, now.month, 0));
    case 'quarter':
      final q = (now.month - 1) ~/ 3;
      return ReportPeriod(key, 'This quarter', DateTime(now.year, q * 3 + 1, 1), today);
    case 'ytd':
      return ReportPeriod(key, 'Year to date', DateTime(now.year, 1, 1), today);
    case 'last12':
      return ReportPeriod(key, 'Last 12 months', DateTime(now.year, now.month - 11, 1), today);
    case 'month':
    default:
      return ReportPeriod('month', 'This month', DateTime(now.year, now.month, 1), today);
  }
}

/// One report request; a record, so equal requests share a provider.
typedef ReportQuery = ({String path, String from, String to});

Resource reportResource(ReportQuery q, String? currency) => Resource(q.path, query: {'from': q.from, 'to': q.to, 'currency': ?currency});

final financeReportProvider = FutureProvider.autoDispose.family<Json, ReportQuery>(
  (ref, q) async => asJson(await loadResource(ref, reportResource(q, ref.watch(appCurrencyProvider)))),
);

/// Percentage change; null when there is nothing to compare with.
double? changePct(num? now, num? before) {
  if (now == null || before == null || before == 0) return null;
  return ((now - before) / before.abs() * 1000).round() / 10;
}

/// Growth figures from two overviews: this year to date, and last year to the same day.
class Growth {
  const Growth({required this.month, required this.lastMonth, required this.sameMonthLastYear, required this.ytd, required this.lastYtd, required this.trend});

  /// Revenue / costs / netProfit of this month, last month and the same month a year ago.
  final Json month;
  final Json lastMonth;
  final Json sameMonthLastYear;

  /// Year-to-date totals now and a year ago (revenue, netProfit...).
  final Json ytd;
  final Json lastYtd;

  /// Twelve months to today (month, revenue, costs, netProfit).
  final List<Json> trend;

  static Growth from(Json thisYear, Json lastYear) {
    final trend = thisYear.list('trend');
    final lastTrend = lastYear.list('trend');
    Json at(List<Json> t, int fromEnd) => t.length > fromEnd ? t[t.length - 1 - fromEnd] : const {};
    return Growth(
      month: at(trend, 0),
      lastMonth: at(trend, 1),
      sameMonthLastYear: at(lastTrend, 0),
      ytd: thisYear.obj('totals') ?? const {},
      lastYtd: lastYear.obj('totals') ?? const {},
      trend: trend,
    );
  }
}

/// The two overviews behind the Growth tab.
final growthProvider = FutureProvider.autoDispose<({Growth growth, String currency})>((ref) async {
  final now = DateTime.now();
  final lastYearDay = DateTime(now.year - 1, now.month, now.day.clamp(1, DateTime(now.year - 1, now.month + 1, 0).day));
  final results = await Future.wait([
    ref.watch(financeReportProvider((path: '/finance/overview', from: isoDay(DateTime(now.year, 1, 1)), to: isoDay(now))).future),
    ref.watch(financeReportProvider((path: '/finance/overview', from: isoDay(DateTime(now.year - 1, 1, 1)), to: isoDay(lastYearDay))).future),
  ]);
  return (growth: Growth.from(results[0], results[1]), currency: results[0].str('currency') ?? 'TZS');
});

/// Sorting for the route and truck lists.
enum RankBy { profit, margin, revenue, loss }

List<Json> rankRows(List<Json> rows, RankBy by) {
  num v(Json r, String k) => r.number(k) ?? 0;
  final out = [...rows];
  switch (by) {
    case RankBy.profit:
      out.sort((a, b) => v(b, 'contribution').compareTo(v(a, 'contribution')));
    case RankBy.margin:
      out.sort((a, b) => (b.number('marginPct') ?? double.negativeInfinity).compareTo(a.number('marginPct') ?? double.negativeInfinity));
    case RankBy.revenue:
      out.sort((a, b) => v(b, 'revenue').compareTo(v(a, 'revenue')));
    case RankBy.loss:
      out.retainWhere((r) => v(r, 'contribution') < 0);
      out.sort((a, b) => v(a, 'contribution').compareTo(v(b, 'contribution')));
  }
  return out;
}

/// Margin of a row: the server's marginPct, else contribution / revenue.
double? marginOf(Json r) {
  final m = r.number('marginPct');
  if (m != null) return m;
  final rev = r.number('revenue') ?? 0;
  if (rev == 0) return null;
  return ((r.number('contribution') ?? 0) / rev * 1000).round() / 10;
}

/// The statements, in the order shown.
const statementKinds = [
  ('profit-and-loss', 'Profit & loss'),
  ('balance-sheet', 'Balance sheet'),
  ('cash-flow', 'Cash flow'),
  ('trial-balance', 'Trial balance'),
];

/// Balance sheet and trial balance are "as at" the end date.
bool isPointInTime(String kind) => kind == 'balance-sheet' || kind == 'trial-balance';

/// A statement as display rows: headings, lines and totals.
class StatementRow {
  const StatementRow.heading(this.label) : amount = null, debit = null, credit = null, kind = 'heading';
  const StatementRow.line(this.label, this.amount) : debit = null, credit = null, kind = 'line';
  const StatementRow.total(this.label, this.amount, {bool grand = false}) : debit = null, credit = null, kind = grand ? 'grand' : 'total';
  const StatementRow.trial(this.label, this.debit, this.credit) : amount = null, kind = 'trial';
  final String label;
  final num? amount;
  final num? debit;
  final num? credit;
  final String kind;
}

List<StatementRow> statementRows(String kind, Json d) {
  List<StatementRow> lines(List<Json> items) => [for (final i in items) StatementRow.line(i.str('label') ?? '', i.number('amount') ?? 0)];
  final t = d.obj('totals') ?? const {};
  switch (kind) {
    case 'profit-and-loss':
      return [
        const StatementRow.heading('Revenue'), ...lines(d.list('revenue')), StatementRow.total('Total revenue', t.number('revenue')),
        const StatementRow.heading('Direct trip costs'), ...lines(d.list('direct')), StatementRow.total('Total direct costs', t.number('direct')),
        StatementRow.total('Gross profit', t.number('grossProfit'), grand: true),
        const StatementRow.heading('Overheads'), ...lines(d.list('overheads')), StatementRow.total('Total overheads', t.number('overheads')),
        if (d.list('otherIncome').isNotEmpty) ...[const StatementRow.heading('Other income'), ...lines(d.list('otherIncome'))],
        StatementRow.total('Net profit', t.number('netProfit'), grand: true),
      ];
    case 'balance-sheet':
      List<StatementRow> section(String name, Json? s) => [
            StatementRow.heading(name),
            for (final g in s?.list('groups') ?? const <Json>[]) ...[
              if ((g.str('group') ?? '').isNotEmpty) StatementRow.heading('  ${g.str('group')}'),
              ...lines(g.list('items')),
            ],
            StatementRow.total('Total ${name.toLowerCase()}', s?.number('total')),
          ];
      return [
        ...section('Assets', d.obj('assets')),
        ...section('Liabilities', d.obj('liabilities')),
        ...section('Equity', d.obj('equity')),
        StatementRow.total('Liabilities and equity', d.number('liabilitiesAndEquity'), grand: true),
      ];
    case 'cash-flow':
      return [
        StatementRow.total('Cash at the start', d.number('opening')),
        const StatementRow.heading('Money in'), ...lines(d.list('inflows')), StatementRow.total('Total money in', d.number('totalIn')),
        const StatementRow.heading('Money out'),
        for (final o in d.list('outflows')) StatementRow.line(o.str('label') ?? '', -(o.number('amount') ?? 0)),
        StatementRow.total('Total money out', -(d.number('totalOut') ?? 0)),
        StatementRow.total('Net change in cash', d.number('net')),
        StatementRow.total('Cash at the end', d.number('closing'), grand: true),
      ];
    default:
      return [
        for (final r in d.list('rows')) StatementRow.trial(r.str('label') ?? '', r.number('debit') ?? 0, r.number('credit') ?? 0),
        StatementRow.trial('Total', d.number('debit') ?? 0, d.number('credit') ?? 0),
      ];
  }
}
