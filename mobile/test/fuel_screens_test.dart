import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/core/sync.dart';
import 'package:fleetops_mobile/features/fuel/fuel_boards.dart';
import 'package:fleetops_mobile/features/fuel/fuel_data.dart';
import 'package:fleetops_mobile/features/fuel/fuel_loss.dart';
import 'package:fleetops_mobile/features/fuel/fuel_stations.dart';
import 'package:fleetops_mobile/features/notifications/notifications.dart';
import 'package:fleetops_mobile/features/shell/role_home.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

final _now = DateTime.now().toUtc();
String _ago(int hours) => _now.subtract(Duration(hours: hours)).toIso8601String();

Session _sessionFor(String role, List<String> fleet) => Session(ApiClient(TokenStore()))
  ..user = {'role': role, 'firstName': 'Neema', 'lastName': 'Said', 'fleetPermissions': fleet, 'permissions': <String>[]};

const _manager = ['fleet.fuel.view', 'fleet.fuel.prep', 'fleet.fuel.issue', 'fleet.fuel.station.manage', 'fleet.fuel.price.manage', 'fleet.fuel.loss.open', 'fleet.fuel.loss.decide', 'fleet.fuel.settings'];

final _case = {
  'id': 'c1', 'number': 'FLR-2026-0001', 'status': 'CONFIRMED', 'detectedBy': 'AUTO_TRIP_CLOSE', 'readingMissing': true,
  'driverName': 'Juma Ali', 'horseReg': 'T100ABC', 'trailerReg': 'T200ABC', 'tripNumber': 'TR-9', 'routeName': 'DAR → LUN', 'operation': 'TRANSIT',
  'tripStart': _ago(200), 'tripEnd': _ago(10), 'actualKm': 2000, 'kmSource': 'ODOMETER', 'issuedLitres': '900', 'allocatedLitres': '800',
  'tankStartLitres': '100', 'tankEndLitres': '50', 'usedLitres': '950', 'expectedLitres': '800', 'expectedLPer100': '40', 'actualLPer100': '47.5',
  'toleranceLitres': '40', 'excessLitres': '110', 'overRatio': '1.19', 'pricePerLitre': '3000', 'excessAmount': '330000', 'currency': 'TZS',
  'cause': 'OVER_CONSUMPTION', 'calculation': {'tolerancePercent': 5}, 'driverExplanation': 'Waited at the border with the engine on',
  'createdAt': _ago(5), 'balance': null,
  'transactions': [{'id': 't1', 'filledAt': _ago(150), 'stationName': 'Puma Morogoro', 'litres': '500', 'amount': '1500000', 'currency': 'TZS'}],
  'recoveries': [],
  'events': [{'id': 'e1', 'action': 'CONFIRM', 'fromStatus': 'DRIVER_NOTIFIED', 'toStatus': 'CONFIRMED', 'createdAt': _ago(4), 'userName': 'Neema Said'}],
};

Future<void> _pump(WidgetTester tester, Session session, Widget child, List overrides) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 2.75;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(ProviderScope(
    key: UniqueKey(),
    overrides: [
      sessionProvider.overrideWithValue(session),
      stringsProvider.overrideWithValue(Strings.empty),
      notificationsProvider.overrideWith((ref) async => []),
      syncProvider.overrideWithValue(SyncService(session.api, null)),
      ...overrides,
    ],
    child: MaterialApp(theme: ThemeData(useMaterial3: true), home: child),
  ));
  for (var i = 0; i < 20; i++) {
    await tester.pump(const Duration(milliseconds: 150));
  }
  _check(tester);
  final scrollable = find.byType(Scrollable).first;
  for (var i = 0; i < 8; i++) {
    await tester.drag(scrollable, const Offset(0, -500), warnIfMissed: false);
    await tester.pump(const Duration(milliseconds: 200));
    _check(tester);
  }
  // Back to the top without a pull-to-refresh (which would call the server).
  tester.state<ScrollableState>(scrollable).position.jumpTo(0);
  await _settle(tester);
}

