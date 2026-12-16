import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/json.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/core/sync.dart';
import 'package:fleetops_mobile/features/common/staff_me_tab.dart';
import 'package:fleetops_mobile/features/hr/my_advances_screen.dart';
import 'package:fleetops_mobile/features/hr/my_payslips_screen.dart';
import 'package:fleetops_mobile/features/hr/self_service_data.dart';
import 'package:fleetops_mobile/features/notifications/notifications.dart';
import 'package:fleetops_mobile/features/sheq/my_sheq_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

Session _session(String role, List<String> hr, {bool hrOn = true}) => Session(ApiClient(TokenStore()))
  ..user = {
    'role': role, 'firstName': 'Neema', 'lastName': 'Saidi',
    'fleetPermissions': <String>[], 'permissions': <String>[], 'hrPermissions': hr,
    'modules': {'fleet': true, if (hrOn) 'hr': true},
  };

const _allSelf = ['advance.self.view', 'advance.self.apply', 'loan.self.apply'];

final Json _payslip = asJson({
  'id': 'ps1', 'number': 'PS-2026-11-0001-0007', 'netPay': '712000.00', 'generatedAt': '2026-11-28T08:00:00Z',
  'data': {
    'period': 'November 2026', 'periodCode': '2026-11', 'currency': 'TZS', 'payrollName': 'Neema Saidi', 'employeeNo': 'E-0007',
    'department': 'Operations', 'paymentMethod': 'BANK_TRANSFER', 'bankAccountMasked': '****4321',
    'earnings': [{'name': 'Basic salary', 'amount': 900000}, {'name': 'Housing allowance', 'amount': 50000}],
    'deductions': [{'name': 'PAYE', 'amount': 128000, 'statutory': true}, {'name': 'NSSF', 'amount': 95000, 'statutory': true}, {'name': 'Staff loan', 'amount': 15000, 'statutory': false}],
    'employerContributions': [{'name': 'NSSF (employer)', 'amount': 95000}],
    'gross': 950000, 'net': 712000, 'ytd': {'gross': 10450000, 'taxable': 9400000, 'paye': 1408000, 'nssf': 1045000, 'net': 7832000},
  },
});
final Json _octPayslip = asJson({'id': 'ps0', 'number': 'PS-2026-10-0001-0007', 'netPay': '700500.00', 'generatedAt': '2026-10-28T08:00:00Z', 'data': {'period': 'October 2026', 'currency': 'TZS'}});

final _advances = [
  {'id': 'a1', 'reference': 'SA-2026-000101', 'status': 'PENDING_HR', 'requestedAmount': '300000.00', 'approvedAmount': '300000.00', 'numberOfInstallments': 3, 'outstanding': '300000.00', 'createdAt': '2026-12-01T09:00:00Z', 'approvals': [], 'recoveries': []},
  {'id': 'a0', 'reference': 'SA-2026-000042', 'status': 'PARTIALLY_RECOVERED', 'requestedAmount': '200000.00', 'approvedAmount': '200000.00', 'numberOfInstallments': 2, 'outstanding': '100000.00', 'createdAt': '2026-09-01T09:00:00Z', 'approvals': [], 'recoveries': []},
];
final _loans = [
  {'id': 'l1', 'reference': 'LN-2026-000555', 'status': 'ACTIVE', 'principal': '1200000.00', 'totalPayable': '1200000.00', 'installment': '200000.00', 'outstanding': '800000.00', 'numberOfInstallments': 6, 'loanType': {'name': 'School fees'}, 'createdAt': '2026-08-01T09:00:00Z'},
];

Json _preview({required bool masked}) => asJson({
      'masked': masked,
      'context': {'basicSalary': masked ? null : 900000, 'existingOutstanding': 100000, 'outstandingLoans': 800000, 'limitPercent': 50, 'policy': {'maxRecoveryPeriods': 6}},
      'assessment': {
        'eligibility': {'eligible': true, 'reasons': []},
        'maxEligible': masked ? null : '350000.00',
        'installment': '0.00', 'numberOfInstallments': 1, 'netDisbursed': '0.00', 'adminFee': '0.00',
      },
    });

