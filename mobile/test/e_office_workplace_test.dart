import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/core/sync.dart';
import 'package:fleetops_mobile/features/docs/e_office_workplace.dart';
import 'package:fleetops_mobile/features/notifications/notifications.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

/// Server double for the E-Office workplace endpoints.
class _Api extends ApiClient {
  _Api() : super(TokenStore());
  final posts = <(String, Map<String, dynamic>)>[];

  @override
  Future<dynamic> get(String path, {Map<String, dynamic>? query, bool cache = true, Duration? timeout, bool fresh = false, bool fallbackToCache = true}) async {
    switch (path) {
      case '/doc-centre/knowledge':
        return {'rows': [{'id': 'k1', 'number': 'TC/POL/2027/0001', 'title': 'Leave policy', 'category': 'POLICY', 'publishedVersion': 2, 'ack': {'pending': true}}], 'counts': {'POLICY': 1}, 'pendingAck': 1, 'tags': <dynamic>[]};
      case '/doc-centre/knowledge/k1':
        return {'id': 'k1', 'number': 'TC/POL/2027/0001', 'title': 'Leave policy', 'category': 'POLICY', 'publishedVersion': 2, 'ack': {'at': null}, 'current': {'version': 2, 'body': 'Staff get 28 days.', 'files': <dynamic>[]}, 'can': {'acknowledge': true}};
      case '/doc-centre/resources':
        return [
          {'id': 'r1', 'name': 'Boardroom A', 'kind': 'MEETING_ROOM', 'location': 'HQ', 'capacity': 12, 'needsApproval': false},
        ];
      case '/doc-centre/resources/r1/availability':
        return {'taken': <dynamic>[]};
      case '/doc-centre/reservations/b1':
        return {
          'id': 'b1', 'title': 'Team meeting', 'status': 'PENDING', 'startsAt': '2027-01-05T07:00:00Z', 'endsAt': '2027-01-05T08:00:00Z',
          'resource': {'id': 'r1', 'name': 'Boardroom A', 'kind': 'MEETING_ROOM'}, 'by': {'id': 'u2', 'name': 'Tom Staff'}, 'can': {'decide': true, 'cancel': true},
        };
      case '/doc-centre/visitors/v1':
        return {'id': 'v1', 'number': 'TC/VIS/2027/0001', 'name': 'John Supplier', 'organization': 'Acme', 'status': 'ARRIVED', 'host': {'id': 'u1', 'name': 'Asha M'}, 'arrivedAt': '2027-01-05T07:00:00Z', 'can': {'coming': true}};
    }
    return <dynamic>[];
  }

  @override
  Future<dynamic> post(String path, [Object? body, Map<String, String>? headers]) async {
    posts.add((path, Map<String, dynamic>.from((body ?? const {}) as Map)));
    return {'status': 'CONFIRMED', 'reservations': [{'id': 'b9'}]};
  }
}

Future<_Api> _pump(WidgetTester tester, Widget child) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 2.75;
  addTearDown(tester.view.reset);
  final api = _Api();
  final session = Session(api)
    ..user = {'role': 'FUEL_MANAGER', 'firstName': 'Asha', 'lastName': 'M', 'fleetPermissions': <String>[], 'permissions': <String>[], 'hrPermissions': <String>[], 'modules': <String, bool>{'documents': true}};
  await tester.pumpWidget(ProviderScope(
    key: UniqueKey(),
    overrides: [
      sessionProvider.overrideWithValue(session),
      stringsProvider.overrideWithValue(Strings.empty),
      notificationsProvider.overrideWith((ref) async => []),
      syncProvider.overrideWithValue(SyncService(session.api, null)),
    ],
    child: MaterialApp(theme: ThemeData(useMaterial3: true), home: child),
  ));
  await _settle(tester);
  return api;
}

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 12; i++) {
    await tester.pump(const Duration(milliseconds: 150));
  }
  final error = tester.takeException();
  if (error != null) fail(error is FlutterError ? error.toStringDeep() : '$error');
}

void main() {
  setUpAll(() => initializeDateFormatting('en'));

  testWidgets('a policy to acknowledge is read and acknowledged', (tester) async {
    final api = await _pump(tester, const KnowledgeScreen());
    expect(find.text('Leave policy'), findsOneWidget);
    await tester.tap(find.text('Leave policy'));
    await _settle(tester);
    expect(find.text('Staff get 28 days.'), findsOneWidget);
    await tester.tap(find.text('I have read and understood'));
    await _settle(tester);
    expect(api.posts.single.$1, '/doc-centre/knowledge/k1/acknowledge');
  });

  testWidgets('books a free room', (tester) async {
    final api = await _pump(tester, const BookResourceScreen());
    await tester.tap(find.text('Boardroom A'));
    await _settle(tester);
    expect(find.text('Nothing — it is free.'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'What it is for'), 'Team meeting');
    await _settle(tester);
    await tester.tap(find.text('Book'));
    await _settle(tester);
    expect(api.posts.single.$1, '/doc-centre/reservations');
    expect(api.posts.single.$2, containsPair('resourceId', 'r1'));
    expect(api.posts.single.$2, containsPair('title', 'Team meeting'));
  });

  testWidgets('a booking to approve: turning it down needs a note', (tester) async {
    final api = await _pump(tester, const ReservationScreen(id: 'b1'));
    expect(find.text('Tom Staff'), findsOneWidget);
    await tester.tap(find.text('Turn down'));
    await _settle(tester);
    expect(api.posts, isEmpty);
    await tester.tap(find.text('Approve'));
    await _settle(tester);
    expect(api.posts.single.$1, '/doc-centre/reservations/b1/decide');
    expect(api.posts.single.$2, {'approve': true});
  });

  testWidgets('my visitor is at reception: I tell them I am coming', (tester) async {
    final api = await _pump(tester, const VisitorScreen(id: 'v1'));
    expect(find.text('John Supplier'), findsOneWidget);
    await tester.tap(find.text("I'm coming"));
    await _settle(tester);
    expect(api.posts.single.$1, '/doc-centre/visitors/v1/coming');
  });
}
