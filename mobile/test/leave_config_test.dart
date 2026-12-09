import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/features/leave/leave_config.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

final _types = [
  {'id': 't1', 'name': 'Annual Leave', 'code': 'AL', 'isPaid': true, 'isActive': true, 'colorHex': '#2563eb'},
  {'id': 't2', 'name': 'Sick Leave', 'code': 'SL', 'isPaid': true, 'isActive': true, 'colorHex': '#16a34a', 'description': 'When unwell'},
  {'id': 't3', 'name': 'Unpaid Leave', 'code': 'UL', 'isPaid': false, 'isActive': false, 'colorHex': '#475569'},
];

/// Server double: the leave configuration lists, and records every write.
class _Api extends ApiClient {
  _Api() : super(TokenStore());
  final writes = <(String, String, Object?)>[];

  /// One write, flattened so maps compare by value.
  List<Object?> at(int i) => [writes[i].$1, writes[i].$2, writes[i].$3];

  @override
  Future<dynamic> get(String path, {Map<String, dynamic>? query, bool cache = true, Duration? timeout, bool fresh = false, bool fallbackToCache = true}) async => switch (path) {
        '/leave/types' => _types,
        '/leave/type-icons' => {'t1': 'beach'},
        '/leave/work-calendars' => [
            {'id': 'c1', 'name': 'Head office', 'workingDays': [1, 2, 3, 4, 5], 'isDefault': true, 'isActive': true},
          ],
        _ => <dynamic>[],
      };

  @override
  Future<dynamic> post(String path, [Object? body, Map<String, String>? headers]) async {
    writes.add(('POST', path, body));
    return {'id': 'new1'};
  }

  @override
  Future<dynamic> patch(String path, [Object? body, Map<String, String>? headers]) async {
    writes.add(('PATCH', path, body));
    return <String, dynamic>{};
  }

  @override
  Future<dynamic> put(String path, [Object? body]) async {
    writes.add(('PUT', path, body));
    return <String, dynamic>{};
  }
}

Future<_Api> _pump(WidgetTester tester) async {
  tester.view.physicalSize = const Size(1080, 5200);
  tester.view.devicePixelRatio = 2.75;
  addTearDown(tester.view.reset);
  final api = _Api();
  final session = Session(api)..user = {'role': 'HR_MANAGER', 'modules': {'hr': true}, 'hrPermissions': ['leave.self.view', 'leave.policy.manage'], 'fleetPermissions': <String>[], 'permissions': <String>[]};
  await tester.pumpWidget(ProviderScope(
    overrides: [sessionProvider.overrideWithValue(session), stringsProvider.overrideWithValue(Strings.empty)],
    child: MaterialApp(theme: ThemeData(useMaterial3: true), home: const LeaveConfigScreen()),
  ));
  await tester.pumpAndSettle();
  return api;
}

void main() {
  setUpAll(() async => initializeDateFormatting());

  test('suggests codes, icons and reads colours', () {
    expect(suggestLeaveCode('Compassionate leave'), 'CL');
    expect(guessLeaveIcon('Sick Leave'), 'medical');
    expect(guessLeaveIcon('Maternity'), 'mother');
    expect(guessLeaveIcon(null), 'calendar');
    expect(hexColor('#2563eb'), const Color(0xFF2563EB));
  });

  testWidgets('lists leave types with code, paid and status, and searches', (tester) async {
    await _pump(tester);
    expect(find.text('Leave Configuration'), findsWidgets);
    expect(find.text('Leave Types (3)'), findsOneWidget);
    expect(find.text('UL'), findsOneWidget);
    expect(find.text('Paid: No'), findsOneWidget);
    expect(find.text('Inactive'), findsOneWidget);
    expect(find.text('Active'), findsNWidgets(2));
    expect(find.byIcon(Icons.beach_access_outlined), findsOneWidget); // saved icon for Annual Leave
    await tester.enterText(find.byType(TextField).first, 'unwell');
    await tester.pumpAndSettle();
    expect(find.text('Sick Leave'), findsOneWidget);
    expect(find.text('Annual Leave'), findsNothing);
  });

  testWidgets('creates a leave type with its icon, colour and paid setting', (tester) async {
    final api = await _pump(tester);
    await tester.tap(find.byKey(const Key('leave-config-new')));
    await tester.pumpAndSettle();
    expect(find.text('Create New Leave Type'), findsOneWidget);
    await tester.enterText(find.byKey(const Key('leave-type-name')), 'Compassionate Leave');
    await tester.pump();
    expect(tester.widget<TextField>(find.byKey(const Key('leave-type-code'))).controller!.text, 'CL');
    await tester.tap(find.byKey(const Key('leave-icon-heart')));
    await tester.tap(find.byKey(const Key('leave-colour-Teal')));
    await tester.tap(find.byKey(const Key('leave-type-paid')));
    await tester.pump();
    await tester.ensureVisible(find.text('Save Leave Type'));
    await tester.tap(find.text('Save Leave Type'));
    await tester.pumpAndSettle();
    expect(api.at(0), ['POST', '/leave/types', {'name': 'Compassionate Leave', 'code': 'CL', 'colorHex': '#0d9488', 'isPaid': false, 'description': null}]);
    expect(api.at(1), ['PUT', '/leave/type-icons', {'leaveTypeId': 'new1', 'icon': 'heart'}]);
  });

  testWidgets('deactivates a leave type from its menu', (tester) async {
    final api = await _pump(tester);
    await tester.tap(find.byKey(const Key('leave-row-menu-t1')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Deactivate'));
    await tester.pumpAndSettle();
    expect(api.writes, hasLength(1));
    expect(api.at(0), ['PATCH', '/leave/types/t1', {'isActive': false}]);
  });

  testWidgets('shows work calendars and adds one with its working days', (tester) async {
    final api = await _pump(tester);
    await tester.ensureVisible(find.byKey(const Key('leave-tab-work-calendars')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('leave-tab-work-calendars')));
    await tester.pumpAndSettle();
    expect(find.text('Work Calendars (1)'), findsOneWidget);
    expect(find.text('Head office'), findsOneWidget);
    expect(find.text('Default'), findsOneWidget);
    await tester.tap(find.byKey(const Key('leave-config-new')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('leave-field-name')), 'Depot');
    await tester.tap(find.byKey(const Key('leave-day-6')));
    await tester.pump();
    await tester.ensureVisible(find.text('Save Work Calendar'));
    await tester.tap(find.text('Save Work Calendar'));
    await tester.pumpAndSettle();
    expect(api.writes, hasLength(1));
    expect(api.at(0), ['POST', '/leave/work-calendars', {'name': 'Depot', 'workingDays': [1, 2, 3, 4, 5, 6], 'isDefault': false}]);
  });
}
