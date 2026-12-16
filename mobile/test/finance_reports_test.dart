import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/json.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/features/finance/finance_reports_data.dart';
import 'package:fleetops_mobile/features/finance/finance_reports_screen.dart';
import 'package:fleetops_mobile/widgets/ui.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

Session _session(String role, {bool financeOn = true}) => Session(ApiClient(TokenStore()))
  ..user = {
    'role': role, 'firstName': 'Asha', 'lastName': 'Mushi',
    'fleetPermissions': <String>[], 'permissions': <String>[], 'hrPermissions': <String>[],
    'modules': {'fleet': true, 'finance': financeOn},
  };

final Json _routes = asJson({
  'currency': 'TZS',
  'totals': {'routes': 3, 'trips': 21, 'revenue': 90000000, 'cost': 70000000, 'contribution': 20000000},
  'previous': {'revenue': 80000000, 'cost': 65000000, 'contribution': 15000000},
  'rows': [
    {'key': 'dar-lun', 'label': 'Dar es Salaam → Lubumbashi', 'trips': 10, 'revenue': 60000000, 'totalCost': 42000000, 'contribution': 18000000, 'marginPct': 30},
    {'key': 'dar-kgl', 'label': 'Dar es Salaam → Kigali', 'trips': 8, 'revenue': 25000000, 'totalCost': 22000000, 'contribution': 3000000, 'marginPct': 12},
    {'key': 'dar-mwz', 'label': 'Dar es Salaam → Mwanza', 'trips': 3, 'revenue': 5000000, 'totalCost': 6000000, 'contribution': -1000000, 'marginPct': -20},
  ],
});

final Json _pl = asJson({
  'kind': 'profit-and-loss', 'currency': 'TZS',
  'revenue': [{'label': 'Freight income', 'amount': 90000000}],
  'direct': [{'label': 'Fuel', 'amount': 40000000}, {'label': 'Border charges', 'amount': 10000000}],
  'overheads': [{'label': 'Salaries', 'amount': 15000000}],
  'otherIncome': <Json>[],
  'totals': {'revenue': 90000000, 'direct': 50000000, 'grossProfit': 40000000, 'overheads': 15000000, 'netProfit': 25000000},
});

final Json _trucks = asJson({
  'currency': 'TZS',
  'rows': [
    {'registrationNumber': 'T795ERT', 'contribution': 5100},
    {'registrationNumber': 'T796ERT', 'contribution': -596},
  ],
});

Json _overview(List<num> revenue, {num ytd = 100}) => asJson({
      'currency': 'TZS',
      'totals': {'revenue': ytd, 'direct': ytd * .5, 'overheads': ytd * .2, 'netProfit': ytd * .3},
      'trend': [for (var i = 0; i < revenue.length; i++) {'month': '2026-${(i + 1).toString().padLeft(2, '0')}', 'revenue': revenue[i], 'costs': revenue[i] * .7, 'netProfit': revenue[i] * .3}],
    });

Future<void> _pump(WidgetTester tester, Session session) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 2.75;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(ProviderScope(
    overrides: [
      sessionProvider.overrideWithValue(session),
      stringsProvider.overrideWithValue(Strings.empty),
      financeReportProvider.overrideWith((ref, q) async {
        if (q.path == '/finance/routes') return _routes;
        if (q.path == '/finance/trucks') return _trucks;
        if (q.path.startsWith('/finance/statements/')) return _pl;
        return _overview([10, 20, 30]);
      }),
      growthProvider.overrideWith((ref) async => (growth: Growth.from(_overview([100, 120], ytd: 1200), _overview([90, 100], ytd: 1000)), currency: 'TZS')),
    ],
    child: const MaterialApp(home: FinanceReportsScreen()),
  ));
  for (var i = 0; i < 12; i++) {
    await tester.pump(const Duration(milliseconds: 150));
  }
}

