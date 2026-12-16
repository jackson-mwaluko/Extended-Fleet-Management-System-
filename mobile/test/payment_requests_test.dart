import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/core/sync.dart';
import 'package:fleetops_mobile/features/notifications/notifications.dart';
import 'package:fleetops_mobile/features/payments/payment_requests_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

/// Server double for /payment-requests/hub.
class _Api extends ApiClient {
  _Api() : super(TokenStore());

  static final _row = {
    'id': 'pr1', 'kind': 'PAYMENT_REQUEST', 'number': 'PR-2026-00042', 'typeLabel': 'Bulk payment', 'payee': '2 beneficiaries', 'description': 'December trip allowances',
    'amount': 400000, 'currency': 'TZS', 'status': 'PARTIALLY_PAID', 'lines': 2, 'canAct': false,
  };

  @override
  Future<dynamic> get(String path, {Map<String, dynamic>? query, bool cache = true, Duration? timeout, bool fresh = false, bool fallbackToCache = true}) async {
    switch (path) {
      case '/payment-requests/hub':
        return {'tab': query?['tab'], 'counts': {'mine': 1, 'approve': 0}, 'rows': [_row]};
      case '/payment-requests/hub/pr1':
        return {
          ..._row, 'createdAt': '2026-12-15T08:00:00Z', 'createdBy': {'name': 'Neema Paul'}, 'lineSummary': {'paid': 1, 'failed': 1, 'total': 2},
          'levels': [{'label': 'Finance Manager', 'done': true}, {'label': 'Group CFO', 'done': true}],
          'approvals': [{'step': 1, 'by': {'name': 'Fatma Ali'}, 'at': '2026-12-15T10:00:00Z'}, {'step': 2, 'by': {'name': 'Cara CFO'}, 'at': '2026-12-15T12:00:00Z'}],
          'lines': [
            {'sequence': 1, 'beneficiaryName': 'Asha Juma', 'bankName': 'NMB', 'accountNumber': '2011', 'amount': 250000, 'state': 'PAID', 'payments': [{'amount': 250000, 'paidAt': '2026-12-16T09:00:00Z', 'reference': 'FT-77'}], 'failures': []},
            {'sequence': 2, 'beneficiaryName': 'Peter Mushi', 'mobileNetwork': 'M-Pesa', 'mobileNumber': '0754123456', 'amount': 150000, 'state': 'FAILED', 'payments': [], 'failures': [{'reason': 'Wallet not registered'}]},
          ],
          'amendments': [{'byFinance': true, 'by': 'Fatma Ali', 'reason': 'Invoice shows 250,000', 'reapproval': false}],
          'steps': [{'label': 'Submitted', 'at': '2026-12-15T08:00:00Z', 'by': 'Neema Paul'}],
        };
    }
    return <dynamic>[];
  }
}

Future<void> _pump(WidgetTester tester, Widget child) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 2.75;
  addTearDown(tester.view.reset);
  final api = _Api();
  final session = Session(api)..user = {'role': 'OPERATIONS_OFFICER', 'firstName': 'Neema', 'fleetPermissions': <String>[], 'permissions': <String>[], 'hrPermissions': <String>[], 'modules': <String, bool>{}};
  await tester.pumpWidget(ProviderScope(
    overrides: [
      sessionProvider.overrideWithValue(session),
      stringsProvider.overrideWithValue(Strings.empty),
      notificationsProvider.overrideWith((ref) async => []),
      syncProvider.overrideWithValue(SyncService(session.api, null)),
    ],
    child: MaterialApp(theme: ThemeData(useMaterial3: true), home: child),
  ));
  for (var i = 0; i < 12; i++) {
    await tester.pump(const Duration(milliseconds: 150));
  }
  final error = tester.takeException();
  if (error != null) fail(error is FlutterError ? error.toStringDeep() : '$error');
}

void main() {
  setUpAll(() => initializeDateFormatting('en'));

  testWidgets('lists my requests and opens one with what Treasury did on each line', (tester) async {
    await _pump(tester, const PaymentRequestsScreen());
    expect(find.textContaining('PR-2026-00042'), findsOneWidget);
    await tester.tap(find.textContaining('PR-2026-00042'));
    for (var i = 0; i < 12; i++) {
      await tester.pump(const Duration(milliseconds: 150));
    }
    expect(find.text('1 of 2 lines paid'), findsOneWidget);
    expect(find.text('1 failed'), findsOneWidget);
    expect(find.textContaining('ref FT-77'), findsOneWidget);
    expect(find.textContaining('Wallet not registered', skipOffstage: false), findsOneWidget);
    expect(find.textContaining('Invoice shows 250,000', skipOffstage: false), findsOneWidget);
  });
}
