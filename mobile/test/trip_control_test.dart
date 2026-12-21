import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/features/ops/trip_control.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('the trip control card lists what the trip still owes, worst first', (tester) async {
    final session = Session(ApiClient(TokenStore()))..user = {'role': 'TRANSPORT_MANAGER', 'permissions': <String>[]};
    await tester.pumpWidget(ProviderScope(
      overrides: [
        sessionProvider.overrideWithValue(session),
        stringsProvider.overrideWithValue(Strings.empty),
        tripControlProvider('t2').overrideWith((ref) async => {
              'summary': {'health': 'CRITICAL', 'readinessPct': 40, 'criticalCount': 1, 'fuel': 'PLANNED', 'expense': 'PENDING_APPROVAL', 'billing': 'RATE_MISSING', 'financial': 'OPEN'},
              'requirements': [
                {'code': 'MILEAGE_OUT', 'label': 'Driver mileage (outbound)', 'department': 'TREASURY', 'status': 'AWAITING_PAYMENT', 'severity': 'HIGH', 'open': true, 'amount': 300000, 'currency': 'TZS', 'detail': 'Unpaid at offloading.'},
                {'code': 'RATE', 'label': 'Transport rate', 'department': 'COMMERCIAL', 'status': 'MISSING_INFORMATION', 'severity': 'CRITICAL', 'open': true, 'detail': 'No approved customer rate.'},
                {'code': 'FUEL_PLAN', 'label': 'Fuel plan', 'department': 'FUEL', 'status': 'COMPLETED', 'open': false},
              ],
            }),
      ],
      child: const MaterialApp(home: Scaffold(body: SingleChildScrollView(child: TripControlCard(tripId: 't2')))),
    ));
    await tester.pumpAndSettle();
    expect(find.text('Trip control'), findsOneWidget);
    expect(find.text('Critical'), findsOneWidget);
    expect(find.text('2 open items · 1 critical'), findsOneWidget);
    expect(find.text('Billing: Rate missing'), findsOneWidget);
    expect(find.text('Awaiting payment'), findsOneWidget);
    expect(find.text('TZS 300,000'), findsOneWidget);
    expect(find.text('Fuel plan'), findsNothing);
    final rate = tester.getTopLeft(find.text('Transport rate')).dy;
    final mileage = tester.getTopLeft(find.text('Driver mileage (outbound)')).dy;
    expect(rate, lessThan(mileage));
  });

  testWidgets('a loaded trip shows what blocks departure and an approved exception', (tester) async {
    final session = Session(ApiClient(TokenStore()))..user = {'role': 'TRANSPORT_MANAGER', 'permissions': <String>[]};
    await tester.pumpWidget(ProviderScope(
      overrides: [
        sessionProvider.overrideWithValue(session),
        stringsProvider.overrideWithValue(Strings.empty),
        tripControlProvider('t3').overrideWith((ref) async => {
              'summary': {'health': 'AT_RISK', 'readinessPct': 50},
              'requirements': [
                {'code': 'FUEL_SOURCE', 'label': 'Fuel issued', 'department': 'FUEL', 'status': 'MISSING_INFORMATION', 'severity': 'HIGH', 'open': true, 'blocks': 'DEPARTURE', 'detail': 'Loaded with no fuel issued.'},
                {'code': 'RATE', 'label': 'Transport rate', 'department': 'COMMERCIAL', 'status': 'MISSING_INFORMATION', 'severity': 'HIGH', 'open': true, 'detail': 'No rate.',
                  'exception': {'status': 'APPROVED', 'correctiveAction': 'Load the rate card'}},
              ],
            }),
      ],
      child: const MaterialApp(home: Scaffold(body: SingleChildScrollView(child: TripControlCard(tripId: 't3')))),
    ));
    await tester.pumpAndSettle();
    expect(find.textContaining('The truck cannot leave yet: Fuel issued.'), findsOneWidget);
    expect(find.text('Blocks departure'), findsOneWidget);
    expect(find.text('Allowed by exception: Load the rate card'), findsOneWidget);
  });
}
