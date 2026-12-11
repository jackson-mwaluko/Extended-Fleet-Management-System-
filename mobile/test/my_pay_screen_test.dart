import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/json.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/core/sync.dart';
import 'package:fleetops_mobile/features/driver/my_pay_screen.dart';
import 'package:fleetops_mobile/features/notifications/notifications.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

// The driver's pay screen reads the in-app HR module through /self/payroll.
final Json _payroll = asJson({
  'salary': {'basicSalary': 900000, 'currency': 'TZS', 'effectiveFrom': '2026-01-01', 'components': []},
  'payrollHistory': [
    {'id': 'ps1', 'number': 'PS-2026-11-0001-0001', 'netPay': 712000, 'grossPay': 950000, 'totalDeductions': 238000, 'currency': 'TZS', 'period': {'name': 'November 2026', 'periodCode': '2026-11'}},
  ],
  'loans': [{'id': 'l1', 'reference': 'LN-2026-000001', 'principal': 600000, 'installment': 100000, 'outstanding': 400000, 'status': 'ACTIVE'}],
  'advanceRequests': [],
  'advances': [],
  'leaveBalances': [],
  'leaveRequests': [],
});

void main() {
  setUpAll(initializeDateFormatting);

  testWidgets('shows salary, payslips and loans, and offers advance and loan requests', (tester) async {
    tester.view.physicalSize = const Size(1080, 3400);
    tester.view.devicePixelRatio = 2.75;
    addTearDown(tester.view.reset);
    final session = Session(ApiClient(TokenStore()))
      ..user = {'role': 'DRIVER', 'firstName': 'Juma', 'lastName': 'Ali', 'fleetPermissions': <String>[], 'permissions': <String>[], 'hrPermissions': <String>[], 'modules': {'fleet': true, 'hr': true}};
    await tester.pumpWidget(ProviderScope(
      overrides: [
        sessionProvider.overrideWithValue(session),
        stringsProvider.overrideWithValue(Strings.empty),
        notificationsProvider.overrideWith((ref) async => []),
        syncProvider.overrideWithValue(SyncService(session.api, null)),
        myPayrollProvider.overrideWith((ref) async => _payroll),
      ],
      child: MaterialApp(theme: ThemeData(useMaterial3: true), home: const MyPayScreen()),
    ));
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 150));
    }
    expect(tester.takeException(), isNull);
    expect(find.text('November 2026'), findsOneWidget);
    expect(find.text('LN-2026-000001'), findsOneWidget);
    expect(find.byKey(const Key('request-advance')), findsOneWidget);
    expect(find.byKey(const Key('apply-loan')), findsOneWidget);

    await tester.ensureVisible(find.byKey(const Key('request-advance')));
    await tester.tap(find.byKey(const Key('request-advance')));
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 150));
    }
    expect(find.text('Request a salary advance'), findsWidgets);
    // Repayment is a choice: next payroll or a set term, each cut from payroll.
    expect(find.text('Repay over *'), findsOneWidget);
    expect(find.text('Next payroll'), findsWidgets);
    expect(find.text('Each instalment is cut from your payroll.'), findsOneWidget);
  });
}