/// Lets entrance animations finish (the hero glow repeats, so never pumpAndSettle).
Future<void> _settle(WidgetTester tester) async {
  await tester.pump(const Duration(seconds: 2));
  await tester.pump(const Duration(seconds: 1));
}

void _check(WidgetTester tester) {
  final error = tester.takeException();
  if (error != null) fail(error is FlutterError ? error.toStringDeep() : '$error');
}

void main() {
  setUpAll(initializeDateFormatting);

  test('fuel officers and managers get the fuel tabs; HR and drivers do not', () {
    expect(personaFor(_sessionFor('FUEL_MANAGER', _manager)), Persona.fuel);
    expect(personaFor(_sessionFor('FUEL_OFFICER', ['fleet.fuel.view', 'fleet.fuel.prep'])), Persona.fuel);
    expect(personaFor(_sessionFor('EMPLOYEE', ['fleet.fuel.prep'])), Persona.fuel);
    expect(personaFor(_sessionFor('HR_MANAGER', ['fleet.fuel.recovery.manage'])), Persona.general);
    expect(personaFor(_sessionFor('OPERATIONS_MANAGER', ['fleet.fuel.view', 'fleet.fuel.loss.approve'])), Persona.opsManager);
    expect(_sessionFor('HR_MANAGER', ['fleet.fuel.recovery.manage']).fuelAny, isTrue);
  });

  test('loss case steps follow the status and the user\'s access', () {
    final manager = _sessionFor('FUEL_MANAGER', _manager);
    expect(lossSteps({'status': 'CONFIRMED'}, manager, isTripDriver: false).map((s) => s.$1), containsAll(['SEND_TO_HR', 'WAIVE', 'TO_WORKSHOP']));
    expect(lossSteps({'status': 'CONFIRMED'}, manager, isTripDriver: false).map((s) => s.$1), isNot(contains('APPROVE')));
    final om = _sessionFor('OPERATIONS_MANAGER', ['fleet.fuel.view', 'fleet.fuel.loss.approve']);
    expect(lossSteps({'status': 'CONFIRMED'}, om, isTripDriver: false).map((s) => s.$1), ['APPROVE']);
    expect(lossSteps({'status': 'CONFIRMED', 'approvedAt': _ago(1)}, om, isTripDriver: false), isEmpty);
    final driver = _sessionFor('DRIVER', ['fleet.fuel.loss.explain']);
    expect(lossSteps({'status': 'DRIVER_NOTIFIED'}, driver, isTripDriver: true).map((s) => s.$1), ['EXPLAIN']);
    expect(lossSteps({'status': 'CONFIRMED'}, driver, isTripDriver: true), isEmpty);
    final hr = _sessionFor('HR_MANAGER', ['fleet.fuel.recovery.manage']);
    expect(lossSteps({'status': 'READY_FOR_HR'}, hr, isTripDriver: false).map((s) => s.$1), ['HR_ACCEPT', 'HR_RETURN', 'WRITE_OFF']);
    expect(lossSteps({'status': 'RECOVERING'}, hr, isTripDriver: false).map((s) => s.$1), ['RECOVERY', 'WRITE_OFF']);
  });

  testWidgets('fuel home shows the month, trend, routes, recent requests and quick actions', (tester) async {
    final semantics = tester.ensureSemantics();
    final asked = <int>[];
    Map<String, dynamic> dash(int days) => {
          'currency': 'USD',
          'month': {'litres': 45320, 'cost': 89540, 'fills': 120, 'unconverted': {'ZMW': 125000}},
          'previous': {'litres': 42674, 'cost': 85500, 'fills': 110, 'unconverted': {}},
          'trucks': {'fuelled': 128, 'active': 134, 'pct': 95.52},
          'requests': {'open': 7, 'requested': 4, 'approved': 3, 'raised': 7, 'raisedBefore': 11},
          'trend': {'days': days, 'points': [for (var i = 0; i < days; i++) {'date': _now.subtract(Duration(days: days - 1 - i)).toIso8601String().substring(0, 10), 'litres': 1000 + i * 10}]},
          'byRoute': [{'key': 'r1', 'name': 'Dar es Salaam – Dodoma', 'litres': 14500, 'pct': 32}, {'key': 'other', 'name': 'Other routes', 'litres': 5438, 'pct': 12}, {'key': 'none', 'name': 'No route recorded', 'litres': 900, 'pct': 2}],
          'recent': [{'id': 'q1', 'trip': 'TR-1482', 'truck': 'T945DMT', 'driver': 'A. Mrema', 'route': 'DSM – Dodoma', 'litres': 500, 'status': 'APPROVED', 'isEmergency': false, 'createdAt': _ago(3)}],
        };
    await _pump(tester, _sessionFor('FUEL_MANAGER', _manager), const FuelHomeTab(), [
      fuelDashboardProvider.overrideWith((ref, key) async {
        asked.add(key.$1);
        return dash(key.$1);
      }),
      fuelOverviewProvider.overrideWith((ref) async => {
            'prep': {'toPrepare': 4, 'litresToIssue': 3600},
            'loadedNoFuel': {'noFuel': 2, 'red': 1, 'amber': 1, 'stale': 3},
            'loss': {'openCount': 5, 'openLitres': 620, 'readyForHrCount': 1},
            'creditAlerts': [{'id': 's1', 'name': 'Puma Morogoro', 'creditUsedPct': 92, 'creditAlert': 'NEAR', 'creditAvailable': 800000, 'currency': 'TZS'}],
            'lowDepots': [{'id': 'd1', 'name': 'Kurasini yard', 'balanceL': 2000, 'capacityL': 20000}],
          }),
      fuelPrepProvider.overrideWith((ref) async => {'rows': [], 'counts': {}}),
    ]);
    expect(find.text('Total fuel (this month)'), findsOneWidget);
    expect(find.text('↑ +6.2% vs last month'), findsOneWidget);
    expect(find.text('USD 89,540.00'), findsOneWidget);
    expect(find.text('↑ +4.7% vs last month'), findsOneWidget); // cost
    expect(find.text('of 134 active trucks · 96%'), findsOneWidget);
    expect(find.text('↓ -36.4% vs last month'), findsOneWidget); // requests
    expect(find.textContaining('Not included in the cost'), findsOneWidget);
    // The list builds lazily: scroll to each part before looking at it.
    Future<void> seen(Finder f) async {
      await tester.scrollUntilVisible(f, 150, scrollable: find.byType(Scrollable).first);
      expect(f, findsOneWidget);
    }

    for (final text in ['2 loaded with no fuel · 1 red', '3 trucks with no fuel update', '5 open fuel loss cases · 620 L', '1 loss cases ready for HR']) {
      await seen(find.text(text));
    }
    await seen(find.textContaining('Puma Morogoro: 92%'));
    await seen(find.textContaining('Kurasini yard'));
    await seen(find.text('Dar es Salaam – Dodoma'));
    await seen(find.text('No route recorded'));
    await seen(find.text('A. Mrema'));
    expect(find.text('T945'), findsOneWidget); // the plate block: T945 over DMT
    expect(find.text('DMT'), findsOneWidget);
    expect(find.text('Approved'), findsOneWidget);
    tester.state<ScrollableState>(find.byType(Scrollable).first).position.jumpTo(0);
    await _settle(tester);

    // Only the trend card asks for another period.
    await tester.scrollUntilVisible(find.text('Last 7 days'), 200, scrollable: find.byType(Scrollable).first);
    await tester.ensureVisible(find.text('Last 7 days'));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.text('Last 7 days'));
    await _settle(tester);
    expect(asked, containsAll([30, 7]));

    await tester.scrollUntilVisible(find.bySemanticsLabel('Stations'), 200, scrollable: find.byType(Scrollable).first);
    for (final label in ['Fuel prep', 'Loaded, no fuel', 'On route', 'Route fuel', 'Loss & recovery']) {
      expect(find.bySemanticsLabel(label), findsOneWidget);
    }
    await tester.ensureVisible(find.bySemanticsLabel('Fuel prep'));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.bySemanticsLabel('Fuel prep'));
    await _settle(tester);
    expect(find.byType(FuelPrepScreen), findsOneWidget);
    semantics.dispose();
  });

  testWidgets('fuel prep lists trucks and opens one', (tester) async {
    final row = {
      'kind': 'TRIP', 'id': 't1', 'tripId': 't1', 'number': 'TR-9', 'status': 'LOADING', 'fuelStatus': 'TO_PREPARE', 'horseReg': 'T100ABC', 'driverName': 'Juma Ali',
      'routeName': 'DAR → LUN', 'when': _ago(-6), 'distanceKm': 1900, 'litresPer100Km': 40, 'plannedLitres': 836, 'issuedLitres': 0, 'litresToIssue': 836,
      'tankCapacity': 1000, 'suggestedStation': {'id': 's1', 'name': 'Puma Morogoro', 'term': 'CREDIT'}, 'pricePerLitre': 3000, 'currency': 'TZS', 'estimatedCost': 2508000,
      'prep': null, 'flags': ['EXCEEDS_TANK'],
    };
    await _pump(tester, _sessionFor('FUEL_OFFICER', ['fleet.fuel.view', 'fleet.fuel.prep']), const FuelPrepScreen(), [
      fuelPrepProvider.overrideWith((ref) async => {'rows': [row, {...row, 'id': 'b1', 'kind': 'BOOKING', 'tripId': null, 'bookingId': 'b1', 'number': 'BK-1', 'fuelStatus': 'PREPARED', 'prep': {'id': 'p1', 'status': 'PREPARED', 'method': 'DEPOT', 'litresToIssue': 500}}], 'counts': {'toPrepare': 1, 'prepared': 1, 'issued': 0, 'litresToIssue': 1336}}),
    ]);
    await tester.tap(find.text('T100ABC · TR-9'));
    await _settle(tester);
    expect(find.text('Prepare fuel'), findsOneWidget);
  });

  testWidgets('loaded with no fuel and on-route boards render', (tester) async {
    await _pump(tester, _sessionFor('FUEL_OFFICER', ['fleet.fuel.view']), const LoadedNoFuelScreen(), [
      loadedNoFuelProvider.overrideWith((ref) async => {
            'noFuel': [{'tripId': 't1', 'number': 'TR-1', 'horseReg': 'T1ABC', 'driverName': 'Ali', 'routeName': 'DSM → LUN', 'hoursSinceLoaded': 14.5, 'level': 'RED', 'pendingRequest': {'id': 'r1'}}],
            'stale': [],
            'thresholds': {'amberHours': 4, 'redHours': 12, 'noUpdateHours': 24},
          }),
    ]);
    expect(find.text('T1ABC · TR-1'), findsOneWidget);

    final stop = {'id': 'p1', 'sequence': 1, 'locationName': 'Morogoro', 'expectedLitres': 300, 'pricePerLitre': 3000, 'currency': 'TZS', 'expectedCost': 900000, 'done': false,
      'station': {'id': 's1', 'name': 'Puma Morogoro', 'defaultTerm': 'CREDIT', 'terms': ['CREDIT', 'CASH'], 'creditAlert': 'NEAR', 'contacts': [{'name': 'Mussa', 'phone': '+255700000001'}]}};
    await _pump(tester, _sessionFor('FUEL_OFFICER', ['fleet.fuel.view']), const OnRouteScreen(), [
      onRouteProvider.overrideWith((ref) async => {
            'rows': [{'tripId': 't2', 'number': 'TR-2', 'horseReg': 'T2ABC', 'driverName': 'Hamisi', 'routeName': 'DSM → LUN', 'issuedLitres': 400, 'allocatedLitres': 1200, 'tankLitres': 250, 'stops': [stop], 'nextStop': stop, 'stopsDone': 0, 'offPlan': [], 'planSource': 'ROUTE'}],
            'counts': {'trips': 1, 'creditStops': 1, 'offPlanFills': 0, 'noPlan': 0},
          }),
    ]);
    expect(find.text('T2ABC · TR-2'), findsOneWidget);
    expect(find.text('Credit'), findsWidgets);
  });

  testWidgets('stations list shows credit and opens a station', (tester) async {
    await _pump(tester, _sessionFor('FUEL_MANAGER', _manager), const StationsScreen(), [
      fuelStationsProvider.overrideWith((ref) async => [
            {'id': 's1', 'name': 'Puma Morogoro', 'brand': 'Puma', 'region': 'Morogoro', 'country': 'TZ', 'paymentTerms': ['CREDIT', 'CASH'], 'defaultPaymentTerm': 'CREDIT', 'currency': 'TZS',
              'creditLimit': 10000000, 'creditUsed': 9200000, 'creditAvailable': 800000, 'creditUsedPct': 92, 'creditAlert': 'NEAR', 'creditDays': 30, 'unreconciledFills': 4, 'fuelTypes': ['DIESEL'],
              'contacts': [{'name': 'Mussa', 'phone': '+255700000001', 'role': 'Manager'}], 'currentPrice': {'pricePerLitre': 3000, 'currency': 'TZS', 'previousPrice': 2950, 'changePct': 1.69}, 'routes': [{'id': 'r1', 'name': 'DSM → LUN'}]},
            {'id': 's2', 'name': 'Lake Oil Tunduma', 'paymentTerms': ['CASH'], 'defaultPaymentTerm': 'CASH', 'currency': 'TZS', 'creditLimit': null, 'currentPrice': null, 'routes': []},
          ]),
    ]);
    await tester.tap(find.text('Puma Morogoro'));
    await _settle(tester);
    expect(find.text('New price'), findsOneWidget);
    expect(find.text('Mussa'), findsOneWidget);
  });

  testWidgets('a loss case shows its figures and the manager can send it to HR', (tester) async {
    await _pump(tester, _sessionFor('FUEL_MANAGER', _manager), const LossCaseScreen(id: 'c1'), [
      lossCaseProvider.overrideWith((ref, id) async => _case),
    ]);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, 8000));
    await _settle(tester);
    expect(find.text('Send for recovery'), findsOneWidget);
    expect(find.textContaining('tank reading'), findsOneWidget);
  });

  testWidgets('loss case list and the HR schedule render', (tester) async {
    await _pump(tester, _sessionFor('HR_MANAGER', ['fleet.fuel.recovery.manage']), const LossCasesScreen(), [
      lossCasesProvider.overrideWith((ref, status) async => {'rows': [_case], 'counts': [{'status': 'CONFIRMED', 'count': 1}]}),
    ]);
    expect(find.text('Juma Ali · T100ABC'), findsOneWidget);
    await _pump(tester, _sessionFor('HR_MANAGER', ['fleet.fuel.recovery.manage']), const HrScheduleScreen(), [
      hrScheduleProvider.overrideWith((ref, period) async => [
            {'caseId': 'c1', 'number': 'FLR-2026-0001', 'driverName': 'Juma Ali', 'horseReg': 'T100ABC', 'recoveryAmount': 330000, 'monthlyAmount': 110000, 'balance': 220000, 'dueThisMonth': 110000, 'currency': 'TZS'},
          ]),
    ]);
    expect(find.text('Juma Ali'), findsOneWidget);
  });
}
