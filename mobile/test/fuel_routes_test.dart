import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/features/fuel/fuel_routes.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

final _route = {
  'id': 'r1', 'name': 'DAR-LUN', 'origin': 'Dar es Salaam', 'destination': 'Lubumbashi', 'distanceKm': 2000, 'fuelStandardKmPerL': 2.5,
  'plannedFuelLitres': 900, 'allocationLitres': 900, 'pointsLitres': 900, 'unassignedLitres': 0, 'expectedFromDistanceLitres': 800, 'upcomingTrips': 2,
  'refuelPoints': [
    {'id': 'p1', 'sequence': 1, 'locationName': 'Mbeya', 'stationId': 's1', 'stationName': 'Station One', 'expectedLitres': 500, 'distanceFromOriginKm': 850},
    {'id': 'p2', 'sequence': 2, 'locationName': 'Tunduma', 'stationId': null, 'stationName': null, 'expectedLitres': 400, 'distanceFromOriginKm': 950},
  ],
};

/// Server double: route plans and stations, and records the save.
class _Api extends ApiClient {
  _Api() : super(TokenStore());
  final puts = <(String, Map<String, dynamic>)>[];

  @override
  Future<dynamic> get(String path, {Map<String, dynamic>? query, bool cache = true, Duration? timeout, bool fresh = false, bool fallbackToCache = true}) async {
    if (path == '/fleet/fuel-module/routes') return [_route];
    if (path == '/fleet/fuel-module/stations') return [{'id': 's1', 'name': 'Station One', 'region': 'Mbeya', 'isActive': true}];
    return <String, dynamic>{};
  }

  @override
  Future<dynamic> put(String path, [Object? body]) async {
    puts.add((path, Map<String, dynamic>.from(body as Map)));
    return _route;
  }
}

Future<_Api> _pump(WidgetTester tester, Widget child, List<String> perms) async {
  tester.view.physicalSize = const Size(1080, 5200);
  tester.view.devicePixelRatio = 2.75;
  addTearDown(tester.view.reset);
  final api = _Api();
  final session = Session(api)..user = {'role': 'FUEL_OFFICER', 'fleetPermissions': perms, 'permissions': <String>[]};
  await tester.pumpWidget(ProviderScope(
    overrides: [sessionProvider.overrideWithValue(session), stringsProvider.overrideWithValue(Strings.empty)],
    child: MaterialApp(theme: ThemeData(useMaterial3: true), home: child),
  ));
  await tester.pumpAndSettle();
  return api;
}

void main() {
  setUpAll(() async => initializeDateFormatting());

  testWidgets('lists route fuel plans with their refuel points', (tester) async {
    await _pump(tester, const RoutePlansScreen(), ['fleet.fuel.view']);
    expect(find.text('DAR-LUN'), findsOneWidget);
    expect(find.text('900 L'), findsOneWidget);
    expect(find.textContaining('Station One (500 L) → Tunduma (400 L)'), findsOneWidget);
    await tester.tap(find.text('DAR-LUN'));
    await tester.pumpAndSettle();
    expect(find.text('Refuelling points'), findsOneWidget);
    // Without the permission there is nothing to edit.
    expect(find.byKey(const Key('edit-route-plan')), findsNothing);
  });

  testWidgets('a fuel officer changes the total, removes a point and saves', (tester) async {
    final api = await _pump(tester, RoutePlanEditScreen(route: _route), ['fleet.fuel.view', 'fleet.fuel.route.manage']);
    await tester.enterText(find.byKey(const Key('route-total')), '1000');
    await tester.tap(find.byKey(const Key('remove-point-1')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Save fuel plan'));
    await tester.pumpAndSettle();
    expect(api.puts, hasLength(1));
    expect(api.puts.single.$1, '/fleet/fuel-module/routes/r1');
    expect(api.puts.single.$2['plannedFuelLitres'], 1000);
    final points = api.puts.single.$2['refuelPoints'] as List;
    expect(points, hasLength(1));
    expect(points.single, {'id': 'p1', 'locationName': 'Mbeya', 'stationId': 's1', 'distanceFromOriginKm': 850, 'expectedLitres': 500, 'notes': null});
  });

  testWidgets('refuses points that add up to more than the total', (tester) async {
    final api = await _pump(tester, RoutePlanEditScreen(route: _route), ['fleet.fuel.route.manage']);
    await tester.enterText(find.byKey(const Key('route-total')), '600');
    await tester.pumpAndSettle();
    expect(find.text('The refuel points add up to more than the total'), findsWidgets);
    await tester.tap(find.text('Save fuel plan'));
    await tester.pumpAndSettle();
    expect(api.puts, isEmpty);
  });

  testWidgets('adds a new refuel point at a station', (tester) async {
    final api = await _pump(tester, RoutePlanEditScreen(route: {..._route, 'plannedFuelLitres': null, 'refuelPoints': <Map<String, dynamic>>[]}), ['fleet.fuel.route.manage']);
    await tester.tap(find.byKey(const Key('add-refuel-point')));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Station One · Mbeya').last);
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('point-litres-0')), '700');
    await tester.tap(find.text('Save fuel plan'));
    await tester.pumpAndSettle();
    final points = api.puts.single.$2['refuelPoints'] as List;
    expect(points.single, {'locationName': 'Mbeya', 'stationId': 's1', 'distanceFromOriginKm': null, 'expectedLitres': 700, 'notes': null});
    expect(api.puts.single.$2['plannedFuelLitres'], isNull);
  });
}
