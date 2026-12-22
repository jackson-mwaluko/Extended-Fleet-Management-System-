import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fl_chart/fl_chart.dart';
import 'package:fleetops_mobile/core/display_currency.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/core/sync.dart';
import 'package:fleetops_mobile/features/issues/issues_data.dart';
import 'package:fleetops_mobile/features/issues/issues_tab.dart';
import 'package:fleetops_mobile/features/issues/issue_detail_screen.dart';
import 'package:fleetops_mobile/features/issues/report_issue_screen.dart';
import 'package:fleetops_mobile/features/driver/driver_data.dart';
import 'package:fleetops_mobile/features/driver/home_tab.dart';
import 'package:fleetops_mobile/features/leadership/cfo_tab.dart';
import 'package:fleetops_mobile/features/leadership/executive_tab.dart';
import 'package:fleetops_mobile/features/leadership/leadership_data.dart';
import 'package:fleetops_mobile/features/notifications/notifications.dart';
import 'package:fleetops_mobile/features/ops/approvals_tab.dart';
import 'package:fleetops_mobile/features/approvals/approvals_data.dart';
import 'package:fleetops_mobile/features/finance/finance_home.dart';
import 'package:fleetops_mobile/features/finance/finance_reports_data.dart';
import 'package:fleetops_mobile/features/finance/finance_reports_screen.dart';
import 'package:fleetops_mobile/features/finance/journals_screen.dart';
import 'package:fleetops_mobile/features/fuel/fuel_data.dart';
import 'package:fleetops_mobile/features/ops/fleet_board_tab.dart';
import 'package:fleetops_mobile/features/ops/fleet_status_board.dart';
import 'package:fleetops_mobile/features/ops/ops_data.dart';
import 'package:fleetops_mobile/features/ops/ops_overview_tab.dart';
import 'package:fleetops_mobile/features/ops/tc_tasks_tab.dart';
import 'package:fleetops_mobile/features/ops/tc_tools.dart';
import 'package:fleetops_mobile/features/roadpatrol/roadpatrol.dart';
import 'package:fleetops_mobile/features/common/notes_screen.dart';
import 'package:fleetops_mobile/features/common/colours_screen.dart';
import 'package:fleetops_mobile/features/leadership/module_screens.dart';
import 'package:fleetops_mobile/features/sheq/env_quality_screens.dart';
import 'package:fleetops_mobile/features/sheq/fleet_safety_screens.dart';
import 'package:fleetops_mobile/features/sheq/inspection_run_screen.dart';
import 'package:fleetops_mobile/features/sheq/observations_screen.dart';
import 'package:fleetops_mobile/features/sheq/permit_screens.dart';
import 'package:fleetops_mobile/features/sheq/risk_screen.dart';
import 'package:fleetops_mobile/features/sheq/sheq_actions_tab.dart';
import 'package:fleetops_mobile/features/sheq/sheq_data.dart';
import 'package:fleetops_mobile/features/sheq/sheq_desk_tab.dart';
import 'package:fleetops_mobile/features/sheq/sheq_hub_screen.dart';
import 'package:fleetops_mobile/features/sheq/sheq_lists.dart';
import 'package:fleetops_mobile/features/sheq/toolbox_screens.dart';
import 'package:fleetops_mobile/features/workshop/workshop_data.dart';
import 'package:fleetops_mobile/features/workshop/workshop_tabs.dart';
import 'package:fleetops_mobile/widgets/ui.dart';
import 'package:fleetops_mobile/features/ops/bookings.dart';
import 'package:fleetops_mobile/features/ops/shipment_panel.dart';
import 'package:fleetops_mobile/features/ops/trip_dates.dart';
import 'package:fleetops_mobile/features/ops/trip_timeline_screen.dart' show tripTimelineProvider;
import 'package:fleetops_mobile/features/sheq/driver_tests.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/intl.dart';
import 'package:intl/date_symbol_data_local.dart';

final _now = DateTime.now().toUtc();
String _ago(int hours) => _now.subtract(Duration(hours: hours)).toIso8601String();

final _fleetRow = {
  'vehicle': {'id': 'v1', 'registrationNumber': 'T 123 ABC', 'make': 'Scania', 'model': 'R450', 'status': 'IN_TRANSIT', 'currentOdometer': '412000.5'},
  'trailer': {'id': 'tr1', 'registrationNumber': 'T 999 TRL'},
  'driver': {'id': 'd1', 'displayName': 'Juma Hassan', 'phone': '+255700000000'},
  'trip': {
    'id': 't1', 'number': 'TRP-0001', 'status': 'IN_TRANSIT', 'origin': 'Dar es Salaam', 'destination': 'Lubumbashi',
    'clientName': 'Copper Co', 'loadedTonnes': '32.5', 'expectedArrival': _now.add(const Duration(days: 2)).toIso8601String(),
    'fuel': {'allocatedLitres': 1200, 'usedLitres': 600, 'remainingLitres': 600, 'percentage': 50},
  },
  'currentLocation': {'label': 'Tunduma', 'gpsLat': -9.3, 'gpsLng': 32.7, 'at': _ago(2)},
  'readiness': {'status': 'WARNING', 'score': 72, 'eligible': true, 'blockers': [], 'warnings': [{'title': 'Insurance expiring', 'reason': 'in 12 days'}]},
  'responsibility': {'type': 'PERMANENT', 'operational': true},
};

final _session = Session(ApiClient(TokenStore()))
  ..user = {'role': 'GCEO', 'firstName': 'Asha', 'lastName': 'Mwita', 'fleetPermissions': <String>['fleet.myfleet.view'], 'permissions': <String>[]};

Future<void> _pump(WidgetTester tester, Widget child, List overrides) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 2.75;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(ProviderScope(
    key: UniqueKey(),
    overrides: [
      sessionProvider.overrideWithValue(_session),
      stringsProvider.overrideWithValue(Strings.empty),
      notificationsProvider.overrideWith((ref) async => []),
      syncProvider.overrideWithValue(SyncService(_session.api, null)),
      ...overrides,
    ],
    child: MaterialApp(theme: ThemeData(useMaterial3: true), home: child),
  ));
  // Let futures resolve and entrance animations finish (some loops repeat, so no settle).
  for (var i = 0; i < 20; i++) {
    await tester.pump(const Duration(milliseconds: 150));
  }
  _check(tester);
  // Scroll to the bottom so every lazily built section is laid out too.
  final scrollable = find.byType(Scrollable).first;
  for (var i = 0; i < 12; i++) {
    await tester.drag(scrollable, const Offset(0, -500), warnIfMissed: false);
    await tester.pump(const Duration(milliseconds: 200));
    _check(tester);
  }
  await tester.drag(scrollable, const Offset(0, 8000), warnIfMissed: false);
  await tester.pump(const Duration(milliseconds: 300));
}

void _check(WidgetTester tester) {
  final error = tester.takeException();
  if (error == null) return;
  final culprits = tester.allRenderObjects
      .where((r) => r.toStringShort().contains('OVERFLOWING'))
      .map((r) => '${r.debugCreator}'.split(' ← ').take(8).join(' ← '))
      .join('\n');
  fail('${error is FlutterError ? error.toStringDeep() : '$error'}\n$culprits');
}

/// Scrolls the main list until [text] is built and visible.
Future<void> _expectText(WidgetTester tester, String text) async {
  await tester.scrollUntilVisible(find.text(text), 300, scrollable: find.byType(Scrollable).first);
  expect(find.text(text), findsWidgets);
  // Let staggered entrance animations started by the scroll finish.
  await tester.pump(const Duration(seconds: 2));
  await tester.pump(const Duration(seconds: 1));
}

