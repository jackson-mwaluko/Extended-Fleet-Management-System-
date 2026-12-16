import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/core/sync.dart';
import 'package:fleetops_mobile/features/ai/ai_data.dart';
import 'package:fleetops_mobile/features/approvals/approvals_data.dart';
import 'package:fleetops_mobile/features/notifications/notifications.dart';
import 'package:fleetops_mobile/features/treasury/treasury_reports_screen.dart';
import 'package:fleetops_mobile/features/treasury/treasury_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

/// Server double for /treasury and the approvals inbox.
class _Api extends ApiClient {
  _Api() : super(TokenStore());
  final posts = <(String, Map<String, dynamic>)>[];
  final reportQueries = <Map<String, dynamic>>[];

  static const _release = {
    'id': 'tp1', 'kind': 'PAYMENT_RELEASE', 'actionPath': '/treasury/payments/tp1/release', 'number': 'TP-2026-00001', 'description': 'EXP-0007 · TANESCO',
    'amount': 210000, 'currency': 'TZS', 'payee': 'TANESCO', 'done': 0, 'total': 2, 'canAct': true,
    'levels': [{'step': 1, 'label': 'Treasury Manager', 'done': false}, {'step': 2, 'label': 'Group CFO', 'done': false}],
    'waitingFor': {'step': 1, 'label': 'Treasury Manager', 'people': <dynamic>[]}, 'approvals': <dynamic>[],
  };

  @override
  Future<dynamic> get(String path, {Map<String, dynamic>? query, bool cache = true, Duration? timeout, bool fresh = false, bool fallbackToCache = true}) async {
    switch (path) {
      case '/ai/assistant':
        return {'enabled': query?['module'] == 'treasury', 'module': query?['module']};
      case '/approvals/inbox':
        return {'mine': [_release], 'others': <dynamic>[]};
      case '/treasury/dashboard':
        return {'enabled': true, 'cash': {'TZS': 10000000}, 'available': {'TZS': 6500000}, 'committed': {'TZS': 3500000}, 'awaitingTreasury': {'count': 4}};
      case '/treasury/liquidity/alerts':
        return [{'id': 'a1', 'severity': 'CRITICAL', 'title': 'Repayment overdue: Truck loan', 'message': '1 instalment past due.', 'company': 'Haulage Co'}];
      case '/treasury/reports/centre/options':
        return {
          'companies': [{'id': 'co1', 'name': 'Haulage Co'}],
          'periods': [{'key': 'today', 'label': 'Today'}, {'key': 'this_month', 'label': 'This month'}, {'key': 'custom', 'label': 'Custom dates'}],
          'payments': {'stages': [{'key': 'PAID', 'label': 'Paid', 'group': 'completed'}, {'key': 'FAILED', 'label': 'Failed at the bank', 'group': 'rejected'}], 'kinds': <dynamic>[], 'dateBy': <dynamic>[]},
          'requests': {'stages': [{'key': 'REJECTED', 'label': 'Rejected', 'group': 'rejected'}], 'kinds': <dynamic>[], 'dateBy': <dynamic>[]},
          'groupBy': [{'key': 'day', 'label': 'Day'}], 'currencies': ['TZS'],
        };
      case '/treasury/reports/centre':
        reportQueries.add(Map<String, dynamic>.from(query ?? const {}));
        final requests = query?['report'] == 'requests';
        return {
          'report': query?['report'], 'total': 1,
          'totals': [{'currency': 'TZS', 'count': 1, 'amount': requests ? 800000 : 210000, 'completed': requests ? 0 : 210000, 'pending': 0, 'rejected': requests ? 800000 : 0}],
          'stages': [requests ? {'key': 'REJECTED', 'label': 'Rejected', 'group': 'rejected', 'count': 1} : {'key': 'PAID', 'label': 'Paid', 'group': 'completed', 'count': 1}],
          'groups': <dynamic>[],
          'rows': [
            requests
                ? {'key': 'r1', 'stage': 'REJECTED', 'stageLabel': 'Rejected', 'number': 'PR-0001', 'beneficiary': 'Tyre World', 'reason': 'Tyres for T100', 'requestedBy': 'Rehema Requester', 'decidedBy': 'Faraji Finance', 'note': 'Get three quotations first', 'amount': 800000, 'paid': 0, 'outstanding': 800000, 'currency': 'TZS', 'date': '2026-12-14'}
                : {'key': 'i1', 'stage': 'PAID', 'stageLabel': 'Paid', 'number': 'EXP-0007', 'payment': 'TP-0001', 'beneficiary': 'TANESCO', 'bank': 'NMB', 'accountNumber': '2001', 'reason': 'Office electricity', 'requestedBy': 'Rehema Requester', 'releasedBy': 'Tom Manager', 'paidFrom': 'CRDB Main', 'amount': 210000, 'currency': 'TZS', 'date': '2026-12-14', 'reference': 'FT-1'},
          ],
        };
      case '/treasury/payments':
        return [{'id': 'tp2', 'number': 'TP-2026-00002', 'name': 'Net salaries December', 'status': 'APPROVED', 'total': 9000000, 'currency': 'TZS'}];
    }
    return <dynamic>[];
  }

