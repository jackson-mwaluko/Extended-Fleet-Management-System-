import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/features/ops/trips_screens.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

// A trip past its route's overstay limit carries the server's late/overstay
// marks; the card says how far over it is, like the "Trip overstay" alert.
Future<void> _pump(WidgetTester tester, Map<String, dynamic> trip) async {
  final session = Session(ApiClient(TokenStore()))..user = {'role': 'TRANSPORT_MANAGER', 'permissions': <String>[]};
  await tester.pumpWidget(ProviderScope(
    overrides: [sessionProvider.overrideWithValue(session), stringsProvider.overrideWithValue(Strings.empty)],
    child: MaterialApp(home: Scaffold(body: TripCard(trip: trip))),
  ));
  await tester.pump();
}

void main() {
  testWidgets('a trip over its route limit shows how many days over', (tester) async {
    await _pump(tester, {
      'id': 't2', 'number': 'TRIP-2026-000002', 'status': 'OFFLOADING', 'late': true,
      'overstay': {'status': 'OVERSTAY', 'limitDays': 2, 'daysOver': 5},
    });
    expect(find.text('Overstay: 5 days over'), findsOneWidget);
  });

  testWidgets('a trip inside its limit shows no overstay tag', (tester) async {
    await _pump(tester, {
      'id': 't3', 'number': 'TRIP-2026-000003', 'status': 'IN_TRANSIT', 'late': false,
      'overstay': {'status': 'ON_TRACK', 'limitDays': 2, 'daysOver': 0},
    });
    expect(find.textContaining('days over'), findsNothing);
  });
}
