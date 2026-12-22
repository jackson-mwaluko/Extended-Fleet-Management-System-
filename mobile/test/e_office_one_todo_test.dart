import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/core/sync.dart';
import 'package:fleetops_mobile/features/common/notes_screen.dart';
import 'package:fleetops_mobile/features/docs/e_office.dart';
import 'package:fleetops_mobile/features/notifications/notifications.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

/// Server double: one task given to me, one own to-do and one note.
class _Api extends ApiClient {
  _Api() : super(TokenStore());

  @override
  Future<dynamic> get(String path, {Map<String, dynamic>? query, bool cache = true, Duration? timeout, bool fresh = false, bool fallbackToCache = true}) async {
    switch (path) {
      case '/doc-centre/tasks/options':
        return {'canAssign': false};
      case '/doc-centre/tasks':
        return {'rows': [{'id': 't1', 'title': 'Quarterly report', 'status': 'OPEN', 'priority': 'NORMAL', 'assignedBy': {'name': 'Grace M'}}], 'total': 1};
      case '/notes':
        return [
          {'id': 'n1', 'type': 'TODO', 'title': 'Call the bank', 'isDone': false},
          {'id': 'n2', 'type': 'NOTE', 'title': 'Office wifi password', 'isDone': false},
        ];
    }
    return <dynamic>[];
  }
}

Future<void> _pump(WidgetTester tester, Widget child, {bool documents = true}) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 2.75;
  addTearDown(tester.view.reset);
  final api = _Api();
  final session = Session(api)
    ..user = {'role': 'FUEL_MANAGER', 'firstName': 'Asha', 'lastName': 'M', 'fleetPermissions': <String>[], 'permissions': <String>[], 'hrPermissions': <String>[], 'modules': <String, bool>{'documents': documents}};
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

  testWidgets('My To-Do holds tasks given to me and my own to-dos', (tester) async {
    await _pump(tester, const TasksScreen());
    expect(find.text('Quarterly report'), findsOneWidget);
    expect(find.text('My own'), findsOneWidget);
    expect(find.text('My team'), findsNothing);
    await tester.tap(find.text('My own'));
    await _settle(tester);
    expect(find.text('Call the bank'), findsOneWidget);
    expect(find.text('Office wifi password'), findsNothing);
    expect(find.text('New to-do'), findsOneWidget);
  });

  testWidgets('with E-Office on, Notes keeps notes and points to My To-Do', (tester) async {
    await _pump(tester, const NotesScreen());
    expect(find.text('Office wifi password'), findsOneWidget);
    expect(find.text('Call the bank'), findsNothing);
    expect(find.text('My To-Do'), findsOneWidget);
  });

  testWidgets('with E-Office off, Notes still holds to-dos', (tester) async {
    await _pump(tester, const NotesScreen(), documents: false);
    expect(find.text('Call the bank'), findsOneWidget);
    expect(find.text('My To-Do'), findsNothing);
  });
}