void main() {
  setUpAll(initializeDateFormatting);

  testWidgets('fleet board renders trucks', (tester) async {
    await _pump(tester, const FleetBoardTab(), [
      myFleetProvider.overrideWith((ref) async => {'summary': {'readyTrucks': 4, 'heldTrucks': 1, 'fuelUsedLitres': 600, 'fuelAllocatedLitres': 1200, 'completedTrips': 12}, 'rows': [_fleetRow, {..._fleetRow, 'trip': null, 'driver': null}]}),
    ]);
    // The plate chip stacks the registration: "T 123" over "ABC".
    await _expectText(tester, 'T 123');
  });

  // GET /fleet/status sample: 40 trucks = 25 on trip + 10 ready + 5 not ready.
  final fleetStatus = {
    'scope': 'FLEET',
    'totals': {'fleet': 40, 'onTrip': 25, 'ready': 10, 'notReady': 5, 'delayed': 1, 'readyPercent': 25, 'onTripPercent': 63, 'tripsWaiting': 2, 'openTrips': 25},
    'stages': [{'key': 'onRoute', 'label': 'On route', 'value': 20}, {'key': 'loading', 'label': 'Loading', 'value': 5}],
    'reasons': [{'key': 'noDriver', 'label': 'No driver assigned', 'value': 3, 'primary': 3}, {'key': 'workshop', 'label': 'Open workshop job', 'value': 2, 'primary': 2}],
    'companies': [{'id': 'c1', 'name': 'SCL', 'fleet': 20, 'onTrip': 12, 'ready': 6, 'notReady': 2}, {'id': 'c2', 'name': 'SCT', 'fleet': 20, 'onTrip': 13, 'ready': 4, 'notReady': 3}],
    'lists': {
      'ready': [{'id': 'v1', 'registrationNumber': 'T123ABC', 'driver': {'id': 'd1', 'name': 'Juma'}, 'trailer': {'id': 'tr1', 'registrationNumber': 'T456DEF'}}],
      'notReady': [{'id': 'v2', 'registrationNumber': 'T789GHI', 'reasons': ['noDriver'], 'primary': 'noDriver'}],
      'onTrip': [{'id': 'v3', 'registrationNumber': 'T321JKL', 'stage': 'onRoute', 'driver': {'id': 'd3', 'name': 'Ali'}, 'trip': {'id': 't9', 'number': 'TRP-9', 'status': 'IN_TRANSIT', 'from': 'DSM', 'to': 'LUN'}}],
    },
  };

  testWidgets('ops overview renders KPIs and holds', (tester) async {
    await _pump(tester, const OpsOverviewTab(), [
      fleetDashboardProvider.overrideWith((ref) async => {
            'vehicles': {'total': 40, 'available': 10, 'underMaintenance': 3, 'inTransit': 25, 'retired': 2},
            'trips': {'active': 25, 'delayed': 2, 'completed': 300, 'offered': 1},
            'drivers': {'available': 8, 'onTrip': 25},
            'alerts': {'safetyBlocked': 1, 'emergenciesNew': 1, 'expiringDocs': 4},
          }),
      controlTowerProvider.overrideWith((ref) async => {'totals': {'fleet': 40, 'compliancePercent': 91}, 'holds': {'compliance': 2, 'workshop': 3, 'sheq': 0, 'driver': 1, 'ict': 0, 'multiple': 1}}),
      morningBriefProvider.overrideWith((ref) async => {
            'deliveriesToday': [{'id': 't1', 'number': 'TRP-1', 'route': 'DSM → LUN', 'status': 'ARRIVED'}],
            'borderDelays': [{'id': 't2', 'number': 'TRP-2', 'status': 'AT_BORDER', 'detail': 'Kasumbalesa 30h'}],
            'workshopReleases': [],
          }),
      approvalsProvider.overrideWith((ref) async => []),
      fleetIndexProvider.overrideWith((ref) async => FleetIndex(const [])),
      fleetStatusProvider.overrideWith((ref) async => fleetStatus),
    ]);
    await _expectText(tester, 'Fleet right now');
    await _expectText(tester, 'Why trucks are not ready');
  });

  testWidgets('approvals inbox renders cards', (tester) async {
    await _pump(tester, const ApprovalsTab(), [
      approvalsProvider.overrideWith((ref) async => [
            ApprovalItem(kind: ApprovalKind.fuel, id: 'f1', title: 'T 123 ABC · 300 L', subtitle: 'Juma · Puma Tunduma', approve: ({litres}) async {}, reject: (_) async {}, askLitres: 300, urgent: true, at: _now),
            ApprovalItem(kind: ApprovalKind.expense, id: 'e1', title: 'Border fees', subtitle: 'TRP-0001', amount: 150000, currency: 'TZS', status: 'SUBMITTED', approve: ({litres}) async {}, reject: (_) async {}),
          ]),
    ]);
    await _expectText(tester, 'Border fees');
  });

  // One /approvals/inbox item: level 1 of 3 done, waiting on the Finance Manager.
  final chainItem = {
    'id': 'x1', 'tripId': 't1', 'tripNumber': 'TRP-0001', 'description': 'Weighbridge fine', 'category': 'FINES',
    'amount': 250000, 'currency': 'TZS', 'status': 'SUBMITTED', 'createdAt': _ago(30),
    'createdBy': {'id': 'u1', 'name': 'Neema Joseph'},
    'levels': [{'step': 1, 'label': 'Transport Manager', 'done': true}, {'step': 2, 'label': 'Finance Manager', 'done': false}, {'step': 3, 'label': 'GCFO', 'done': false}],
    'done': 1, 'total': 3,
    'approvals': [{'step': 1, 'level': 'Transport Manager', 'by': {'id': 'u2', 'name': 'Baraka Said', 'role': 'TRANSPORT_MANAGER'}, 'at': _ago(20), 'emergency': false}],
    'waitingFor': {'step': 2, 'label': 'Finance Manager', 'people': [{'id': 'u3', 'name': 'Rehema Ally', 'role': 'FINANCE_MANAGER'}]},
    'waitingSince': _ago(20), 'yourTurn': true, 'canAct': true, 'actsAsEmergency': false,
  };

  testWidgets('approvals inbox shows chain expenses and the chain case', (tester) async {
    await _pump(tester, const ApprovalsTab(), [
      approvalsProvider.overrideWith((ref) async => [
            ApprovalItem(kind: ApprovalKind.expense, id: 'expenses:x1', title: 'Weighbridge fine', subtitle: 'TRP-0001 · ${chainLevelText(chainItem)}', amount: 250000, currency: 'TZS', status: 'SUBMITTED', rejectLabel: 'Return', chain: chainItem, approve: ({litres}) async {}, reject: (_) async {}),
          ]),
      chainOthersProvider.overrideWith((ref) async => [
            {...chainItem, 'id': 'x2', 'description': 'Toll gate', 'yourTurn': false, 'canAct': false},
          ]),
      chainInboxProvider.overrideWith((ref) async => {'mine': [chainItem], 'others': []}),
    ]);
    expect(chainLevelText(chainItem), 'Level 2 of 3 · Finance Manager');
    expect(find.text('Waiting for you'), findsOneWidget);
    expect(find.text('Over 2 days'), findsOneWidget);
    await _expectText(tester, 'Where they are waiting');
    await _expectText(tester, 'Weighbridge fine');
    await tester.scrollUntilVisible(find.textContaining('Toll gate'), 300, scrollable: find.byType(Scrollable).first);
    expect(find.textContaining('Rehema Ally'), findsWidgets); // who the other case waits for
    await tester.scrollUntilVisible(find.text('Weighbridge fine'), -300, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Approval chain · reject').first);
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('2. Finance Manager'), findsWidgets);
    expect(find.textContaining('Baraka Said'), findsWidgets);
    expect(find.text('Reject outright'), findsOneWidget);
  });

  // A Compliance renewal payment request in the same inbox (kind PAYMENT_REQUEST).
  final paymentItem = {
    ...chainItem, 'id': 'pr1', 'kind': 'PAYMENT_REQUEST', 'number': 'PR-2027-00012', 'description': 'Road licence renewal T 100 AAA',
    'department': 'COMPLIANCE', 'category': 'COMPLIANCE_RENEWAL', 'payee': 'TRA', 'isEmergency': true,
    'source': {'type': 'COMPLIANCE_DOCUMENT', 'id': 'doc1', 'label': 'T 100 AAA · Road licence'}, 'dueDate': _ago(-48),
    'justification': 'Licence expires on Friday',
  };

  test('payment requests are told apart from trip expenses', () {
    expect(isPaymentItem(paymentItem), isTrue);
    expect(isPaymentItem(chainItem), isFalse);
    expect(paymentDepartmentLabel(paymentItem), 'Compliance');
    expect(paymentDepartmentLabel({...paymentItem, 'department': 'FLEET'}), 'Fleet');
    expect(paymentDepartmentLabel({...paymentItem, 'department': ''}), isNull);
  });

  testWidgets('approvals inbox shows a payment request and its case', (tester) async {
    await _pump(tester, const ApprovalsTab(), [
      approvalsProvider.overrideWith((ref) async => [
            ApprovalItem(kind: ApprovalKind.payment, id: 'payments:pr1', title: 'Road licence renewal T 100 AAA', subtitle: 'PR-2027-00012 · Compliance · TRA', amount: 250000, currency: 'TZS', urgent: true, rejectLabel: 'Return', chain: paymentItem, approve: ({litres}) async {}, reject: (_) async {}),
          ]),
      chainOthersProvider.overrideWith((ref) async => []),
      chainInboxProvider.overrideWith((ref) async => {'mine': [paymentItem], 'others': []}),
    ]);
    await _expectText(tester, 'Road licence renewal T 100 AAA');
    await tester.tap(find.text('Approval chain · reject').first);
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('TRA'), findsWidgets);
    expect(find.text('T 100 AAA · Road licence'), findsWidgets);
    expect(find.text('Licence expires on Friday'), findsWidgets);
    expect(find.textContaining('Emergency request'), findsOneWidget);
    expect(find.text('Trip'), findsNothing);
  });

  final financeDash = {
    'currency': 'TZS',
    'kpis': {'revenue': 900000000, 'operatingCost': 600000000, 'contribution': 300000000, 'marginPct': 33.3, 'receivable': 120000000, 'payable': 80000000, 'cash': 50000000, 'fuelCost': 250000000},
    'attention': {
      'openInvoices': {'count': 7, 'amount': 120000000},
      'overdueReceivables': {'count': 3, 'amount': 40000000},
      'supplierPaymentsDue': {'count': 4, 'amount': 30000000},
      'unreconciledTransactions': {'count': 11},
    },
  };

  testWidgets('finance desk shows KPIs and requires attention', (tester) async {
    await _pump(tester, const FinanceDeskTab(), [
      financeDashboardProvider.overrideWith((ref) async => financeDash),
      chainInboxProvider.overrideWith((ref) async => {'mine': [chainItem], 'others': [chainItem, chainItem]}),
      journalsToPostProvider.overrideWith((ref) async => 2),
      financeReportProvider.overrideWith((ref, query) async => {'currency': 'TZS'}),
    ]);
    await _expectText(tester, 'Pending approvals');
    expect(find.text('3'), findsWidgets);
    await _expectText(tester, 'Journals to post');
    await _expectText(tester, 'Unreconciled transactions');
    expect(find.text('11'), findsOneWidget);
    await _expectText(tester, 'Cash & money owed');
    tester.state<ScrollableState>(find.byType(Scrollable).first).position.jumpTo(0);
    await tester.pump(const Duration(seconds: 1));
    await tester.tap(find.widgetWithText(KpiTile, 'Revenue'));
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    expect(tester.widget<FinanceReportsScreen>(find.byType(FinanceReportsScreen)).initialTab, FinanceReportTab.statements);
    expect(find.text('Profit & loss'), findsOneWidget);
  });

  testWidgets('finance shortcuts scroll on a narrow screen and share currency with Fuel', (tester) async {
    final fuelCurrencies = <String?>[];
    Future<void> finishAnimations() async {
      for (var i = 0; i < 12; i++) {
        await tester.pump(const Duration(milliseconds: 120));
      }
    }
    await _pump(tester, const FinanceDeskTab(), [
      financeDashboardProvider.overrideWith((ref) async => {
        ...financeDash,
        'currency': ref.watch(appCurrencyProvider) ?? 'TZS',
      }),
      chainInboxProvider.overrideWith((ref) async => {'mine': [], 'others': []}),
      journalsToPostProvider.overrideWith((ref) async => 0),
      fuelOverviewProvider.overrideWith((ref) async => {}),
      fuelDashboardProvider.overrideWith((ref, key) async {
        fuelCurrencies.add(key.$2);
        return {'currency': key.$2 ?? 'TZS', 'month': {'cost': 20}};
      }),
    ]);
    tester.view.physicalSize = const Size(715, 2340);
    await finishAnimations();
    final header = find.byKey(const Key('header-actions'));
    final scroller = find.descendant(of: header, matching: find.byType(Scrollable));
    expect(tester.state<ScrollableState>(scroller).position.maxScrollExtent, greaterThan(0));
    expect(tester.takeException(), isNull);

    await tester.tap(find.byTooltip('Change currency'));
    await finishAnimations();
    await tester.tap(find.text('USD'));
    await finishAnimations();

    await tester.drag(header, const Offset(-240, 0));
    await finishAnimations();
    await tester.tap(find.byTooltip('Fuel'));
    await finishAnimations();
    expect(fuelCurrencies, contains('USD'));
    expect(find.text('USD 20.00'), findsOneWidget);

    await tester.tap(find.byTooltip('Change currency (USD)'));
    await finishAnimations();
    await tester.tap(find.text('Company currency'));
    await finishAnimations();
    expect(fuelCurrencies.last, isNull);
    await tester.tap(find.byTooltip('Back'));
    await finishAnimations();
    expect(find.text('TZS'), findsOneWidget);
  });

  testWidgets('executive pulse renders all sections', (tester) async {
    await _pump(tester, const ExecutiveTab(), [
      executiveProvider.overrideWith((ref) async => {
            'overall': 'attention',
            'scope': {'label': 'Group'},
            'headline': {'fleet': 120, 'onTrip': 80, 'ready': 90, 'workshopHold': 5, 'complianceHold': 3, 'sheqHold': 1, 'driverHold': 2, 'ictHold': 0},
            'attention': [
              {'key': 'borderDelays', 'label': 'Border delays', 'value': 4, 'severity': 'warning'},
              {'key': 'criticalExceptions', 'label': 'Critical exceptions', 'value': 1, 'severity': 'critical'},
            ],
            'modules': {
              'fleet': {'total': 120, 'onTrip': 80, 'ready': 90, 'delayed': 3, 'deliveriesToday': 7, 'borderDelays': 4, 'fuelExceptions': 1, 'readinessPercent': 75},
              'workshop': {'openJobs': 12, 'safetyCritical': 2, 'mtdCost': 45000000},
              'compliance': {'compliantPercent': 88, 'expiring': 6, 'expired': 2},
              'sheq': {'openCases': 9, 'criticalOpen': 1, 'overdueCapa': 3},
            },
            'finance': {'management': {'revenue': 900000000, 'directOperatingExpenses': 650000000, 'operatingResult': 250000000, 'marginPercent': 27.8, 'resultType': 'PROFIT', 'period': {'label': 'October 2026'}}},
            'companyComparison': [
              {'company': {'id': 'c1', 'shortName': 'SCL', 'brandPrimary': '#1D4ED8'}, 'healthScore': 64, 'activeTrips': 40, 'readinessPercent': 70, 'holds': 6},
              {'company': {'id': 'c2', 'shortName': 'SCT', 'brandPrimary': 'bad'}, 'healthScore': 88, 'activeTrips': 40, 'readinessPercent': 85, 'holds': 2},
            ],
          }),
      fleetStatusProvider.overrideWith((ref) async => fleetStatus),
    ]);
    await _expectText(tester, 'Fleet right now');
    await _expectText(tester, 'Active holds');
  });

  testWidgets('CFO dashboard renders chart and breakdown', (tester) async {
    final trend = [for (final m in ['May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct']) {'month': m, 'revenue': 800000000, 'cost': 600000000, 'result': 200000000}];
    await _pump(tester, const CfoTab(), [
      cfoProvider.overrideWith((ref) async => {
            'period': {'label': 'October 2026'},
            'fleet': {'activeTrips': 70, 'utilisationPercent': 81, 'delayedTrips': 3, 'atBorder': 6},
            'finance': {
              'mtd': {'revenue': 700000000, 'cost': 520000000, 'result': 180000000, 'marginPercent': 25.7, 'resultType': 'PROFIT', 'breakdown': [{'key': 'fuel', 'name': 'Fuel', 'value': 300000000}, {'key': 'workshop', 'name': 'Workshop & maintenance', 'value': 120000000}]},
              'previous': {'revenue': 650000000, 'cost': 540000000, 'result': 110000000},
              'ytd': {'revenue': 7000000000, 'result': 1500000000, 'marginPercent': 21.4},
              'perTruck': {'revenue': 5800000, 'cost': 4300000},
              'trend': trend,
            },
            'companies': [],
          }),
    ]);
    await _expectText(tester, 'Where the money goes');
  });

  testWidgets('SHEQ desk and observe render', (tester) async {
    await _pump(tester, const SheqDeskTab(), [
      sheqDeskProvider.overrideWith((ref) async => {
            'counts': {'myCases': 3, 'unassigned': 2, 'critical': 1, 'overdue': 1, 'myActions': 4, 'overdueActions': 1, 'inspectionsDue': 2},
            'critical': [{'id': 'r1', 'reportNumber': 'SR-1', 'categoryLabel': 'Spill', 'severity': 'CRITICAL', 'status': 'ASSIGNED', 'description': 'Diesel spill at yard', 'createdAt': _ago(5), 'slaResolveBy': _ago(1)}],
            'myCases': [], 'unassigned': [], 'overdue': [], 'inspections': [],
          }),
      sheqDashboardProvider.overrideWith((ref) async => {'kpis': {'nearMiss': 4, 'closureRate': 76}, 'trend': [for (final m in ['May', 'Jun', 'Jul']) {'month': m, 'incidents': 3, 'nearMisses': 5}]}),
      sheqObservationsProvider.overrideWith((ref) async => []),
    ]);
    await _expectText(tester, 'Diesel spill at yard');
  });

  testWidgets('SHEQ field work screens render', (tester) async {
    final inspection = {
      'id': 'i1', 'inspectionNumber': 'INSP-2026-000004', 'inspectionType': 'Workshop safety inspection', 'templateId': 'tpl1',
      'location': 'Main workshop bay 2', 'status': 'SCHEDULED', 'scheduledFor': _ago(30),
    };
    final done = {
      ...inspection, 'id': 'i2', 'status': 'COMPLETED', 'performedAt': _ago(3), 'score': 67, 'passCount': 2, 'failCount': 1, 'naCount': 1,
      'findings': [
        {'id': 'f1', 'itemText': 'Fire extinguisher charged and tagged', 'result': 'FAIL', 'severity': 'SERIOUS', 'comment': 'Gauge in the red zone'},
        {'id': 'f2', 'itemText': 'Emergency exits clear', 'result': 'PASS'},
        {'id': 'f3', 'itemText': 'Guard rails fitted on the inspection pit', 'result': 'FAIL', 'correctiveActionId': 'a1', 'serviceReportId': 'r9'},
        {'id': 'f4', 'itemText': 'Spill kit stocked', 'result': 'NOT_APPLICABLE'},
      ],
    };
    final templates = [
      {'id': 'tpl1', 'name': 'Workshop weekly', 'inspectionType': 'Workshop safety inspection', 'items': [
        {'id': '1', 'text': 'Fire extinguisher charged and tagged', 'requirePhoto': true},
        {'id': '2', 'text': 'Emergency exits clear'},
      ]},
    ];
    await _pump(tester, const ObservationsScreen(), [
      sheqObservationsProvider.overrideWith((ref) async => [
            {'id': 'o1', 'observationNumber': 'OBS-2026-000012', 'type': 'UNSAFE_CONDITION', 'severity': 'SERIOUS', 'status': 'OPEN', 'title': 'Oil on the workshop floor', 'description': 'Large patch by bay 3', 'location': 'Workshop', 'observedAt': _ago(4)},
            {'id': 'o2', 'observationNumber': 'OBS-2026-000013', 'type': 'SAFE_ACT', 'severity': 'MINOR', 'status': 'OPEN', 'title': 'Driver wore full PPE', 'description': 'Good example', 'relatedReportId': 'r1', 'observedAt': _ago(6)},
          ]),
    ]);
    await _expectText(tester, 'Large patch by bay 3');
    await _pump(tester, const SheqInspectionsScreen(), [sheqInspectionsProvider.overrideWith((ref) async => [inspection, done])]);
    expect(find.textContaining('Main workshop bay 2'), findsOneWidget);
    expect(find.text('New inspection'), findsOneWidget);
    await _pump(tester, const SheqInspectionDetailScreen(inspectionId: 'i2'), [sheqInspectionProvider('i2').overrideWith((ref) async => done)]);
    await _expectText(tester, 'Raise corrective action');
    await _pump(tester, InspectionRunScreen(inspection: inspection), [inspectionTemplatesProvider.overrideWith((ref) async => templates)]);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, 8000));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.text('Fail').first);
    await tester.pump(const Duration(milliseconds: 300));
    _check(tester);
    expect(find.text('Take photo'), findsWidgets);
    await _pump(tester, const ToolboxTalksScreen(), [
      toolboxTalksProvider.overrideWith((ref) async => [
            {'id': 't1', 'talkNumber': 'TT-2026-000003', 'topic': 'Safe use of wheel chocks on slopes', 'status': 'PLANNED', 'location': 'Yard', 'scheduledFor': _ago(1), '_count': {'attendance': 4}},
          ]),
    ]);
    await _expectText(tester, 'Safe use of wheel chocks on slopes');
    await _pump(tester, const ToolboxTalkScreen(talkId: 't1'), [
      toolboxTalkProvider('t1').overrideWith((ref) async => {
            'id': 't1', 'talkNumber': 'TT-2026-000003', 'topic': 'Safe use of wheel chocks on slopes', 'status': 'PLANNED', 'category': 'Vehicles', 'scheduledFor': _ago(1),
            'attendance': [{'id': 'x1', 'attendeeName': 'Juma Hassan', 'confirmedAt': _ago(1)}],
          }),
    ]);
    await _expectText(tester, 'Juma Hassan');
    final permit = {
      'id': 'p1', 'permitNumber': 'PTW-2026-000007', 'type': 'HOT_WORK', 'status': 'SHEQ_REVIEW', 'title': 'Welding on trailer chassis',
      'jobDescription': 'Repair cracked cross-member on trailer T 999 TRL', 'location': 'Workshop bay 1', 'gasTestRequired': true, 'isolationRequired': true,
      'validFrom': _ago(1), 'validTo': _now.add(const Duration(hours: 8)).toIso8601String(), 'ppeRequirements': ['Welding helmet', 'Leather gloves'],
      'signoffs': [{'id': 's1', 'type': 'REQUESTOR', 'decision': 'APPROVED', 'comment': 'Permit request created', 'signedAt': _ago(1)}],
    };
    await _pump(tester, const PermitsScreen(), [permitsProvider.overrideWith((ref) async => [permit])]);
    await _expectText(tester, 'Repair cracked cross-member on trailer T 999 TRL');
    await _pump(tester, const PermitScreen(permitId: 'p1'), [permitsProvider.overrideWith((ref) async => [permit])]);
    await _expectText(tester, 'Welding helmet, Leather gloves');
    await _pump(tester, const SheqActionsTab(initialFilter: 'VERIFY'), [
      sheqActionsProvider.overrideWith((ref) async => [
            {'id': 'a1', 'actionNumber': 'CA-2026-000021', 'reportId': 'r9', 'type': 'CORRECTIVE', 'status': 'PENDING_VERIFICATION', 'description': 'Fit guard rails on the inspection pit', 'priority': 'HIGH', 'completionPct': 100, 'dueDate': _ago(-48)},
          ]),
    ]);
    await tester.tap(find.text('Fit guard rails on the inspection pit'));
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 150));
    }
    _check(tester);
    expect(find.text('Effectiveness review / closure comment'), findsOneWidget);
    expect(find.text('Evidence photo'), findsOneWidget);
  });

  testWidgets('SHEQ oversight screens render', (tester) async {
    await _pump(tester, const SheqHubScreen(), [
      sheqManagementSummaryProvider.overrideWith((ref) async => {'capaOverdue': 3, 'incidentsMonth': 7, 'lostTimeMonth': 1, 'trainingExpired': 4, 'envOpen': 2, 'qualityOpen': 5}),
      sheqControlSummaryProvider.overrideWith((ref) async => {'unsafeObservationsOpen': 6, 'activePermits': 2, 'permitsExpiring7Days': 1, 'highRiskJsa': 2, 'coachingOverdue': 1}),
    ]);
    await _expectText(tester, 'Settings, governance, registers and board reports are managed on the web.');
    await _pump(tester, const RiskScreen(), [
      riskHeatMapProvider.overrideWith((ref) async => {
            'cells': [for (var l = 1; l <= 5; l++) for (var i = 1; i <= 5; i++) {'likelihood': l, 'impact': i, 'count': l == 4 && i == 5 ? 7 : 0, 'residualCount': l == 2 && i == 3 ? 6 : 0}],
            'totals': {'assessments': 9, 'high': 3, 'extreme': 1},
            'topRisks': [{'id': 'ra1', 'assessmentNumber': 'RA-2026-000002', 'title': 'Reversing trucks in a congested yard', 'effectiveRating': 'EXTREME', 'effectiveScore': 20}],
            'highJsaSteps': [{'jsaNumber': 'JSA-1', 'taskStep': 'Lift gearbox', 'hazard': 'Suspended load falling', 'rating': 'HIGH', 'score': 16}],
          }),
    ]);
    await _expectText(tester, 'Suspended load falling');
    // Counts land in their cells (axes only go to 5, so 7 and 6 can only be cells).
    expect(find.text('7'), findsOneWidget);
    expect(find.text('6'), findsOneWidget);
    // Each register tab of the risk screen.
    final risk = [
      riskAssessmentsProvider.overrideWith((ref) async => [
            {'id': 'ra1', 'assessmentNumber': 'RA-2026-000002', 'title': 'Reversing trucks in a congested yard', 'hazard': 'Pedestrian struck by a reversing truck', 'status': 'ACTIVE', 'likelihood': 4, 'impact': 5, 'initialScore': 20, 'initialRating': 'EXTREME', 'residualScore': 8, 'residualRating': 'MEDIUM', 'reviewDate': _ago(48), 'controls': [{'description': 'Banksman on duty', 'isImplemented': true}, {'description': 'Reversing alarms', 'isImplemented': false}]},
          ]),
      hazardsProvider.overrideWith((ref) async => [{'id': 'h1', 'name': 'Diesel storage tank', 'category': 'FIRE', 'description': 'Bulk diesel next to the workshop', 'riskScore': 15, 'isActive': true, 'nextReviewAt': _ago(24)}]),
      jsaProvider.overrideWith((ref) async => [
            {'id': 'j1', 'jsaNumber': 'JSA-2026-000004', 'title': 'Gearbox removal', 'taskDescription': 'Remove gearbox from a Scania R450', 'status': 'UNDER_REVIEW', 'overallInitialRating': 'HIGH', 'steps': [
              {'stepOrder': 1, 'taskStep': 'Support the gearbox on a jack', 'hazard': 'Suspended load falling', 'initialRating': 'HIGH', 'initialScore': 16, 'residualRating': 'MEDIUM', 'residualScore': 8, 'additionalControls': 'Use rated transmission jack'},
            ]},
          ]),
    ];
    await _pump(tester, const RiskScreen(), [riskHeatMapProvider.overrideWith((ref) async => {'cells': [], 'totals': {}}), ...risk]);
    for (final (tab, text) in [('Assessments', 'Pedestrian struck by a reversing truck'), ('Hazards', 'Bulk diesel next to the workshop'), ('JSA', 'Remove gearbox from a Scania R450')]) {
      // The pill row scrolls sideways; the test font is wider than real ones.
      final pills = find.descendant(of: find.byWidgetPredicate((w) => w is FilterPills), matching: find.byType(Scrollable));
      await tester.ensureVisible(pills.first);
      await tester.scrollUntilVisible(find.text(tab), 120, scrollable: pills.first);
      await tester.pump(const Duration(milliseconds: 300));
      await tester.tap(find.text(tab).first);
      for (var i = 0; i < 8; i++) {
        await tester.pump(const Duration(milliseconds: 150));
      }
      _check(tester);
      expect(find.text(text), findsOneWidget);
    }
    await tester.ensureVisible(find.text('Remove gearbox from a Scania R450'));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.text('Remove gearbox from a Scania R450'));
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 150));
    }
    _check(tester);
    expect(find.text('Send back to draft'), findsOneWidget); // GCEO is a SHEQ lead
    await _pump(tester, const FleetSafetyScreen(), [
      driverSafetyProvider.overrideWith((ref) async => [
            {'id': 'd1', 'name': 'Juma Hassan', 'phone': '+255700000000', 'licenceNumber': 'DL-445566', 'licenceExpiry': _ago(-240), 'opStatus': 'ON_TRIP', 'safetyScore': 54, 'riskRating': 'HIGH', 'violations': 4, 'openCases': 1, 'criticalPatrolFindings': 2},
          ]),
    ]);
    await _expectText(tester, 'Juma Hassan');
    await _pump(tester, const CoachingScreen(), [
      coachingProvider.overrideWith((ref) async => [
            {'id': 'c1', 'coachingNumber': 'COACH-2026-000002', 'title': 'Repeated harsh braking on the TanZam highway', 'status': 'AWAITING_VERIFICATION', 'reason': 'HARSH_BRAKING', 'severity': 'SERIOUS', 'dueDate': _ago(10), 'driver': {'name': 'Juma Hassan'}, 'vehicle': {'registrationNumber': 'T 123 ABC'}, 'driverCommitment': 'Keep a three-second gap'},
          ]),
    ]);
    await tester.ensureVisible(find.text('Repeated harsh braking on the TanZam highway'));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.text('Repeated harsh braking on the TanZam highway'));
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 150));
    }
    _check(tester);
    expect(find.text('Keep a three-second gap'), findsOneWidget);
    await _pump(tester, const EnvironmentScreen(), [
      environmentEventsProvider.overrideWith((ref) async => [
            {'id': 'e1', 'eventNumber': 'ENV-2026-000003', 'type': 'SPILL', 'status': 'CLEANUP_IN_PROGRESS', 'severity': 'SERIOUS', 'substance': 'Diesel', 'estimatedQuantity': '40', 'quantityUnit': 'L', 'environmentalImpact': 'Soil around the fuel bay', 'location': 'Fuel bay', 'occurredAt': _ago(20)},
          ]),
    ]);
    await _expectText(tester, 'Diesel · Soil around the fuel bay');
    await _pump(tester, const QualityScreen(), [
      qualityNcrsProvider.overrideWith((ref) async => [
            {'id': 'q1', 'ncrNumber': 'NCR-2026-000008', 'type': 'CARGO_DAMAGE', 'status': 'INVESTIGATING', 'severity': 'MODERATE', 'nonconformity': 'Copper cathodes delivered with strapping damage', 'clientName': 'Copper Co', 'dueDate': _ago(-72)},
          ]),
    ]);
    await tester.ensureVisible(find.text('Copper cathodes delivered with strapping damage'));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.text('Copper cathodes delivered with strapping damage'));
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 150));
    }
    _check(tester);
    expect(find.text('Disposition / verification note'), findsOneWidget);
  });

  testWidgets('workshop overview and jobs render', (tester) async {
    final queue = {
      'pending': [{'reportId': 'r1', 'report': {'id': 'r1', 'reportNumber': 'SR-9', 'severity': 'SERIOUS', 'description': 'Brake noise'}, 'vehicle': {'registrationNumber': 'T 555 XYZ'}}],
      'jobs': [
        {'id': 'j1', 'jobNumber': 'WJ-1', 'status': 'UNDER_REPAIR', 'safetyCritical': true, 'operationalImpact': 'GROUNDED', 'totalCost': '2500000', 'currency': 'TZS', 'vehicle': {'registrationNumber': 'T 123 ABC'}, 'description': 'Gearbox', 'updatedAt': _ago(3)},
        {'id': 'j2', 'jobNumber': 'WJ-2', 'status': 'WAITING_FOR_PARTS', 'description': 'Cooling fan'},
      ],
    };
    await _pump(tester, const WorkshopOverviewTab(), [
      workshopAnalyticsProvider.overrideWith((ref) async => {
            'kpis': {'openJobs': 14, 'mttrHours': 18.5, 'costThisMonth': 34000000},
            'alerts': {'safetyCriticalOpen': 2, 'waitingParts': 3, 'awaitingRelease': 1, 'grounded': 1},
            'maintenance': {'overdue': 2, 'dueSoon': 5},
            'byStatus': [{'status': 'UNDER_REPAIR', 'count': 6}, {'status': 'WAITING_FOR_PARTS', 'count': 3}],
            'topVehiclesByCost': [{'registrationNumber': 'T 123 ABC', 'totalCost': 9000000, 'jobs': 4}],
          }),
      workshopQueueProvider.overrideWith((ref) async => queue),
    ]);
    await _expectText(tester, 'Jobs by stage');
    tester.state<ScrollableState>(find.byType(Scrollable).first).position.jumpTo(0);
    await tester.pump(const Duration(seconds: 1));
    await tester.tap(find.widgetWithText(KpiTile, 'Waiting for parts'));
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    expect(find.textContaining('Cooling fan'), findsOneWidget);
    expect(find.textContaining('Gearbox'), findsNothing);

    await _pump(tester, const WorkshopJobsTab(), [workshopQueueProvider.overrideWith((ref) async => queue)]);
    await _expectText(tester, 'Brake noise');
  });

  testWidgets('CFO trend charts start at the latest month and scroll to older months', (tester) async {
    final monthLabel = DateFormat('MMM yy', 'en');
    await _pump(tester, const CfoTrendsTab(), [
      cfoAnalyticsProvider.overrideWith((ref, months) async => {
            'costLines': [{'key': 'fuel', 'name': 'Fuel'}, {'key': 'workshop', 'name': 'Workshop & maintenance'}],
            'series': [for (var i = 0; i < months; i++) {
              'label': monthLabel.format(DateTime(2027, 1 - months + i)),
              'revenue': 100 + i, 'cost': 80, 'marginPercent': 20 + i, 'trips': 30, 'fuel': 50, 'workshop': 30,
            }],
            'companies': [],
          }),
    ]);
    tester.view.physicalSize = const Size(880, 2340);
    await tester.pump();

    Future<void> checkMonths(Finder chart, int months) async {
      await tester.scrollUntilVisible(chart, 180, scrollable: find.byType(Scrollable).first);
      await tester.pump(const Duration(seconds: 2));
      await tester.pump();
      final labels = find.descendant(
        of: chart,
        matching: find.byWidgetPredicate((widget) => widget is Text && RegExp(r'^[A-Z][a-z]{2} \d{2}$').hasMatch(widget.data ?? '')),
      );
      expect(labels, findsNWidgets(months));
      final bounds = labels.evaluate().map((element) => tester.getRect(find.byWidget(element.widget))).toList()
        ..sort((a, b) => a.left.compareTo(b.left));
      expect(bounds.length, greaterThan(1));
      for (var i = 1; i < bounds.length; i++) {
        expect(bounds[i].left, greaterThan(bounds[i - 1].right));
      }

      final scroller = find.ancestor(of: chart, matching: find.byWidgetPredicate(
        (widget) => widget is Scrollable && widget.axisDirection == AxisDirection.left,
      ));
      final position = tester.state<ScrollableState>(scroller).position;
      final viewport = tester.getRect(scroller);
      final scrollbar = tester.widget<RawScrollbar>(find.ancestor(of: scroller, matching: find.byType(RawScrollbar)));
      final thumbTop = viewport.bottom - scrollbar.crossAxisMargin - scrollbar.thickness!;
      for (final label in bounds) {
        expect(thumbTop - label.bottom, greaterThanOrEqualTo(12));
      }
      final first = find.descendant(of: chart, matching: find.text(monthLabel.format(DateTime(2027, 1 - months))));
      final last = find.descendant(of: chart, matching: find.text('Dec 26'));
      expect(position.pixels, 0);
      expect(viewport.overlaps(tester.getRect(last)), isTrue);
      expect(viewport.overlaps(tester.getRect(first)), isFalse);

      await tester.drag(scroller, const Offset(180, 0));
      await tester.pump(const Duration(milliseconds: 400));
      expect(position.pixels, greaterThan(0));
      position.jumpTo(position.maxScrollExtent);
      await tester.pump();
      expect(viewport.overlaps(tester.getRect(first)), isTrue);
    }

    for (final months in [12, 24, 6]) {
      tester.state<ScrollableState>(find.byType(Scrollable).first).position.jumpTo(0);
      await tester.pump(const Duration(seconds: 1));
      final filter = find.text('$months months');
      final filters = find.descendant(of: find.byType(FilterPills<int>), matching: find.byType(Scrollable));
      await tester.scrollUntilVisible(filter, months == 6 ? -100 : 100, scrollable: filters);
      await tester.pump();
      await tester.tap(filter);
      await tester.pump();
      await tester.pump(const Duration(seconds: 1));

      final bars = find.byType(BarChart);
      await checkMonths(bars, months);
      expect(tester.widget<BarChart>(bars).data.barGroups, hasLength(months));
      final margin = find.byType(LineChart);
      await checkMonths(margin, months);
      expect(tester.widget<LineChart>(margin).data.lineBarsData.single.spots, hasLength(months));
    }
  });

  testWidgets('driver home renders journey and quick actions', (tester) async {
    final trip = {..._fleetRow['trip'] as Map<String, dynamic>, 'milestones': {'borderExitAt': null}, 'cargoMetrics': {'tatRunning': true, 'tatStartAt': _ago(30)}, 'overstay': {'configured': true, 'status': 'WARNING', 'needsExplanation': true}};
    await _pump(tester, const DriverHomeTab(), [
      driverHomeProvider.overrideWith((ref) async => DriverHome(
            rich: {'vehicle': _fleetRow['vehicle'], 'trailer': _fleetRow['trailer'], 'driver': _fleetRow['driver'], 'activeTrip': trip, 'readiness': _fleetRow['readiness']},
            workspace: {'coordinator': {'firstName': 'Neema', 'lastName': 'Ally', 'personalPhone': '+255711111111'}},
            pendingInspection: null,
          )),
    ]);
    await _expectText(tester, 'Report on the road');
  });

  testWidgets('issues tab, detail and report screens render', (tester) async {
    final issue = {
      'id': 'r1', 'reportNumber': 'SR-2026-000123', 'serviceArea': 'WORKSHOP', 'categoryLabel': 'Brakes', 'severity': 'SERIOUS', 'status': 'IN_PROGRESS',
      'description': 'Brake pedal feels soft on descent', 'createdAt': _ago(20), 'slaResolveBy': _ago(2), '_count': {'comments': 2},
    };
    await _pump(tester, const IssuesTab(), [
      myIssuesProvider.overrideWith((ref) async => [issue, {...issue, 'id': 'r2', 'status': 'RESOLVED', 'description': 'Old one'}]),
      teamIssuesProvider.overrideWith((ref, scope) async => [issue]),
    ]);
    await _expectText(tester, 'Brake pedal feels soft on descent');
    await _pump(tester, const IssueDetailScreen(issueId: 'r1'), [
      issueDetailProvider.overrideWith((ref, id) async => {
            ...issue,
            'canManage': true,
            'reporter': {'name': 'Juma Hassan'},
            'workflow': {
              'currentDepartment': 'WORKSHOP',
              'stages': [
                {'key': 'REPORTED', 'label': 'Reported', 'state': 'COMPLETE', 'at': _ago(20)},
                {'key': 'WORKING', 'label': 'Workshop working on it', 'state': 'CURRENT'},
                {'key': 'RESOLVED', 'label': 'Resolved', 'state': 'PENDING'},
              ],
              'timeline': [
                {'type': 'COMMENT', 'title': 'Comment', 'detail': 'Pads ordered', 'at': _ago(3), 'actor': {'name': 'Workshop'}},
                {'type': 'STATUS', 'title': 'Status changed to In Progress', 'at': _ago(10)},
              ],
            },
          }),
    ]);
    await _expectText(tester, 'Pads ordered');
    await _pump(tester, const ReportIssueScreen(), [
      issueCategoriesProvider.overrideWith((ref, area) async => [{'code': 'BRAKES', 'labelEn': 'Brakes'}]),
      reportableTrucksProvider.overrideWith((ref) async => []),
    ]);
    await _expectText(tester, 'What is it about?');
  });

  testWidgets('TC tasks, notes, road patrol home and inspection render', (tester) async {
    final offloading = {..._fleetRow, 'trip': {...(_fleetRow['trip'] as Map<String, dynamic>), 'status': 'OFFLOADING', 'fuel': {'allocatedLitres': 0, 'points': []}}};
    await _pump(tester, const TcTasksTab(), [
      myFleetProvider.overrideWith((ref) async => {'summary': {}, 'rows': [_fleetRow, offloading]}),
      overstayRecordsProvider.overrideWith((ref) async => {
            'detected': [{'tripId': 'tx', 'tripNumber': 'TRP-9', 'vehicleId': 'v9', 'truck': 'T 900 AAA', 'route': 'DSM-LUN', 'overstay': {'status': 'OVERSTAY', 'daysOverstay': 2}}],
            'records': [{'id': 'o1', 'truck': 'T 123 ABC', 'category': 'BORDER', 'reason': 'Customs queue', 'startedAt': _ago(30)}],
          }),
      approvalsProvider.overrideWith((ref) async => []),
      fleetIndexProvider.overrideWith((ref) async => FleetIndex(const [])),
    ]);
    await _expectText(tester, 'Needs a refuel plan');
    await _pump(tester, const NotesScreen(), [
      notesProvider.overrideWith((ref) async => [
            {'id': 'n1', 'type': 'NOTE', 'title': 'Call border agent', 'body': 'About T 123 ABC', 'isPinned': true, 'reminderAt': _ago(1)},
            {'id': 'n2', 'type': 'NOTE', 'title': 'Tyre supplier', 'isDone': true},
          ]),
    ]);
    await _expectText(tester, 'Call border agent');
    await _pump(tester, const PatrolHomeTab(), [
      patrolDashboardProvider.overrideWith((ref) async => {
            'summary': {'companyOnRoad': 40, 'inMyArea': 12, 'needsAttention': 3, 'emergencies': 1, 'inspectionsToday': 5, 'assistanceOpen': 2, 'followUps': 1},
            'shift': {'startedAt': _ago(3), 'metrics': {'inspections': 2, 'assistance': 1}},
            'priority': [{'id': 'v1', 'registrationNumber': 'T 123 ABC', 'operationalState': 'ON_TRIP', 'driver': {'name': 'Juma'}, 'trip': {'number': 'TRP-1', 'destination': 'Lubumbashi', 'status': 'IN_TRANSIT'}, 'holds': [{'type': 'TRIP_HOLD'}], 'openAssistance': 1, 'lastLocation': {'lat': -9.3, 'lng': 32.7, 'at': _ago(1)}}],
            'emergencies': [{'id': 'e1', 'status': 'NEW', 'vehicle': {'registrationNumber': 'T 555 XYZ'}, 'driver': {'name': 'Ali', 'phone': '+255700'}, 'description': 'Accident near Iringa'}],
            'assistance': [{'id': 'a1', 'reference': 'RPA-1', 'assistanceType': 'TYRE', 'status': 'REQUESTED', 'severity': 'SERIOUS', 'registrationNumber': 'T 123 ABC', 'createdAt': _ago(1)}],
            'assignments': [],
          }),
    ]);
    await _expectText(tester, 'Priority trucks');
    await _pump(tester, const InspectionScreen(vehicleId: 'v1', truck: 'T 123 ABC', hasTrailer: true), []);
    await _expectText(tester, 'Observations');
  });

  testWidgets('colour picker renders and applies a palette', (tester) async {
    await _pump(tester, const ColoursScreen(), []);
    await _expectText(tester, 'Primary colour');
  });

  testWidgets('compliance, ICT and brief list module screens render', (tester) async {
    final brief = morningBriefProvider.overrideWith((ref) async => {
          'documents30': [{'kind': 'INSURANCE', 'ownerType': 'VEHICLE', 'vehicle': {'registrationNumber': 'T 123 ABC'}, 'daysRemaining': 5, 'expiryDate': _ago(-120)}],
          'ictTracking': {'total': 4, 'healthy': 3, 'offlineItems': [{'registrationNumber': 'T 555 XYZ', 'lastTelemetryAt': _ago(30)}]},
          'borderDelays': [{'id': 't2', 'number': 'TRP-2', 'status': 'AT_BORDER', 'detail': 'Kasumbalesa 30h'}],
        });
    await _pump(tester, const ComplianceModuleScreen(data: {'compliantPercent': 92, 'compliant': 230, 'expiring': 6, 'expiringPercent': 2.4, 'expired': 2, 'assets': 250, 'documents30': 1}), [brief]);
    await _expectText(tester, 'Expiring within 30 days');
    await _pump(tester, const IctModuleScreen(data: {'openIssues': 3, 'trackingHealthy': 3, 'trackingTotal': 4, 'score': 81}), [brief]);
    await _expectText(tester, 'Offline trackers');
    await _pump(tester, const BriefListScreen(listKey: 'borderDelays', title: 'Border delays'), [brief]);
    await _expectText(tester, 'TRP-2');
  });

  testWidgets('tapping a Pulse module card opens its screen', (tester) async {
    await _pump(tester, const ExecutiveTab(), [
      executiveQuickProvider.overrideWith((ref) async => {}),
      executiveProvider.overrideWith((ref) async => {
            'overall': 'healthy',
            'headline': {'fleet': 10},
            'modules': {'compliance': {'compliantPercent': 100, 'expiring': 0, 'expired': 0}},
          }),
      morningBriefProvider.overrideWith((ref) async => {'documents30': []}),
    ]);
    await tester.scrollUntilVisible(find.text('Compliance'), 300, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Compliance'));
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 150));
    }
    expect(find.byType(ComplianceModuleScreen), findsOneWidget);
    await tester.pump(const Duration(seconds: 2));
  });

  // ── Bookings, shipments, border dates and driver tests ──────────────────
  final driverTest = {
    'id': 'dt1', 'number': 'DT-0001', 'driverId': 'd1', 'testDate': _ago(30), 'overallScore': 88, 'result': 'PASS', 'grade': 'B',
    'nextTestDue': _now.add(const Duration(days: 20)).toIso8601String(), 'location': 'Kurasini yard', 'vehicleReg': 'T123ABC', 'examinerName': 'Neema SHEQ',
    'recommendations': ['Reversing coaching: Use of mirrors on both sides'], 'remarks': 'Calm and careful',
    'driverSnapshot': {'name': 'Husein Kinero', 'driverCode': 'DRV-1', 'licenceNumber': '4007719037', 'truck': 'T123ABC', 'tcName': 'Asha Mwita'},
    'modules': [
      {'code': 'DRIVING', 'label': 'Driving', 'score': 88, 'passed': true, 'detail': {'minor': 6, 'serious': 0, 'dangerous': 0, 'maxMinor': 15, 'faulted': ['Use of mirrors', 'Signalling']}},
      {'code': 'REVERSING', 'label': 'Reversing', 'score': 70, 'passed': false, 'detail': {'minor': 0, 'serious': 2, 'dangerous': 0, 'maxMinor': 5, 'faulted': ['Use of mirrors on both sides']}},
      {'code': 'PARKING', 'label': 'Parking', 'score': 100, 'passed': true, 'detail': {'minor': 0, 'serious': 0, 'dangerous': 0, 'maxMinor': 5, 'faulted': []}},
      {'code': 'MANOEUVRING', 'label': 'Manoeuvring', 'score': 96, 'passed': true, 'detail': {'minor': 2, 'serious': 0, 'dangerous': 0, 'maxMinor': 5, 'faulted': ['Allowing for trailer cut-in (off-tracking)']}},
    ],
  };

  testWidgets('driver tests: swipe skill cards, results and one result', (tester) async {
    await _pump(tester, const DriverTestsScreen(), [
      driverTestsProvider.overrideWith((ref) async => {'rows': [driverTest, {...driverTest, 'id': 'dt2', 'result': 'FAIL', 'grade': 'F', 'overallScore': 52}], 'figures': {'tests': 2, 'passRate': 50, 'average': 70, 'dueRetest': 1}}),
    ]);
    expect(find.text('Husein Kinero'), findsWidgets);
    await _pump(tester, DriverTestResultScreen(test: driverTest), []);
    await _expectText(tester, 'Recommendations');
  });

  testWidgets('driver test wizard: the fault sheet and the review', (tester) async {
    await _pump(tester, const DriverTestWizard(driverId: 'd1'), [
      driverTestTemplateProvider.overrideWith((ref) async => [
        {'code': 'DRIVING', 'label': 'Driving', 'short': 'On-road driving', 'weight': 40, 'maxMinor': 15, 'items': [{'code': 'D1', 'label': 'Moving off safely'}, {'code': 'D2', 'label': 'Use of mirrors'}]},
        {'code': 'PARKING', 'label': 'Parking', 'short': 'Parking the truck', 'weight': 20, 'maxMinor': 5, 'items': [{'code': 'K1', 'label': 'Choosing a safe, legal place'}]},
      ]),
      testableDriversProvider.overrideWith((ref) async => [{'id': 'd1', 'name': 'Husein Kinero', 'licenceNumber': '4007719037', 'truck': 'T123ABC'}]),
    ]);
    await tester.tap(find.text('Next'));
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('Moving off safely'), findsOneWidget);
    await tester.tap(find.byIcon(Iconsax.add).first);
    await tester.pump();
    expect(find.text('1/15 driving · 0 serious · 0 dangerous'), findsOneWidget);
    await tester.tap(find.text('Next'));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.text('Next'));
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('Score and save'), findsOneWidget);
    _check(tester);
  });

  testWidgets('bookings dashboard renders booking cards', (tester) async {
    final booking = {
      'id': 'b1', 'number': 'BK-0001', 'status': 'ALLOCATED', 'horseReg': 'T168EQH', 'trailerReg': 'T610EQH', 'clientName': 'TEST', 'driverName': 'Selemani Nondo',
      'tcName': 'Asha Mwita', 'eta': _now.add(const Duration(days: 3)).toIso8601String(), 'tripId': 't1', 'tripNumber': 'SHP-202611-0003',
      'compliance': {'ready': false, 'blockers': [{'message': 'Insurance expired'}]},
    };
    await _pump(tester, const BookingsScreen(), [
      bookingsProvider.overrideWith((ref, status) async => {'rows': [booking, {...booking, 'id': 'b2', 'status': 'BOOKED', 'tripId': null, 'tripNumber': null, 'waitingFor': 'TRP-9'}], 'summary': {'active': 2, 'allocated': 1, 'freeNow': 0, 'freeThisWeek': 2, 'notReady': 1, 'clients': 1}}),
    ]);
    expect(find.text('Compliance not ready'), findsWidgets);
  });

  testWidgets('shipment panel and border dates on a booked truck', (tester) async {
    final trip = {'id': 't1', 'tripKind': 'CARGO_MOVEMENT', 'status': 'ALLOCATED', 'shipmentNumber': 'SHP-202611-0003', 'referenceNumber': null, 'loadingLocationId': null};
    await _pump(tester, Scaffold(body: ListView(children: [
      ShipmentPanel(trip: trip, onChanged: () async {}),
      const TripDatesCard(tripId: 't1'),
    ])), [
      tripTimelineProvider.overrideWith((ref, id) async => {
        'canRecord': true,
        'route': {'borders': [{'borderIn': 'Tunduma', 'borderOut': 'Nakonde'}]},
        'milestones': [
          {'key': 'LOADING_END', 'label': 'Loaded', 'at': _ago(40)},
          {'key': 'BORDER_IN', 'label': 'Border in · Tunduma', 'border': 1, 'at': null},
          {'key': 'BORDER_OUT', 'label': 'Border out · Nakonde', 'border': 1, 'at': null},
        ],
      }),
    ]);
    expect(find.text('Temporary'), findsOneWidget);
    expect(find.textContaining('Booked truck'), findsOneWidget);
    await _expectText(tester, 'Border in · Tunduma');
  });
}