void main() {
  group('periods', () {
    final now = DateTime(2026, 12, 13);
    test('cover the right days', () {
      expect(periodFor('month', now).fromIso, '2026-12-01');
      expect(periodFor('month', now).toIso, '2026-12-13');
      expect((periodFor('lastMonth', now).fromIso, periodFor('lastMonth', now).toIso), ('2026-11-01', '2026-11-30'));
      expect(periodFor('quarter', now).fromIso, '2026-10-01');
      expect(periodFor('ytd', now).fromIso, '2026-01-01');
      expect(periodFor('last12', now).fromIso, '2026-01-01');
      expect(periodFor('lastMonth', DateTime(2026, 1, 5)).fromIso, '2025-12-01');
    });
  });

  test('growth compares this month, last month, a year ago and year to date', () {
    final g = Growth.from(_overview([100, 120], ytd: 1200), _overview([90, 100], ytd: 1000));
    expect(g.month.number('revenue'), 120);
    expect(g.lastMonth.number('revenue'), 100);
    expect(g.sameMonthLastYear.number('revenue'), 100);
    expect(changePct(g.ytd.number('revenue'), g.lastYtd.number('revenue')), 20);
    expect(changePct(5, 0), isNull);
  });

  test('ranks routes by profit, margin and losses', () {
    final rows = _routes.list('rows');
    expect(rankRows(rows, RankBy.profit).first.str('key'), 'dar-lun');
    expect(rankRows(rows, RankBy.loss).map((r) => r.str('key')), ['dar-mwz']);
    expect(marginOf({'revenue': 200, 'contribution': 50}), 25);
    expect(marginOf({'revenue': 0, 'contribution': 50}), isNull);
  });

  test('builds the profit and loss as headed lines and totals', () {
    final rows = statementRows('profit-and-loss', _pl);
    expect(rows.first.kind, 'heading');
    expect(rows.where((r) => r.kind == 'grand').map((r) => r.label), ['Gross profit', 'Net profit']);
    expect(rows.firstWhere((r) => r.label == 'Net profit').amount, 25000000);
    final trial = statementRows('trial-balance', asJson({'rows': [{'label': 'Cash', 'debit': 10, 'credit': 0}], 'debit': 10, 'credit': 10}));
    expect(trial.last.label, 'Total');
  });

  test('who sees what', () {
    expect(canSeeBooks(_session('FINANCE_OFFICER')), isTrue);
    expect(canSeeProfitability(_session('OPERATIONS_MANAGER')), isTrue);
    expect(canSeeBooks(_session('OPERATIONS_MANAGER')), isFalse);
    expect(canSeeFinanceReports(_session('DRIVER')), isFalse);
    expect(canSeeFinanceReports(_session('GCFO', financeOn: false)), isFalse);
  });

  testWidgets('finance sees growth, routes, trucks and statements', (tester) async {
    await _pump(tester, _session('GCFO'));
    expect(find.widgetWithText(Tab, 'Growth'), findsOneWidget);
    expect(find.widgetWithText(Tab, 'Statements'), findsOneWidget);
    expect(find.text('This month vs last month'), findsOneWidget);
    expect(find.text('▲ 20.0%'), findsWidgets);

    await tester.tap(find.descendant(of: find.byType(TabBar), matching: find.text('Routes')));
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 150));
    }
    expect(find.text('Dar es Salaam → Lubumbashi'), findsOneWidget);
    expect(find.text('Losing money', skipOffstage: false), findsOneWidget);
    tester.widget<FilterPills<RankBy>>(find.byType(FilterPills<RankBy>)).onChanged(RankBy.loss);
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 150));
    }
    expect(find.text('Dar es Salaam → Mwanza'), findsOneWidget);
    expect(find.text('Dar es Salaam → Lubumbashi'), findsNothing);

    await tester.tap(find.widgetWithText(Tab, 'Statements'));
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 150));
    }
    expect(find.text('Gross profit'), findsOneWidget);
    expect(find.text('Net profit'), findsOneWidget);
    expect(find.byKey(const Key('statement-pdf')), findsOneWidget);
  });

  testWidgets('an operations manager sees only routes and trucks', (tester) async {
    await _pump(tester, _session('OPERATIONS_MANAGER'));
    expect(find.widgetWithText(Tab, 'Routes'), findsOneWidget);
    expect(find.widgetWithText(Tab, 'Trucks'), findsOneWidget);
    expect(find.widgetWithText(Tab, 'Growth'), findsNothing);
    expect(find.widgetWithText(Tab, 'Statements'), findsNothing);
  });

  testWidgets('route and truck searches filter their own ranked lists', (tester) async {
    await _pump(tester, _session('OPERATIONS_MANAGER'));

    final routeSearch = find.widgetWithText(TextField, 'Search routes');
    await tester.ensureVisible(routeSearch);
    await tester.enterText(routeSearch, '  kIGa  ');
    await tester.pumpAndSettle();
    expect(find.text('Dar es Salaam → Kigali'), findsOneWidget);
    expect(find.text('Dar es Salaam → Lubumbashi'), findsNothing);

    await tester.tap(find.descendant(of: find.byType(TabBar), matching: find.text('Trucks')));
    await tester.pumpAndSettle();
    final truckSearch = find.widgetWithText(TextField, 'Search by truck registration');
    await tester.ensureVisible(truckSearch);
    await tester.enterText(truckSearch, '796ert');
    await tester.pumpAndSettle();
    expect(find.text('T796ERT'), findsOneWidget);
    expect(find.text('T795ERT'), findsNothing);

    await tester.enterText(truckSearch, 'unknown');
    await tester.pumpAndSettle();
    expect(find.text('No matching trucks'), findsOneWidget);
    await tester.tap(find.descendant(of: truckSearch, matching: find.byType(IconButton)));
    await tester.pumpAndSettle();
    expect(find.text('T795ERT'), findsOneWidget);
    expect(find.text('T796ERT'), findsOneWidget);

    await tester.tap(find.descendant(of: find.byType(TabBar), matching: find.text('Routes')));
    await tester.pumpAndSettle();
    expect(find.text('Dar es Salaam → Kigali'), findsOneWidget);
    expect(find.text('Dar es Salaam → Lubumbashi'), findsNothing);
  });
}
