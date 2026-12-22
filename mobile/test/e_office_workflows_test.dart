import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/core/sync.dart';
import 'package:fleetops_mobile/features/docs/e_office_workflows.dart';
import 'package:fleetops_mobile/features/notifications/notifications.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

/// Server double for the E-Office workflow endpoints.
class _Api extends ApiClient {
  _Api() : super(TokenStore());
  final posts = <(String, Map<String, dynamic>)>[];

  @override
  Future<dynamic> get(String path, {Map<String, dynamic>? query, bool cache = true, Duration? timeout, bool fresh = false, bool fallbackToCache = true}) async {
    switch (path) {
      case '/doc-centre/action-centre':
        return {
          'items': [
            {'key': 'sign:d1', 'category': 'SIGNING', 'kind': 'ACTION', 'title': 'Supply agreement', 'what': 'Sign', 'priority': 'URGENT', 'dueAt': '2020-01-01T00:00:00Z', 'overdue': true, 'link': '/doc-centre/documents/d1'},
            {'key': 'mtg:m1', 'category': 'MEETING', 'kind': 'ACTION', 'title': 'Weekly operations', 'what': 'Reply to the invitation', 'priority': 'NORMAL', 'overdue': false, 'link': '/doc-centre/meetings?open=m1'},
          ],
          'counts': {'total': 2, 'overdue': 1, 'SIGNING': 1, 'MEETING': 1},
        };
      case '/doc-centre/notices/n1':
        return {
          'id': 'n1', 'number': 'TC/CIR/2027/0001', 'kind': 'CIRCULAR', 'title': 'New office hours', 'body': 'From Monday the office opens at 07:30.', 'requiresAck': true,
          'publishedAt': '2027-01-04T08:00:00Z', 'author': {'name': 'Grace Manager'}, 'files': <dynamic>[], 'mine': {'readAt': '2027-01-04T09:00:00Z'}, 'can': {'acknowledge': true},
        };
      case '/doc-centre/meetings/m1':
        return {
          'id': 'm1', 'title': 'Weekly operations', 'start': '2027-01-05T07:00:00Z', 'location': 'Boardroom', 'status': 'SCHEDULED', 'minutesStatus': 'NONE', 'myResponse': 'PENDING',
          'organizer': {'name': 'Grace Manager'}, 'counts': {'accepted': 1, 'declined': 0, 'pending': 1}, 'agenda': [{'title': 'Fuel use'}],
          'participants': [{'userId': 'gm', 'name': 'Grace Manager', 'response': 'ACCEPTED'}], 'can': {'respond': true},
        };
      case '/doc-centre/service-desk/categories':
        return {
          'departments': [{'key': 'ICT', 'label': 'ICT'}, {'key': 'HR', 'label': 'Human Resources'}],
          'categories': [
            {'code': 'ICT_ACCOUNT', 'department': 'ICT', 'name': 'Account or password', 'description': 'A new account or a reset.', 'responseHours': 4, 'resolutionHours': 24},
            {'code': 'ICT_FAULT', 'department': 'ICT', 'name': 'Fault or breakdown', 'description': 'Through Report an Issue.', 'routeLink': '/report'},
          ],
        };
    }
    return <dynamic>[];
  }

  @override
  Future<dynamic> post(String path, [Object? body, Map<String, String>? headers]) async {
    posts.add((path, Map<String, dynamic>.from((body ?? const {}) as Map)));
    return {'id': 'sr1', 'status': 'SUBMITTED'};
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

  testWidgets('the Action Centre lists what waits and opens a meeting to answer', (tester) async {
    final api = await _pump(tester, const ActionCentreScreen());
    expect(find.text('Supply agreement'), findsOneWidget);
    expect(find.text('Overdue'), findsWidgets);
    await tester.tap(find.text('Weekly operations'));
    await _settle(tester);
    expect(find.text('Boardroom'), findsOneWidget);
    await tester.tap(find.text('Attend'));
    await _settle(tester);
    expect(api.posts.single.$1, '/doc-centre/meetings/m1/respond');
    expect(api.posts.single.$2, {'response': 'ACCEPTED'});
  });

  testWidgets('a notice is acknowledged', (tester) async {
    final api = await _pump(tester, const NoticeScreen(id: 'n1'));
    expect(find.text('New office hours'), findsOneWidget);
    await tester.tap(find.text('I have read and understood'));
    await _settle(tester);
    expect(api.posts.single.$1, '/doc-centre/notices/n1/acknowledge');
  });

  testWidgets('a new service request: faults go elsewhere, an account request is sent', (tester) async {
    final api = await _pump(tester, const NewServiceRequestScreen());
    await tester.tap(find.text('Fault or breakdown'));
    await _settle(tester);
    expect(api.posts, isEmpty);
    await tester.tap(find.text('Account or password'));
    await _settle(tester);
    await tester.enterText(find.widgetWithText(TextField, 'Subject'), 'Reset my email password');
    await tester.enterText(find.widgetWithText(TextField, 'Details'), 'I forgot it.');
    await _settle(tester);
    await tester.tap(find.text('Send request'));
    await _settle(tester);
    expect(api.posts.single.$1, '/doc-centre/service-requests');
    expect(api.posts.single.$2, {'categoryId': 'ICT_ACCOUNT', 'subject': 'Reset my email password', 'description': 'I forgot it.', 'priority': 'NORMAL'});
  });
}
