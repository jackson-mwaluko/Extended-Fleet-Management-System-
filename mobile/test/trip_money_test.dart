import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/json.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/features/finance/mileage_release.dart';
import 'package:fleetops_mobile/features/ops/trip_budget.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

Session _session(String role) => Session(ApiClient(TokenStore()))
  ..user = {
    'role': role, 'firstName': 'Asha', 'lastName': 'Mushi',
    'fleetPermissions': <String>[], 'permissions': <String>[], 'hrPermissions': <String>[],
    'modules': {'fleet': true, 'finance': true},
  };

final Json _pending = asJson({
  'total': 450000,
  'rows': [
    {'id': 't1', 'number': 'TR-1', 'shipmentNumber': 'SH-9', 'registrationNumber': 'T 123 ABC', 'driverName': 'Juma', 'origin': 'Dar', 'destination': 'Lusaka', 'loadedTonnes': 30, 'amount': 450000,
      'expected': {'totalCost': 6000000, 'revenue': 9000000, 'profit': 3000000, 'marginPct': 33.3}},
  ],
});

Future<void> _pump(WidgetTester tester, Session session, Widget child) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 2.75;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(ProviderScope(
    overrides: [
      sessionProvider.overrideWithValue(session),
      stringsProvider.overrideWithValue(Strings.empty),
      pendingMileageProvider.overrideWith((ref) async => _pending),
    ],
    child: MaterialApp(home: Scaffold(body: ListView(children: [child]))),
  ));
  await tester.pumpAndSettle();
}

void main() {
  test('only Finance (and the Super Admin) release mileage', () {
    expect(canReleaseMileage(_session('FINANCE_OFFICER')), isTrue);
    expect(canReleaseMileage(_session('GCFO')), isTrue);
    expect(canReleaseMileage(_session('TRANSPORT_COORDINATOR')), isFalse);
    expect(canReleaseMileage(_session('DRIVER')), isFalse);
  });

  test('the mileage line says whether the truck may leave', () {
    final tr = Tr('en', Strings.empty);
    expect(mileageState(asJson({'mileage': {'needed': false}}), tr), isNull);
    expect(mileageState(asJson({'mileage': {'needed': true, 'released': false, 'amount': 450000}}), tr), ('Mileage waiting for Finance · TZS 450,000', false));
    expect(mileageState(asJson({'mileage': {'needed': true, 'released': true, 'amount': 450000}}), tr)!.$2, isTrue);
  });

  testWidgets('Finance sees how many loaded trucks wait, and the list with expected figures', (tester) async {
    await _pump(tester, _session('FINANCE_MANAGER'), const MileageReleaseBanner());
    expect(find.byKey(const Key('mileage-release-banner')), findsOneWidget);
    expect(find.textContaining('1 loaded truck waiting for mileage'), findsOneWidget);
    await tester.tap(find.byKey(const Key('mileage-release-banner')));
    await tester.pumpAndSettle();
    expect(find.text('T 123 ABC · SH-9'), findsOneWidget);
    expect(find.text('Profit TZS 3,000,000'), findsOneWidget);
    expect(find.byKey(const Key('release-t1')), findsOneWidget);
  });

  testWidgets('a coordinator does not see the banner', (tester) async {
    await _pump(tester, _session('TRANSPORT_COORDINATOR'), const MileageReleaseBanner());
    expect(find.byKey(const Key('mileage-release-banner')), findsNothing);
  });

  testWidgets('Operations see revenue and profit; a driver sees the costs and the mileage state', (tester) async {
    await _pump(tester, _session('OPERATIONS_MANAGER'), TripBudgetCard(budget: asJson({
      'currency': 'TZS', 'revenue': 9000000, 'totalCost': 6000000, 'profit': 3000000, 'marginPct': 33.3, 'fuelLitres': 900, 'loadedTonnes': 30,
      'mileage': {'needed': true, 'released': false, 'amount': 450000},
      'charges': [{'label': 'Tunduma border', 'amount': 150000, 'currency': 'TZS'}],
    })));
    expect(find.text('Profit'), findsOneWidget);
    expect(find.text('TZS 3,000,000'), findsOneWidget);
    expect(find.text('Tunduma border'), findsOneWidget);
    expect(find.text('Mileage waiting for Finance · TZS 450,000'), findsOneWidget);

    await _pump(tester, _session('DRIVER'), TripBudgetCard(budget: asJson({'currency': 'TZS', 'totalCost': 6000000, 'mileage': {'needed': true, 'released': true, 'amount': 450000}})));
    expect(find.text('Profit'), findsNothing);
    expect(find.text('Expected cost'), findsOneWidget);
    expect(find.text('Mileage released · TZS 450,000'), findsOneWidget);
  });
}