  @override
  Future<dynamic> post(String path, [Object? body, Map<String, String>? headers]) async {
    posts.add((path, Map<String, dynamic>.from((body ?? const {}) as Map)));
    return {'ok': true};
  }
}

Future<_Api> _pump(WidgetTester tester, Widget child, {String role = 'TREASURY_MANAGER', bool treasuryOn = true}) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 2.75;
  addTearDown(tester.view.reset);
  final api = _Api();
  final session = Session(api)
    ..user = {'role': role, if (role.startsWith('TREASURY')) 'baseRole': 'TREASURY', 'firstName': 'Tom', 'lastName': 'Manager', 'fleetPermissions': <String>[], 'permissions': <String>[], 'hrPermissions': <String>[], 'modules': <String, bool>{'treasury': treasuryOn}};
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

  test('payment releases and transfers are Treasury items', () {
    expect(isTreasuryItem({'kind': 'PAYMENT_RELEASE'}), isTrue);
    expect(isTreasuryItem({'kind': 'TREASURY_TRANSFER'}), isTrue);
    expect(isTreasuryItem({'kind': 'PAYMENT_REQUEST'}), isFalse);
  });

  test('a Treasury officer asks the AI about Treasury where the module is on', () {
    final s = Session(_Api())..user = {'role': 'TREASURY_MANAGER', 'baseRole': 'TREASURY', 'modules': <String, bool>{'treasury': true}};
    expect(aiModuleFor(s), 'treasury');
    s.user = {'role': 'TREASURY_MANAGER', 'baseRole': 'TREASURY', 'modules': <String, bool>{'treasury': false}};
    expect(aiModuleFor(s), isNot('treasury'));
    expect(aiModules['treasury'], 'Treasury');
  });

  testWidgets('the Treasury card shows releases waiting, only for Treasury roles with the module on', (tester) async {
    await _pump(tester, const Scaffold(body: TreasuryCard()));
    expect(find.text('Treasury'), findsOneWidget);
    expect(find.text('1 waiting for your release'), findsOneWidget);

    await _pump(tester, const Scaffold(body: TreasuryCard()), treasuryOn: false);
    expect(find.text('Treasury'), findsNothing);

    await _pump(tester, const Scaffold(body: TreasuryCard()), role: 'DRIVER');
    expect(find.text('Treasury'), findsNothing);
  });

  testWidgets('the Treasury screen shows cash, alerts, releases and payments, and releases from the phone', (tester) async {
    final api = await _pump(tester, const TreasuryScreen());
    expect(find.textContaining('Repayment overdue: Truck loan'), findsOneWidget);
    expect(find.byKey(const Key('treasury-ask-ai')), findsOneWidget);
    expect(find.textContaining('TP-2026-00001'), findsOneWidget);
    expect(find.textContaining('Net salaries December', skipOffstage: false), findsOneWidget);

    await tester.ensureVisible(find.textContaining('TP-2026-00001'));
    await tester.tap(find.textContaining('TP-2026-00001'));
    await _settle(tester);
    await tester.tap(find.text('Approve').last);
    await _settle(tester);
    expect(api.posts.map((p) => p.$1), contains('/treasury/payments/tp1/release/approve'));
  });

  testWidgets('Treasury reports: payments and requests, filtered by status, with every detail of a row', (tester) async {
    final api = await _pump(tester, const TreasuryReportsScreen());
    expect(find.textContaining('TANESCO'), findsOneWidget);
    expect(find.textContaining('by Rehema Requester'), findsOneWidget);
    expect(api.reportQueries.first, containsPair('report', 'payments'));
    expect(api.reportQueries.first, containsPair('period', 'this_month'));

    await tester.tap(find.text('Completed'));
    await _settle(tester);
    expect(api.reportQueries.last, containsPair('status', 'completed'));

    await tester.tap(find.textContaining('TANESCO'));
    await _settle(tester);
    expect(find.text('Tom Manager'), findsOneWidget);
    expect(find.text('NMB · 2001'), findsOneWidget);
    expect(find.text('CRDB Main'), findsOneWidget);
    Navigator.of(tester.element(find.text('Tom Manager'))).pop();
    await _settle(tester);

    await tester.tap(find.text('Requests'));
    await _settle(tester);
    expect(api.reportQueries.last, containsPair('report', 'requests'));
    expect(api.reportQueries.last.containsKey('status'), isFalse);
    expect(find.textContaining('Get three quotations first'), findsOneWidget);
    expect(find.byKey(const Key('report-pdf')), findsOneWidget);
    expect(find.byKey(const Key('report-excel')), findsOneWidget);
  });

  testWidgets('the Treasury screen leads to the reports', (tester) async {
    await _pump(tester, const TreasuryScreen());
    expect(find.byKey(const Key('treasury-reports')), findsOneWidget);
    expect(find.text('Treasury reports'), findsOneWidget);
  });
}
