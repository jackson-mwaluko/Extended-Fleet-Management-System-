import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/json.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/features/ops/trip_control.dart';
import 'package:fleetops_mobile/features/ops/trip_control_centre_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

Session _as(String role) => Session(ApiClient(TokenStore()))..user = {'role': role, 'permissions': <String>['fleet.trip.view']};

const _requirements = {
  'summary': {'health': 'CRITICAL', 'readinessPct': 30, 'criticalCount': 1},
  'requirements': [
    {'code': 'EXPENSE_PLAN', 'label': 'Trip expenses planned', 'department': 'FLEET', 'status': 'MISSING_INFORMATION', 'severity': 'HIGH', 'open': true,
      'detail': 'No expenses planned.', 'action': {'label': 'Fill from the route', 'kind': 'planFromRoute'}},
    {'code': 'RATE', 'label': 'Transport rate', 'department': 'FINANCE', 'status': 'PENDING_APPROVAL', 'severity': 'CRITICAL', 'open': true,
      'detail': 'Typed on the trip, waiting for Finance.', 'action': {'label': 'Approve the trip rate', 'kind': 'approveTripRate'}},
  ],
};

Widget _card(Session session, {Json? profit}) => ProviderScope(
      overrides: [
        sessionProvider.overrideWithValue(session),
        stringsProvider.overrideWithValue(Strings.empty),
        tripControlProvider('t1').overrideWith((ref) async => _requirements),
        tripProfitProvider('t1').overrideWith((ref) async => profit ?? <String, dynamic>{}),
      ],
      child: const MaterialApp(
        home: Scaffold(body: SingleChildScrollView(child: Column(children: [TripControlCard(tripId: 't1'), TripProfitCard(tripId: 't1')]))),
      ),
    );

void main() {
  test('in-app actions: fill from the route for anyone, rate approval only for Finance approvers', () {
    final plan = (_requirements['requirements'] as List)[0] as Json;
    final rate = (_requirements['requirements'] as List)[1] as Json;
    expect(controlAction(plan, 't1', 'TRANSPORT_MANAGER')?.$2, '/fleet/trips/t1/plan-from-route');
    expect(controlAction(rate, 't1', 'TRANSPORT_MANAGER'), isNull);
    expect(controlAction(rate, 't1', 'FINANCE_MANAGER')?.$2, '/fleet/trips/t1/rate/approve');
    expect(controlAction(rate, 't1', 'GCFO'), isNotNull);
    expect(controlAction({'code': 'POD'}, 't1', 'SUPER_ADMIN'), isNull);
  });

  testWidgets('an operations manager can fill expenses from the route but not approve the rate', (tester) async {
    await tester.pumpWidget(_card(_as('TRANSPORT_MANAGER')));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(FilledButton, 'Fill from the route'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Approve the trip rate'), findsNothing);
  });

  testWidgets('the Finance Manager sees the approve button and the trip profit', (tester) async {
    await tester.pumpWidget(_card(_as('FINANCE_MANAGER'), profit: {
      'currency': 'TZS', 'revenue': 10000, 'revenueSource': 'RATE', 'totalCost': 50000, 'contribution': -40000, 'marginPct': -400,
      'baseline': {'contribution': 5000}, 'vsBaseline': {'totalCost': 45000, 'contribution': -45000},
      'provisional': true, 'provisionalReasons': ['Revenue is estimated: the trip is not invoiced yet'],
    }));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(FilledButton, 'Approve the trip rate'), findsOneWidget);
    expect(find.text('Trip profit'), findsOneWidget);
    expect(find.text('Provisional'), findsOneWidget);
    expect(find.text('TZS -40,000'), findsOneWidget);
    expect(find.textContaining('-400% margin'), findsOneWidget);
    expect(find.text('Revenue is estimated: the trip is not invoiced yet'), findsOneWidget);
    expect(find.textContaining('Plan when the truck left'), findsOneWidget);
  });

  testWidgets('drivers never see the trip profit', (tester) async {
    await tester.pumpWidget(_card(_as('DRIVER'), profit: {'currency': 'TZS', 'revenue': 1, 'totalCost': 1, 'contribution': 0}));
    await tester.pumpAndSettle();
    expect(find.text('Trip profit'), findsNothing);
  });

  test('the centre is for managers and Finance', () {
    expect(canSeeTripControlCentre('DRIVER'), isFalse);
    expect(canSeeTripControlCentre('TRANSPORT_COORDINATOR'), isFalse);
    expect(canSeeTripControlCentre('OPERATIONS_MANAGER'), isTrue);
    expect(canSeeTripControlCentre('GCFO'), isTrue);
    expect(moneyMap({'TZS': 40000, 'USD': 0}), 'TZS 40,000');
    expect(moneyMap({}), isNull);
  });

  testWidgets('the Trip Control Centre shows department queues and loss-making trips', (tester) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 2.5;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(ProviderScope(
      overrides: [
        sessionProvider.overrideWithValue(_as('GCFO')),
        stringsProvider.overrideWithValue(Strings.empty),
        tripControlCentreProvider.overrideWith((ref) async => {
              'totals': {
                'trips': 2, 'health': {'CRITICAL': 1, 'AT_RISK': 1}, 'blockedDeparture': 1, 'deliveredNotInvoiced': 1, 'lossTrips': 1,
                'losses': {'TZS': 40000}, 'unbilled': {'TZS': 900000}, 'owed': {}, 'openActions': 1, 'overdueActions': 1, 'escalatedActions': 1, 'pendingExceptions': 0,
              },
              'queues': [
                {'department': 'FLEET', 'label': 'Operations', 'open': 0, 'overdue': 0, 'escalated': 0, 'oldestDays': 0, 'items': []},
                {'department': 'FINANCE', 'label': 'Finance', 'open': 1, 'overdue': 1, 'escalated': 1, 'oldestDays': 3, 'items': [
                  {'id': 'a1', 'code': 'INVOICE', 'title': 'Invoice TRP-0001', 'priority': 'HIGH', 'overdue': true, 'escalationLevel': 2, 'ageDays': 3,
                    'amount': 900000, 'currency': 'TZS', 'trip': {'id': 't1', 'number': 'TRP-0001', 'truck': 'T 123 ABC'}},
                ]},
              ],
              'trips': [
                {'id': 't1', 'number': 'TRP-0001', 'truck': 'T 123 ABC', 'status': 'DELIVERED', 'health': 'CRITICAL', 'openCount': 2,
                  'loss': {'amount': 40000, 'currency': 'TZS', 'detail': 'loss of TZS 40,000 (-400% margin)'}},
                {'id': 't2', 'number': 'TRP-0002', 'status': 'LOADED', 'health': 'AT_RISK', 'openCount': 1, 'blockedDeparture': true,
                  'top': {'label': 'Fuel issued', 'detail': 'Loaded with no fuel issued.'}},
              ],
            }),
      ],
      child: const MaterialApp(home: TripControlCentreScreen()),
    ));
    await tester.pumpAndSettle();
    expect(find.text('Invoice TRP-0001'), findsOneWidget);
    expect(find.text('Escalated to management'), findsOneWidget);
    expect(find.text('TZS 900,000'), findsWidgets);

    await tester.tap(find.text('Making a loss').last);
    await tester.pumpAndSettle();
    expect(find.text('loss of TZS 40,000 (-400% margin)'), findsOneWidget);
    expect(find.text('Invoice TRP-0001'), findsNothing);

    await tester.tap(find.text('Cannot depart').last);
    await tester.pumpAndSettle();
    expect(find.text('Fuel issued: Loaded with no fuel issued.'), findsOneWidget);
  });
}