Future<void> _pump(WidgetTester tester, Session session, Widget child, {bool masked = false}) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 2.75;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(ProviderScope(
    overrides: [
      sessionProvider.overrideWithValue(session),
      stringsProvider.overrideWithValue(Strings.empty),
      notificationsProvider.overrideWith((ref) async => []),
      mySheqScheduleProvider.overrideWith((ref) async => <String, dynamic>{}),
      syncProvider.overrideWithValue(SyncService(session.api, null)),
      myPayslipsProvider.overrideWith((ref) async => [_payslip, _octPayslip]),
      payslipProvider.overrideWith((ref, id) async => _payslip),
      myAdvancesProvider.overrideWith((ref) async => _advances),
      myLoansProvider.overrideWith((ref) async => _loans),
      advancePreviewProvider.overrideWith((ref, q) async => _preview(masked: masked)),
      selfLoanTypesProvider.overrideWith((ref) async => [{'id': 't1', 'name': 'School fees', 'interestMethod': 'INTEREST_FREE', 'maxInstallments': 12}]),
      salaryPrivacyProvider.overrideWith((ref) async => {'hasPin': false, 'revealed': false, 'revealMinutes': 10}),
    ],
    child: MaterialApp(theme: ThemeData(useMaterial3: true), home: child),
  ));
  for (var i = 0; i < 20; i++) {
    await tester.pump(const Duration(milliseconds: 150));
  }
  final error = tester.takeException();
  if (error != null) fail(error is FlutterError ? error.toStringDeep() : '$error');
}

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 8; i++) {
    await tester.pump(const Duration(milliseconds: 150));
  }
}

