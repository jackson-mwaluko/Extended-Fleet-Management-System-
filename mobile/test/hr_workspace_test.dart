import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/core/sync.dart';
import 'package:fleetops_mobile/features/chat/chat_data.dart';
import 'package:fleetops_mobile/features/hr/hr_approvals_tab.dart';
import 'package:fleetops_mobile/features/hr/hr_data.dart';
import 'package:fleetops_mobile/features/hr/hr_home_tab.dart';
import 'package:fleetops_mobile/features/hr/hr_people_tab.dart';
import 'package:fleetops_mobile/features/notifications/notifications.dart';
import 'package:fleetops_mobile/features/shell/role_home.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

const _hrKeys = [
  'hr.employee.view', 'hr.employee.documents.view',
  'leave.self.view', 'leave.team.approve', 'leave.hr.manage',
  'advance.hr.review',
];

final _dashboard = {
  'total': 130,
  'byStatus': [
    {'status': 'ACTIVE', 'count': 118},
    {'status': 'PROBATION', 'count': 4},
  ],
  'openOnboarding': 2,
  'openOffboarding': 0,
  'pendingLeave': 3,
  'headcount': {'total': 124, 'drivers': 80, 'staff': 44, 'lastMonth': 120, 'change': 3.3},
  'today': {'present': 96, 'absent': 6, 'onLeave': 9, 'off': 5, 'notRecorded': 8, 'presentPct': 77.4, 'absentPct': 4.8, 'onLeavePct': 7.3, 'offPct': 4},
  'leave': {
    'month': '2026-12',
    'total': 11,
    'byType': [
      {'id': 't1', 'name': 'Annual', 'colorHex': '#7c3aed', 'count': 8},
      {'id': 't2', 'name': 'Sick', 'colorHex': null, 'count': 3},
    ],
  },
  'byDepartment': [
    {'id': 'd1', 'name': 'Operations', 'count': 90},
    {'id': 'd2', 'name': 'Finance', 'count': 12},
  ],
  'events': [
    {'date': '2026-12-25T00:00:00.000Z', 'title': 'Public holiday – Christmas Day', 'kind': 'holiday'},
  ],
  'payroll': {
    'awaiting': 1,
    'reviewRunId': 'run1',
    'discrepancies': 2,
    'summary': {
      'periodCode': '2026-11-DRV', 'periodName': 'November 2026 – Drivers', 'currency': 'TZS', 'gross': 98000000,
      'stage': 1, 'stages': ['Preparation', 'Review', 'Approval', 'Payment'], 'paid': false,
    },
  },
};

final _payrollDashboard = {
  'currency': 'TZS',
  'period': '2026-11-DRV',
  'previousPeriod': '2026-10',
  'final': false,
  'current': {'headcount': 80, 'gross': 98000000, 'net': 81000000, 'deductions': 17000000, 'employerCost': 104000000},
  'previous': {'headcount': 78, 'gross': 95000000},
  'review': {'runs': 1, 'names': 2},
};

final _employees = [
  {
    'id': 'e1', 'employeeNo': 'EMP-001', 'firstName': 'Asha', 'lastName': 'Mussa', 'status': 'ACTIVE', 'staffType': 'STAFF',
    'position': {'title': 'Accountant'}, 'department': {'name': 'Finance'},
  },
  {
    'id': 'e2', 'employeeNo': 'EMP-002', 'firstName': 'Juma', 'lastName': 'Hassan', 'status': 'PROBATION', 'staffType': 'DRIVER',
    'position': {'title': 'Driver'}, 'department': {'name': 'Operations'},
  },
];

final _employeeDetail = {
  ..._employees.first,
  'personalPhone': '+255711000111',
  'companyEmail': 'asha@example.com',
  'employmentStartDate': '2024-03-01T00:00:00.000Z',
  'probationEndDate': '2024-09-01T00:00:00.000Z',
  'company': {'name': 'MWB Logistics'},
  'branch': {'name': 'Dar es Salaam'},
  'manager': {'id': 'e9', 'firstName': 'Neema', 'lastName': 'Kileo', 'employeeNo': 'EMP-009'},
  'emergencyContacts': [
    {'name': 'Halima Mussa', 'relationship': 'Sister', 'phone': '+255722000222'},
  ],
};

final _leave = [
  {'id': 'l1', 'number': 'LV-0009', 'status': 'PENDING_HR', 'totalDays': '5', 'startDate': '2027-01-05', 'endDate': '2027-01-09', 'reason': 'Wedding', 'leaveType': {'name': 'Annual'}, 'employee': {'firstName': 'Baraka', 'lastName': 'Ali'}, 'approvals': []},
];

