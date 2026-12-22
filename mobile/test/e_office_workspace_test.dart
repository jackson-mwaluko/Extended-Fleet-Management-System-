import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/core/sync.dart';
import 'package:fleetops_mobile/features/docs/e_office_workspace.dart';
import 'package:fleetops_mobile/features/notifications/notifications.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

/// Server double for My Workspace and search.
class _Api extends ApiClient {
  _Api() : super(TokenStore());
  final queries = <Map<String, dynamic>?>[];

  @override
  Future<dynamic> get(String path, {Map<String, dynamic>? query, bool cache = true, Duration? timeout, bool fresh = false, bool fallbackToCache = true}) async {
    switch (path) {
      case '/doc-centre/workspace':
        return {
          'greeting': 'Good morning, Asha', 'date': '2027-01-05', 'counts': {'total': 2, 'overdue': 1},
          'actions': [{'key': 'task:t1', 'category': 'TASK', 'title': 'Quarterly report', 'what': 'Task due', 'link': '/doc-centre/tasks?open=t1', 'overdue': true}],
          'today': [{'kind': 'MEETING', 'id': 'm1', 'title': 'Weekly operations', 'start': '2027-01-05T07:00:00Z'}],
          'signing': {'rows': [{'id': 'd1', 'number': 'TC/DOC/1', 'title': 'Supply contract', 'requester': 'Grace M'}], 'total': 1},
          'tasks': null, 'upcoming': <dynamic>[], 'notices': null, 'deadlines': <dynamic>[],
        };
      case '/doc-centre/search':
        queries.add(query);
        return {'q': query?['q'], 'groups': [
          {'type': 'documents', 'label': 'Documents for signing', 'total': 1, 'rows': [{'id': 'd1', 'ref': 'TC/DOC/1', 'title': 'Supply contract', 'link': '/doc-centre/documents/d1'}]},
          {'type': 'tasks', 'label': 'Tasks', 'total': 0, 'rows': <dynamic>[]},
        ], 'total': 1};
    }
    return <dynamic>[];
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

  testWidgets('my workspace shows the day and leaves out what is switched off', (tester) async {
    await _pump(tester, const OfficeWorkspaceScreen());
    expect(find.text('Good morning, Asha'), findsOneWidget);
    expect(find.text('Quarterly report'), findsOneWidget);
    expect(find.text('Weekly operations'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Supply contract'), 200);
    expect(find.text('Supply contract'), findsOneWidget);
    expect(find.text('My tasks'), findsNothing);
  });

  testWidgets('search waits for two letters, then shows what matches', (tester) async {
    final api = await _pump(tester, const OfficeSearchScreen());
    expect(find.text('Type at least two letters, or a reference number.'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 's');
    await _settle(tester);
    expect(api.queries, isEmpty);
    await tester.enterText(find.byType(TextField), 'supply');
    await _settle(tester);
    expect(api.queries.single?['q'], 'supply');
    expect(find.text('Supply contract'), findsOneWidget);
    expect(find.text('Tasks'), findsNothing);
  });
}