void main() {
  setUpAll(initializeDateFormatting);

  test('gates follow the HR module and self-service permissions', () {
    final staff = _session('ACCOUNTANT', _allSelf);
    expect(staff.payslipsOn, isTrue);
    expect(staff.advancesOn, isTrue);
    expect(staff.advanceApply, isTrue);
    expect(staff.loansOn, isTrue);

    final viewOnly = _session('ACCOUNTANT', ['advance.self.view']);
    expect(viewOnly.advancesOn, isTrue);
    expect(viewOnly.advanceApply, isFalse);
    expect(viewOnly.loansOn, isFalse);

    expect(_session('ACCOUNTANT', const []).payslipsOn, isTrue);
    expect(_session('ACCOUNTANT', const []).selfPayOn, isFalse);
    expect(_session('ACCOUNTANT', _allSelf, hrOn: false).payslipsOn, isFalse);
    expect(_session('ACCOUNTANT', _allSelf, hrOn: false).selfPayOn, isFalse);
    // Drivers keep their own My pay screen.
    expect(_session('DRIVER', _allSelf).payslipsOn, isFalse);
    expect(_session('DRIVER', _allSelf).selfPayOn, isFalse);
  });

  test('helpers: periods, terms and the advance body', () {
    expect(fmtPeriod('2027-01'), 'Jan 2027');
    expect(termsUpTo(6), [1, 3, 6]);
    expect(termsUpTo(null).last, 60);
    expect(termText(24), '2 years');
    expect(advanceBody((amount: 1000, months: 1))['recoveryType'], 'ONE_TIME');
    expect(advanceBody((amount: 1000, months: 3), reason: 'Rent'), {'amount': 1000.0, 'recoveryType': 'MULTIPLE', 'preferredPeriods': 3, 'reason': 'Rent'});
    expect(advanceCancellable('PENDING_FINANCE'), isTrue);
    expect(advanceCancellable('DISBURSED'), isFalse);
  });

  testWidgets('payslip list shows each period with its net pay', (tester) async {
    await _pump(tester, _session('ACCOUNTANT', const []), const MyPayslipsScreen());
    expect(find.text('November 2026'), findsWidgets);
    expect(find.text('October 2026'), findsWidgets);
    expect(find.text('TZS 712,000'), findsWidgets);
    expect(find.text('TZS 700,500'), findsWidgets);
    expect(find.text('Latest net pay'), findsOneWidget);
  });

  testWidgets('payslip detail shows earnings, deductions and net pay', (tester) async {
    await _pump(tester, _session('ACCOUNTANT', const []), PayslipScreen(payslipId: 'ps1', initial: _payslip));
    expect(find.text('Earnings'), findsOneWidget);
    expect(find.text('Basic salary'), findsOneWidget);
    expect(find.text('TZS 900,000.00'), findsOneWidget);
    expect(find.text('Gross pay'), findsOneWidget);
    expect(find.text('TZS 950,000.00'), findsOneWidget);
    expect(find.text('Deductions'), findsOneWidget);
    expect(find.text('PAYE'), findsOneWidget);
    expect(find.text('Statutory'), findsNWidgets(2));
    expect(find.text('TZS 238,000.00'), findsOneWidget); // total deductions
    expect(find.text('TZS 712,000.00'), findsWidgets); // net pay
    await tester.scrollUntilVisible(find.byKey(const Key('payslip-pdf')), 300, scrollable: find.byType(Scrollable).first);
    expect(find.byKey(const Key('payslip-pdf')), findsOneWidget);
    expect(find.byTooltip('Open PDF'), findsOneWidget);
  });

  testWidgets('advances and loans list their statuses and balances', (tester) async {
    await _pump(tester, _session('ACCOUNTANT', _allSelf), const MyAdvancesScreen());
    expect(find.text('Salary advances'), findsOneWidget);
    expect(find.textContaining('SA-2026-000101'), findsOneWidget);
    expect(find.text('Waiting for HR'), findsOneWidget);
    expect(find.text('Being repaid'), findsNWidgets(2)); // advance part-recovered + active loan
    expect(find.text('Loans'), findsOneWidget);
    expect(find.textContaining('School fees'), findsOneWidget);
    expect(find.text('Request'), findsOneWidget);
    expect(find.text('Apply'), findsOneWidget);
    expect(find.byKey(const Key('salary-show')), findsOneWidget);
  });

  testWidgets('view-only staff see advances without the request action, and no loans', (tester) async {
    await _pump(tester, _session('ACCOUNTANT', ['advance.self.view']), const MyAdvancesScreen());
    expect(find.text('Salary advances'), findsOneWidget);
    expect(find.text('Request'), findsNothing);
    expect(find.text('Loans'), findsNothing);
  });

  testWidgets('the request-advance sheet shows the preview limit', (tester) async {
    await _pump(tester, _session('ACCOUNTANT', _allSelf), const MyAdvancesScreen());
    await tester.tap(find.text('Request'));
    await _settle(tester);
    expect(find.text('Request a salary advance'), findsWidgets);
    expect(find.byKey(const Key('advance-preview')), findsOneWidget);
    expect(find.text('Most you can borrow'), findsOneWidget);
    expect(find.text('TZS 350,000'), findsOneWidget);
    expect(find.text('TZS 900,000'), findsOneWidget);
    expect(find.textContaining('You can request up to 50%'), findsOneWidget);
    // The policy allows up to six months.
    expect(find.text('6 months'), findsOneWidget);
    expect(find.text('9 months'), findsNothing);

    await tester.ensureVisible(find.text('Send request'));
    await _settle(tester);
    await tester.tap(find.text('Send request'));
    await _settle(tester);
    expect(find.text('Enter the amount'), findsOneWidget);
  });

  testWidgets('hidden salary figures are masked with a way to reveal them', (tester) async {
    await _pump(tester, _session('ACCOUNTANT', _allSelf), const MyAdvancesScreen(), masked: true);
    await tester.tap(find.text('Request'));
    await _settle(tester);
    expect(find.text('TZS 350,000'), findsNothing);
    expect(find.text('TZS ••••••'), findsNWidgets(2));
    expect(find.text('Salary figures are hidden. Show them with your PIN or app password.'), findsWidgets);
  });

  testWidgets('the Me tab shows the self-service rows only with the permissions', (tester) async {
    await _pump(tester, _session('ACCOUNTANT', _allSelf), const StaffMeTab());
    expect(find.text('My payslips'), findsOneWidget);
    expect(find.text('My advances & loans'), findsOneWidget);
    // Payment requests and the Document Centre are near the top, in their own group.
    expect(find.text('REQUESTS & DOCUMENTS', skipOffstage: false), findsOneWidget);
    expect(find.byKey(const Key('me-payment-requests'), skipOffstage: false), findsOneWidget);
    expect(find.byKey(const Key('me-doc-centre'), skipOffstage: false), findsOneWidget);
    final requestsY = tester.getTopLeft(find.byKey(const Key('me-payment-requests'), skipOffstage: false)).dy;
    expect(requestsY, lessThan(tester.getTopLeft(find.text('My payslips', skipOffstage: false)).dy));

    await _pump(tester, _session('ACCOUNTANT', const []), const StaffMeTab());
    expect(find.text('My payslips'), findsOneWidget);
    expect(find.text('My advances & loans'), findsNothing);

    await _pump(tester, _session('ACCOUNTANT', _allSelf, hrOn: false), const StaffMeTab());
    expect(find.text('My payslips'), findsNothing);
    expect(find.text('My advances & loans'), findsNothing);
  });
}