final _advance = {
  'id': 'a1', 'reference': 'ADV-0007', 'status': 'PENDING_HR', 'requestedAmount': '500000', 'approvedAmount': null,
  'installment': '250000', 'numberOfInstallments': 2, 'netDisbursed': '495000', 'reason': 'School fees',
  'firstRecoveryPeriod': '2027-01', 'lastRecoveryPeriod': '2027-02', 'requiresGceo': false,
  'employee': {'id': 'e2', 'firstName': 'Juma', 'lastName': 'Hassan'},
  'approvals': [
    {'stage': 'MANAGER', 'sequence': 1, 'decision': 'APPROVED', 'comment': 'OK'},
    {'stage': 'HR', 'sequence': 2, 'decision': null},
  ],
};

/// Server double for the HR workspace.
class _Api extends ApiClient {
  _Api({this.payroll = true}) : super(TokenStore());
  final bool payroll;
  final posts = <(String, Map<String, dynamic>)>[];
  final employeeQueries = <Map<String, dynamic>>[];

  @override
  Future<dynamic> get(String path, {Map<String, dynamic>? query, bool cache = true, Duration? timeout, bool fresh = false, bool fallbackToCache = true}) async {
    switch (path) {
      case '/hr/dashboard':
        return _dashboard;
      case '/hr/documents/expiring':
        return [
          {'id': 'doc1', 'title': 'Work permit', 'expiresAt': '2026-12-20T00:00:00.000Z', 'expired': false, 'employee': {'firstName': 'Asha', 'lastName': 'Mussa'}},
        ];
      case '/payroll/permissions/me':
        if (!payroll) throw ApiException('You do not have payroll access', status: 403);
        return {'permissions': ['payroll.run.review']};
      case '/payroll/dashboard':
        return _payrollDashboard;
      case '/leave/approvals':
        return _leave;
      case '/advances/queue':
        return query?['stage'] == 'HR' ? [_advance] : <dynamic>[];
      case '/advances/a1':
        return _advance;
      case '/hr/employees/e1':
        return _employeeDetail;
    }
    return <dynamic>[];
  }

  @override
  Future<Map<String, dynamic>> getRaw(String path, {Map<String, dynamic>? query, bool cache = true, Duration? timeout}) async {
    if (path == '/hr/employees') {
      employeeQueries.add({...?query});
      final search = '${query?['search'] ?? ''}'.toLowerCase();
      final rows = _employees.where((e) => search.isEmpty || '${e['firstName']} ${e['lastName']}'.toLowerCase().contains(search)).toList();
      return {'success': true, 'data': rows, 'meta': {'total': rows.length, 'page': 1, 'limit': 25}};
    }
    return {'data': <dynamic>[]};
  }

  @override
  Future<dynamic> post(String path, [Object? body, Map<String, String>? headers]) async {
    posts.add((path, Map<String, dynamic>.from(body as Map)));
    return {'status': 'PENDING_FINANCE'};
  }
}

Session _session(ApiClient api, {String role = 'HR_MANAGER', List<String> hr = _hrKeys, bool hrOn = true}) => Session(api)
  ..user = {
    'role': role, 'firstName': 'Rehema', 'lastName': 'Juma',
    'fleetPermissions': <String>[], 'permissions': <String>[], 'hrPermissions': hr,
    'modules': {'fleet': true, if (hrOn) 'hr': true},
  };

Future<_Api> _pump(WidgetTester tester, Widget child, {bool payroll = true}) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 2.75;
  addTearDown(tester.view.reset);
  final api = _Api(payroll: payroll);
  final session = _session(api);
  await tester.pumpWidget(ProviderScope(
    key: UniqueKey(),
    overrides: [
      sessionProvider.overrideWithValue(session),
      stringsProvider.overrideWithValue(Strings.empty),
      notificationsProvider.overrideWith((ref) async => []),
      chatUnreadProvider.overrideWithValue(0),
      syncProvider.overrideWithValue(SyncService(api, null)),
    ],
    child: MaterialApp(theme: ThemeData(useMaterial3: true), home: child),
  ));
  await _settle(tester);
  return api;
}

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 20; i++) {
    await tester.pump(const Duration(milliseconds: 150));
  }
  final error = tester.takeException();
  if (error != null) fail(error is FlutterError ? error.toStringDeep() : '$error');
}

Future<void> _scrollTo(WidgetTester tester, Finder finder) async {
  await tester.scrollUntilVisible(finder, 300, scrollable: find.byType(Scrollable).first);
  // Let staggered entrance animations started by the scroll finish.
  await tester.pump(const Duration(seconds: 2));
  await tester.pump(const Duration(seconds: 1));
}

