import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/core/sync.dart';
import 'package:fleetops_mobile/features/leave/leave_data.dart';
import 'package:fleetops_mobile/features/leave/leave_screens.dart';
import 'package:fleetops_mobile/features/notifications/notifications.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

Session _session(String role, List<String> hr, {bool hrOn = true}) => Session(ApiClient(TokenStore()))
  ..user = {
    'role': role, 'firstName': 'Juma', 'lastName': 'Ali',
    'fleetPermissions': <String>[], 'permissions': <String>[], 'hrPermissions': hr,
    'modules': {'fleet': true, if (hrOn) 'hr': true},
  };

const _driverHr = ['leave.self.view', 'leave.self.apply'];
const _managerHr = ['leave.self.view', 'leave.self.apply', 'leave.team.view', 'leave.team.approve'];

final _balances = [
  {'id': 'b1', 'available': '14.5', 'takenDays': '4', 'approvedDays': '2.5', 'leaveType': {'name': 'Annual'}},
  {'id': 'b2', 'available': '7', 'takenDays': '0', 'approvedDays': '0', 'leaveType': {'name': 'Sick'}},
];
final _requests = [
  {'id': 'r1', 'number': 'LV-0004', 'status': 'PENDING_MANAGER', 'totalDays': '3', 'startDate': '2026-12-15', 'endDate': '2026-12-17', 'reason': 'Family', 'leaveType': {'name': 'Annual'}, 'approvals': []},
  {'id': 'r2', 'number': 'LV-0001', 'status': 'COMPLETED', 'totalDays': '2', 'startDate': '2026-10-01', 'endDate': '2026-10-02', 'leaveType': {'name': 'Sick'}, 'approvals': []},
];
final _toApprove = [
  {'id': 'r9', 'number': 'LV-0009', 'status': 'PENDING_MANAGER', 'totalDays': '5', 'startDate': '2027-01-05', 'endDate': '2027-01-09', 'reason': 'Wedding', 'leaveType': {'name': 'Annual'}, 'employee': {'firstName': 'Asha', 'lastName': 'Mussa'}, 'approvals': []},
];

Future<void> _pump(WidgetTester tester, Session session, Widget child) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 2.75;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(ProviderScope(
    overrides: [
      sessionProvider.overrideWithValue(session),
      stringsProvider.overrideWithValue(Strings.empty),
      notificationsProvider.overrideWith((ref) async => []),
      syncProvider.overrideWithValue(SyncService(session.api, null)),
      myLeaveBalancesProvider.overrideWith((ref) async => _balances),
      myLeaveRequestsProvider.overrideWith((ref) async => _requests),
      leaveTypesProvider.overrideWith((ref) async => [{'id': 't1', 'name': 'Annual'}, {'id': 't2', 'name': 'Sick'}]),
      leaveApprovalsProvider.overrideWith((ref) async => _toApprove),
    ],
    child: MaterialApp(theme: ThemeData(useMaterial3: true), home: Scaffold(body: child)),
  ));
  for (var i = 0; i < 20; i++) {
    await tester.pump(const Duration(milliseconds: 150));
  }
  final error = tester.takeException();
  if (error != null) fail(error is FlutterError ? error.toStringDeep() : '$error');
}

void main() {
  setUpAll(initializeDateFormatting);

  test('leave shows only where HR & Payroll is on, and approvals only for approvers', () {
    expect(_session('DRIVER', _driverHr).leaveOn, isTrue);
    expect(_session('DRIVER', _driverHr).leaveApprove, isFalse);
    expect(_session('DEPARTMENT_MANAGER', _managerHr).leaveApprove, isTrue);
    // Opt-in module: missing or off means hidden, even with the permission.
    expect(_session('DRIVER', _driverHr, hrOn: false).leaveOn, isFalse);
    expect(_session('DRIVER', _driverHr, hrOn: false).moduleOn('hr'), isFalse);
    expect(_session('DRIVER', _driverHr, hrOn: false).moduleOn('fleet'), isTrue);
  });

  testWidgets('my leave shows balances and requests with their status', (tester) async {
    await _pump(tester, _session('DRIVER', _driverHr), const MyLeaveScreen());
    expect(find.text('Annual'), findsWidgets);
    expect(find.text('Waiting for manager'), findsOneWidget);
    expect(find.text('Taken'), findsOneWidget);
    expect(find.text('Request leave'), findsOneWidget);
  });

  testWidgets('the request sheet asks for the type and dates before sending', (tester) async {
    await _pump(tester, _session('DRIVER', _driverHr), const MyLeaveScreen());
    await tester.tap(find.text('Request leave'));
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('Type of leave *'), findsOneWidget);
    await tester.ensureVisible(find.text('Send request'));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.text('Send request'));
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('Choose the type of leave'), findsOneWidget);
  });

  testWidgets('approvers see the team request with approve and reject', (tester) async {
    await _pump(tester, _session('DEPARTMENT_MANAGER', _managerHr), const LeaveApprovalsScreen());
    expect(find.textContaining('Asha Mussa'), findsOneWidget);
    expect(find.text('Approve'), findsOneWidget);
    expect(find.text('Reject'), findsOneWidget);
  });

  testWidgets('the Me tab tiles follow the module and permissions', (tester) async {
    await _pump(tester, _session('DEPARTMENT_MANAGER', _managerHr), const LeaveTiles());
    expect(find.text('My leave'), findsOneWidget);
    expect(find.text('Leave to approve'), findsOneWidget);
    expect(find.text('1'), findsOneWidget); // one request waiting

    await _pump(tester, _session('DRIVER', _driverHr, hrOn: false), const LeaveTiles());
    expect(find.text('My leave'), findsNothing);
  });

  test('leave dates go to the server as whole days', () {
    expect(leaveDay(DateTime(2026, 3, 7, 18, 30)), '2026-03-07');
  });
}
