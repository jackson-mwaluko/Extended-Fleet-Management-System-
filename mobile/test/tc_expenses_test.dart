import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/features/ops/bulk_route_charges.dart';
import 'package:fleetops_mobile/features/ops/trip_expenses.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

/// Server double for the TC expense screens.
class _Api extends ApiClient {
  _Api() : super(TokenStore());
  final posts = <(String, Map<String, dynamic>)>[];
  dynamic board;

  @override
  Future<dynamic> get(String path, {Map<String, dynamic>? query, bool cache = true, Duration? timeout, bool fresh = false, bool fallbackToCache = true}) async {
    if (path == '/fleet/expense-categories') {
      return [
        {'code': 'WEIGHBRIDGE', 'label': 'Weighbridge charges', 'requiresReceipt': true, 'isActive': true},
        {'code': 'TOLL_GATE', 'label': 'Toll gates', 'isActive': true},
        {'code': 'POLICE_CHARGE', 'label': 'Police charge', 'isActive': true},
        {'code': 'OTHER', 'label': 'Other operational expenses', 'isActive': true},
      ];
    }
    if (path == '/fleet/expenses/planned-charges') return board;
    if (path.contains('/charges')) return <dynamic>[];
    return <String, dynamic>{};
  }

  @override
  Future<dynamic> post(String path, [Object? body, Map<String, String>? headers]) async {
    posts.add((path, Map<String, dynamic>.from(body as Map)));
    if (path == '/fleet/expenses/planned-charges') return {'posted': [{'id': 'e1'}, {'id': 'e2'}], 'skipped': []};
    return {'id': 'e${posts.length}'};
  }
}

Future<_Api> _pump(WidgetTester tester, Widget child, {dynamic board}) async {
  tester.view.physicalSize = const Size(1080, 5200);
  tester.view.devicePixelRatio = 2.75;
  addTearDown(tester.view.reset);
  final api = _Api()..board = board;
  final session = Session(api)..user = {'role': 'TRANSPORT_COORDINATOR', 'fleetPermissions': ['fleet.expense.submit', 'fleet.trip.view', 'fleet.route.view'], 'permissions': <String>[]};
  await tester.pumpWidget(ProviderScope(
    overrides: [sessionProvider.overrideWithValue(session), stringsProvider.overrideWithValue(Strings.empty)],
    child: MaterialApp(theme: ThemeData(useMaterial3: true), home: child),
  ));
  await tester.pumpAndSettle();
  return api;
}

void main() {
  setUpAll(() async => initializeDateFormatting());

  testWidgets('a TC adds several trip expenses with quick buttons and sends them for approval', (tester) async {
    final api = await _pump(tester, const TripExpensesScreen(trip: {'id': 't1', 'shipmentNumber': '22343', 'status': 'IN_TRANSIT'}));
    await tester.tap(find.text('Weighbridge'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Police charge'));
    await tester.pumpAndSettle();
    final amounts = find.widgetWithText(TextField, 'Amount *');
    expect(amounts, findsNWidgets(2));
    await tester.enterText(amounts.at(0), '15000');
    await tester.enterText(amounts.at(1), '20000');
    await tester.enterText(find.widgetWithText(TextField, 'Place / detail').first, 'Mikese weighbridge');
    await tester.pumpAndSettle();
    expect(find.text('Total: TZS 35,000'), findsOneWidget);
    await tester.tap(find.text('Submit 2 for approval'));
    await tester.pumpAndSettle();
    expect(api.posts.map((p) => p.$1), ['/fleet/expenses', '/fleet/expenses']);
    expect(api.posts[0].$2, containsPair('categoryCode', 'WEIGHBRIDGE'));
    expect(api.posts[0].$2, containsPair('description', 'Mikese weighbridge'));
    expect(api.posts[0].$2, containsPair('amount', 15000.0));
    expect(api.posts[0].$2, containsPair('submit', true));
    expect(api.posts[1].$2, containsPair('categoryCode', 'POLICE_CHARGE'));
    expect(api.posts[1].$2, containsPair('description', 'Police charge'));
  });

  testWidgets('a line without an amount is not sent', (tester) async {
    final api = await _pump(tester, const TripExpensesScreen(trip: {'id': 't1', 'status': 'IN_TRANSIT'}));
    await tester.tap(find.text('Toll gate'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Save as draft'));
    await tester.pumpAndSettle();
    expect(api.posts, isEmpty);
    expect(find.text('Enter the amount'), findsOneWidget);
  });

  testWidgets('route charges for many trucks: select all unpaid and post them once', (tester) async {
    Map<String, dynamic> charge(String id, {Map<String, dynamic>? recorded, bool fixed = true}) =>
        {'id': id, 'code': 'WEIGHBRIDGE', 'label': 'Mikese weighbridge', 'amount': 10000, 'currency': 'TZS', 'fixed': fixed, 'recorded': recorded};
    final board = {
      'routes': [{'id': 'r1', 'name': 'Dar - Tunduma'}],
      'trips': [
        {'id': 't1', 'truck': 'T146EQH', 'shipmentNumber': '22343', 'route': {'id': 'r1', 'name': 'Dar - Tunduma'}, 'charges': [charge('c1')]},
        {'id': 't2', 'truck': 'T200ABC', 'shipmentNumber': '22344', 'route': {'id': 'r1', 'name': 'Dar - Tunduma'}, 'charges': [charge('c1', recorded: {'status': 'PAID', 'amount': 10000, 'date': '2026-11-28T08:00:00Z'})]},
        {'id': 't3', 'truck': 'T300XYZ', 'shipmentNumber': '22345', 'route': {'id': 'r1', 'name': 'Dar - Tunduma'}, 'charges': [charge('c1')]},
      ],
    };
    final api = await _pump(tester, const BulkRouteChargesScreen(), board: board);
    expect(find.text('T146EQH · 22343'), findsOneWidget);
    await tester.tap(find.text('Select all 2 unpaid'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Post 2 as paid · 2 trucks · TZS 20,000'), findsOneWidget);
    await tester.tap(find.textContaining('Post 2 as paid'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Yes, post them'));
    await tester.pumpAndSettle();
    final (path, body) = api.posts.single;
    expect(path, '/fleet/expenses/planned-charges');
    expect(body['items'], [{'tripId': 't1', 'routeChargeId': 'c1'}, {'tripId': 't3', 'routeChargeId': 'c1'}]);
    expect(body['paymentMethod'], 'CASH');
  });

  test('only staff with expense rights get the TC expense screens', () {
    final tc = Session(ApiClient(TokenStore()))..user = {'role': 'TRANSPORT_COORDINATOR', 'fleetPermissions': ['fleet.expense.submit'], 'permissions': <String>[]};
    final driver = Session(ApiClient(TokenStore()))..user = {'role': 'DRIVER', 'fleetPermissions': ['fleet.expense.submit'], 'permissions': <String>[]};
    expect(canAddTripExpenses(tc), isTrue);
    expect(canPostBulkCharges(tc), isTrue);
    expect(canAddTripExpenses(driver), isFalse);
    expect(canPostBulkCharges(driver), isFalse);
  });
}