void main() {
  setUpAll(initializeDateFormatting);

  test('HR Manager gets the HR workspace only with HR & Payroll on', () {
    final api = ApiClient(TokenStore());
    expect(personaFor(_session(api)), Persona.hr);
    expect(personaFor(_session(api, hrOn: false)), Persona.general);
    expect(personaFor(_session(api, role: 'DEPARTMENT_MANAGER')), Persona.workshop);
    expect(personaFor(_session(api, role: 'SUPER_ADMIN')), Persona.executive);
  });

  test('payroll period labels never read "Invalid Date"', () {
    expect(periodLabel('2026-11'), 'Nov 2026');
    expect(periodLabel('2026-11', long: true), 'November 2026');
    expect(periodLabel('2026-11-DRV', fallback: 'November 2026 – Drivers'), 'November 2026 – Drivers');
    expect(periodLabel('2026-13'), '2026-13');
    expect(periodLabel(null), '—');
  });

  test('advance reviewers see the stages their permissions allow', () {
    final api = ApiClient(TokenStore());
    final s = _session(api, hr: ['advance.hr.review', 'advance.final.approve']);
    expect(s.advanceReview, isTrue);
    expect(s.advanceReviewStages, ['HR', 'FINAL']);
    expect(_session(api, hr: ['leave.self.view']).advanceReview, isFalse);
    expect(_session(api, hrOn: false).advanceReview, isFalse);
  });

  testWidgets('HR tab shows the headline figures and alerts', (tester) async {
    await _pump(tester, const HrHomeTab(), payroll: false);
    expect(find.text('Total employees'), findsOneWidget);
    expect(find.text('Drivers 80 · Staff 44'), findsOneWidget);
    expect(find.text('On duty today'), findsOneWidget);
    expect(find.text('77.4% of workforce'), findsOneWidget);
    await tester.tap(find.text('On duty today'));
    await _settle(tester);
    final attendanceSheet = find.byType(BottomSheet);
    expect(find.descendant(of: attendanceSheet, matching: find.text('Workforce today')), findsOneWidget);
    Navigator.of(tester.element(attendanceSheet)).pop();
    await _settle(tester);
    expect(find.text('On leave'), findsWidgets);
    expect(find.text('Absent'), findsWidgets);
    // No payroll access: no payroll card.
    expect(find.text('Gross pay'), findsNothing);
    await _scrollTo(tester, find.text('3 leave requests pending approval'));
    expect(find.text('1 salary advance waiting for you'), findsOneWidget);
    await _scrollTo(tester, find.text('4 on probation'));
    await _scrollTo(tester, find.text('Public holiday – Christmas Day'));
    expect(find.textContaining('Invalid'), findsNothing);
  });

  testWidgets('payroll people see the payroll card with the period name', (tester) async {
    await _pump(tester, const HrHomeTab());
    await _scrollTo(tester, find.text('Gross pay'));
    expect(find.text('Payroll · November 2026 – Drivers'), findsOneWidget);
    expect(find.text('TZS 98,000,000'), findsOneWidget);
    expect(find.textContaining('Invalid'), findsNothing);
    expect(find.text('Review'), findsOneWidget); // the stepper's current stage
    await _settle(tester);
  });

  testWidgets('People lists employees, searches and opens the detail', (tester) async {
    final api = await _pump(tester, const HrPeopleTab());
    expect(find.text('Asha Mussa'), findsOneWidget);
    expect(find.text('Juma Hassan'), findsOneWidget);
    expect(find.text('Accountant · Finance'), findsOneWidget);
    expect(find.text('Probation'), findsWidgets);

    await tester.enterText(find.byType(TextField), 'asha');
    await tester.pump(const Duration(milliseconds: 400));
    await _settle(tester);
    expect(api.employeeQueries.last['search'], 'asha');
    expect(find.text('Juma Hassan'), findsNothing);

    await tester.tap(find.text('Asha Mussa'));
    await _settle(tester);
    expect(find.text('+255711000111'), findsWidgets);
    expect(find.text('asha@example.com'), findsOneWidget);
    await _scrollTo(tester, find.text('Neema Kileo'));
    await _scrollTo(tester, find.text('Halima Mussa'));
  });

  testWidgets('Approvals shows leave and advances and decides an advance at its stage', (tester) async {
    final api = await _pump(tester, const HrApprovalsTab());
    expect(find.text('2 waiting for you'), findsOneWidget);
    expect(find.textContaining('Baraka Ali'), findsOneWidget);
    await _scrollTo(tester, find.textContaining('Juma Hassan'));
    expect(find.textContaining('ADV-0007'), findsOneWidget);

    // Approve the advance from its card.
    await tester.tap(find.widgetWithText(FilledButton, 'Approve').last);
    await _settle(tester);
    await tester.enterText(find.byType(TextField).last, 'Fine by HR');
    await tester.tap(find.widgetWithText(FilledButton, 'Approve').last);
    await _settle(tester);
    final post = api.posts.singleWhere((p) => p.$1 == '/advances/a1/decide');
    expect(post.$2, {'stage': 'HR', 'decision': 'APPROVED', 'comment': 'Fine by HR'});
  });

  testWidgets('the standalone advance screen lists the queue', (tester) async {
    await _pump(tester, const AdvanceApprovalsScreen());
    expect(find.text('Salary advances to approve'), findsOneWidget);
    expect(find.textContaining('ADV-0007'), findsOneWidget);
  });
}
