import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fl_chart/fl_chart.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/core/sync.dart';
import 'package:fleetops_mobile/features/approvals/approvals_data.dart';
import 'package:fleetops_mobile/features/notifications/notification_links.dart';
import 'package:fleetops_mobile/features/notifications/notifications.dart';
import 'package:fleetops_mobile/features/procurement/procurement_data.dart';
import 'package:fleetops_mobile/features/procurement/procurement_home.dart';
import 'package:fleetops_mobile/features/procurement/procurement_screens.dart';
import 'package:fleetops_mobile/features/procurement/procurement_value_screen.dart';
import 'package:fleetops_mobile/features/procurement/purchasing_registers.dart';
import 'package:fleetops_mobile/features/procurement/receiving_screens.dart';
import 'package:fleetops_mobile/features/shell/role_home.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

Map<String, dynamic> _lane(String status, String label, [String tone = 'default']) => {'status': status, 'label': label, 'tone': tone};
Map<String, dynamic> _tracker({String stage = 'DELIVERY', Map<String, dynamic>? next, bool delayed = false}) => {
      'stage': stage, 'delayed': delayed, 'progressPct': 40,
      'approval': _lane('APPROVED', 'Approved', 'success'), 'procurement': _lane('ORDERED', 'Ordered: PO-1', 'success'),
      'delivery': _lane('AWAITING', 'Expected 2026-12-20', 'info'), 'payment': _lane('NOT_DUE', 'Nothing due yet'), 'issuance': _lane('NOT_YET', 'Not yet'),
      'next': next ?? {'action': 'Receive the goods', 'who': 'STORES'},
    };
Map<String, dynamic> _request({String id = 'pr1', String number = 'PRQ-2026-00001', Map<String, dynamic>? tracker, Map<String, dynamic>? can, String? officerId}) => {
      'id': id, 'number': number, 'status': 'ORDERED', 'departmentLabel': 'SHEQ', 'categoryLabel': 'PPE & safety', 'currency': 'TZS', 'estimatedTotal': 1000,
      'requestedByName': 'Asha M', 'officerId': officerId, 'officerName': officerId == null ? null : 'Ben K', 'justification': 'Boots for the new loaders',
      'source': {'label': 'SHEQ case SR-2026-000007'},
      'lines': [{'id': 'l1', 'description': 'Safety boots', 'unit': 'pairs', 'quantity': 10, 'inStock': 12}],
      'orders': [{'id': 'o1', 'number': 'PO-1', 'supplierName': 'Safe Ltd', 'expectedAt': '2026-12-20'}],
      'tracker': tracker ?? _tracker(), 'can': can ?? {'assign': true, 'comment': true, 'confirmReceipt': false},
      'timeline': [
        {'id': 'e1', 'kind': 'EVENT', 'action': 'ASSIGNED', 'at': '2026-12-11T08:00:00Z', 'by': 'Ben K', 'text': 'Ben K'},
        {'id': 'c1', 'kind': 'COMMENT', 'at': '2026-12-12T08:00:00Z', 'by': 'Asha M', 'text': 'Size 42 please'},
      ],
    };

Map<String, dynamic> _order({String id = 'po1', String number = 'PO-2026-00001', String supplier = 'Parts Ltd', String expectedAt = '2026-12-01', List<Map<String, dynamic>> receipts = const []}) => {
      'id': id, 'number': number, 'status': 'PARTIALLY_RECEIVED', 'supplierName': supplier, 'currency': 'TZS', 'expectedAt': expectedAt, 'outstandingValue': 10000,
      'warehouse': {'name': 'Main store'}, 'requisition': {'id': 'pr1', 'number': 'PRQ-2026-00001'},
      'lines': [
        {'id': 'ol1', 'description': 'Brake pad', 'unit': 'pcs', 'itemId': 'pad', 'quantity': 10, 'receivedQty': 0, 'due': 10, 'unitCost': 1000},
        {'id': 'ol2', 'description': 'Drum skimming', 'unit': 'job', 'quantity': 1, 'receivedQty': 1, 'due': 0, 'unitCost': 5000},
      ],
      'receipts': receipts,
    };

/// Server double for /procurement and Stores receiving.
class _Api extends ApiClient {
  _Api({this.detail, this.receipts = const [], this.queue}) : super(TokenStore());
  final Map<String, dynamic>? detail;
  final List<Map<String, dynamic>> receipts;
  final List<Map<String, dynamic>>? queue;
  final posts = <(String, Map<String, dynamic>)>[];

  @override
  Future<dynamic> get(String path, {Map<String, dynamic>? query, bool cache = true, Duration? timeout, bool fresh = false, bool fallbackToCache = true}) async {
    switch (path) {
      case '/procurement/meta':
        return {
          'departments': [{'value': 'SHEQ', 'label': 'SHEQ'}, {'value': 'FLEET', 'label': 'Fleet & Transport'}],
          'categories': [{'value': 'PPE', 'label': 'PPE & safety'}, {'value': 'OTHER', 'label': 'Other'}],
          'myDepartment': 'SHEQ', 'isProcurement': false,
        };
      case '/procurement/requests/mine':
        return [
          _request(),
          _request(id: 'pr2', number: 'PRQ-2026-00002', tracker: _tracker(stage: 'HANDOVER', next: {'action': 'Confirm receipt', 'who': 'REQUESTER'})),
          _request(id: 'pr3', number: 'PRQ-2026-00003', tracker: _tracker(stage: 'DONE')..remove('next')),
        ];
      case '/procurement/queue':
        return queue ?? [_request(), _request(id: 'pr4', number: 'PRQ-2026-00004', officerId: 'b1', tracker: _tracker(delayed: true, next: {'action': 'Chase the late delivery', 'who': 'STORES'}))];
      case '/procurement/requests/pr1':
        return detail ?? _request();
      case '/stores/procurement/overview':
        return {'can': {'receive': true}, 'settings': {'lpoValidDays': 21}, 'rejectReasons': [{'value': 'DAMAGED', 'label': 'Damaged'}, {'value': 'WRONG_ITEM', 'label': 'Wrong item or specification'}]};
      case '/stores/purchase-orders':
        return [
          _order(),
          _order(id: 'po2', number: 'PO-2026-00002', supplier: 'Spares Co', expectedAt: '2099-01-01'),
          if (query?['status'] != 'OPEN')
            {..._order(id: 'po3', number: 'PO-2026-00003'), 'status': 'RECEIVED'},
        ];
      case '/stores/suppliers':
        return {'suppliers': [
          {'id': 'v1', 'name': 'Parts Ltd', 'status': 'ACTIVE', 'performance': {'orders': 2, 'onTimePct': 80}},
          {'id': 'v2', 'name': 'Spares Co', 'status': 'ON_HOLD', 'profile': {'statusReason': 'Terms under review'}},
        ], 'unregistered': [{'name': 'Counter Sales'}]};
      case '/stores/purchase-orders/po1':
        return _order(receipts: receipts);
    }
    return <dynamic>[];
  }

  @override
  Future<dynamic> post(String path, [Object? body, Map<String, String>? headers]) async {
    posts.add((path, Map<String, dynamic>.from((body ?? const {}) as Map)));
    if (path.endsWith('/receive')) return {'receipt': {'id': 'g9', 'number': 'GRN-2026-00009'}};
    return {'id': 'pr9', 'number': 'PRQ-2026-00009'};
  }
}

Session _session(ApiClient api, {String role = 'SHEQ_OFFICER', Map<String, dynamic> modules = const {'fleet': true}, bool storeKeeper = false}) => Session(api)
  ..user = {
    'role': role, 'firstName': 'Asha', 'lastName': 'M',
    'fleetPermissions': <String>[], 'permissions': <String>[], 'hrPermissions': <String>[],
    'modules': modules, 'storeKeeper': storeKeeper,
  };

Future<_Api> _pump(WidgetTester tester, Widget child, {Map<String, dynamic>? detail, List<Map<String, dynamic>> receipts = const [], String role = 'SHEQ_OFFICER', List<Map<String, dynamic>>? queue}) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 2.75;
  addTearDown(tester.view.reset);
  final api = _Api(detail: detail, receipts: receipts, queue: queue);
  final session = _session(api, role: role);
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
  for (var i = 0; i < 20; i++) {
    await tester.pump(const Duration(milliseconds: 150));
  }
  final error = tester.takeException();
  if (error != null) fail(error is FlutterError ? error.toStringDeep() : '$error');
  return api;
}

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 12; i++) {
    await tester.pump(const Duration(milliseconds: 150));
  }
}

void main() {
  setUpAll(initializeDateFormatting);

  test('every department sees procurement; buyers and Stores see the queue', () {
    final api = _Api();
    expect(_session(api).procurementOn, isTrue); // follows Workshop: on unless switched off
    expect(_session(api, modules: {'stores': false}).procurementOn, isFalse);
    expect(_session(api, role: 'WORKSHOP_MANAGER').procurementQueue, isTrue);
    expect(_session(api, role: 'EMPLOYEE', storeKeeper: true).procurementQueue, isTrue);
    expect(_session(api, role: 'DRIVER').procurementQueue, isFalse);
    expect(_session(api, role: 'HR_MANAGER').procurementQueue, isFalse);
  });

  test('a supplier choice is a purchase item in the approvals inbox', () {
    expect(isPurchaseItem({'kind': 'PURCHASE_AWARD'}), isTrue);
    expect(isAwardItem({'kind': 'PURCHASE_AWARD'}), isTrue);
    expect(isAwardItem({'kind': 'PURCHASE_REQUISITION'}), isFalse);
  });

  test('counts open, late and waiting-on-the-requester requests', () {
    final c = purchaseCounts([
      {'tracker': _tracker()},
      {'tracker': _tracker(delayed: true)},
      {'tracker': _tracker(stage: 'HANDOVER', next: {'who': 'REQUESTER'})},
      {'tracker': _tracker(stage: 'DONE')},
    ]);
    expect(c, {'open': 3, 'late': 1, 'needsYou': 1, 'done': 1});
    expect(purchaseWhat({'lines': [{'description': 'Boots'}, {'description': 'Gloves'}]}), 'Boots +1');
  });

  testWidgets('my purchase requests: open ones first, and what needs me', (tester) async {
    await _pump(tester, const MyPurchaseRequestsScreen());
    expect(find.textContaining('PRQ-2026-00001'), findsOneWidget);
    expect(find.textContaining('PRQ-2026-00002'), findsOneWidget);
    expect(find.textContaining('PRQ-2026-00003'), findsNothing); // done: under Finished
    await tester.tap(find.text('Needs you'));
    await _settle(tester);
    expect(find.textContaining('PRQ-2026-00001'), findsNothing);
    expect(find.textContaining('PRQ-2026-00002'), findsOneWidget);
    expect(find.textContaining('Next: Confirm receipt'), findsOneWidget);
  });

  testWidgets('the queue shows every department, late and unassigned', (tester) async {
    await _pump(tester, const PurchaseQueueScreen());
    expect(find.textContaining('PRQ-2026-00004'), findsOneWidget);
    await tester.tap(find.text('Not assigned'));
    await _settle(tester);
    expect(find.textContaining('PRQ-2026-00004'), findsNothing); // Ben has it
    expect(find.textContaining('PRQ-2026-00001'), findsOneWidget);
  });

  testWidgets('one request: where it stands, what is bought, and taking it', (tester) async {
    final api = await _pump(tester, const PurchaseRequestScreen(id: 'pr1'));
    expect(find.text('Expected 2026-12-20'), findsOneWidget);
    expect(find.text('Ordered: PO-1'), findsOneWidget);
    expect(find.textContaining('Next: Receive the goods'), findsOneWidget);
    expect(find.text('Safety boots'), findsOneWidget);
    expect(find.text('In store 12'), findsOneWidget);
    expect(find.text('From: SHEQ case SR-2026-000007'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Size 42 please'), 200, scrollable: find.byType(Scrollable).first);
    expect(find.text('Officer assigned'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Take it'), -200, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Take it'));
    await _settle(tester);
    expect(api.posts.single.$1, '/procurement/requests/pr1/assign');
  });

  testWidgets('the requester confirms receipt once delivered', (tester) async {
    await _pump(tester, const PurchaseRequestScreen(id: 'pr1'), detail: _request(officerId: 'b1', can: {'assign': false, 'comment': true, 'confirmReceipt': true}, tracker: _tracker(stage: 'HANDOVER', next: {'action': 'Confirm receipt', 'who': 'REQUESTER'})));
    expect(find.text('Take it'), findsNothing);
    expect(find.text('Confirm receipt'), findsWidgets);
  });

  testWidgets('a new request checks each line and why, then goes for approval', (tester) async {
    final api = await _pump(tester, Builder(builder: (context) => Scaffold(body: Consumer(builder: (context, ref, _) => Center(child: TextButton(onPressed: () => openNewPurchaseRequest(context, ref), child: const Text('open')))))));
    await tester.tap(find.text('open'));
    await _settle(tester);
    expect(find.text('For department'), findsOneWidget);
    await tester.enterText(find.byKey(const Key('what-0')), 'Reflective vests');
    await tester.enterText(find.byKey(const Key('qty-0')), '20');
    await tester.enterText(find.byKey(const Key('cost-0')), '15000');
    await tester.scrollUntilVisible(find.text('Send for approval'), 200, scrollable: find.byType(Scrollable).last);
    await tester.tap(find.text('Send for approval'));
    await _settle(tester);
    expect(find.text('Say why it is needed'), findsOneWidget);
    expect(api.posts, isEmpty);
    await tester.enterText(find.byKey(const Key('why')), 'New loaders start Monday');
    await tester.ensureVisible(find.text('Send for approval'));
    await _settle(tester);
    await tester.tap(find.text('Send for approval'));
    await _settle(tester);
    final post = api.posts.single;
    expect(post.$1, '/procurement/requests');
    expect(post.$2, containsPair('requestingDepartment', 'SHEQ'));
    expect(post.$2['lines'], [{'description': 'Reflective vests', 'quantity': 20.0, 'estUnitCost': 15000.0}]);
  });

  testWidgets('a procurement notice opens the request on the phone', (tester) async {
    await _pump(tester, Builder(builder: (context) => Scaffold(body: Center(child: TextButton(
      onPressed: () => openNotificationLink(context, '/procurement/requests?open=pr1', role: 'COMPLIANCE_OFFICER'),
      child: const Text('notice'),
    )))));
    await tester.tap(find.text('notice'));
    await _settle(tester);
    expect(find.byType(PurchaseRequestScreen), findsOneWidget);
  });

  test('a delivery line: accepted is delivered less rejected, never more than due, and a rejection needs its reason', () {
    final l = DeliveryLine(orderLineId: 'ol1', due: 10, delivered: 10);
    expect(l.problem, isNull);
    expect(l.toBody(), {'orderLineId': 'ol1', 'quantity': 10.0});
    l.rejected = 2;
    expect(l.accepted, 8);
    expect(l.problem, 'Say why it was rejected');
    l.reason = 'DAMAGED';
    l.note = ' crushed boxes ';
    expect(l.problem, isNull);
    expect(l.toBody(), {'orderLineId': 'ol1', 'quantity': 10.0, 'rejectedQty': 2.0, 'rejectReason': 'DAMAGED', 'rejectNote': 'crushed boxes'});
    expect(DeliveryLine(orderLineId: 'x', due: 2, delivered: 4).problem, startsWith('Only 2 more is due'));
    expect(DeliveryLine(orderLineId: 'x', due: 2, delivered: 4, rejected: 2, reason: 'DAMAGED').problem, isNull); // the extra was rejected
    expect(DeliveryLine(orderLineId: 'x', due: 2, delivered: 1, rejected: 3, reason: 'DAMAGED').problem, 'Rejected cannot be more than delivered');
    expect(inspectionOf([DeliveryLine(orderLineId: 'a', due: 1, delivered: 1)]), 'ACCEPTED');
    expect(inspectionOf([DeliveryLine(orderLineId: 'a', due: 2, delivered: 2, rejected: 1, reason: 'X')]), 'PARTIAL');
    expect(inspectionOf([DeliveryLine(orderLineId: 'a', due: 2, delivered: 2, rejected: 2, reason: 'X')]), 'REJECTED');
  });

  test('buyers and store keepers receive goods', () {
    final api = _Api();
    expect(_session(api, role: 'WORKSHOP_MANAGER').goodsReceiving, isTrue);
    expect(_session(api, role: 'EMPLOYEE', storeKeeper: true).goodsReceiving, isTrue);
    expect(_session(api, role: 'SHEQ_OFFICER').goodsReceiving, isFalse);
    expect(_session(api, role: 'WORKSHOP_MANAGER', modules: {'stores': false}).goodsReceiving, isFalse);
  });

  testWidgets('open orders to receive, late ones flagged', (tester) async {
    await _pump(tester, const GoodsReceivingScreen(), role: 'WORKSHOP_MANAGER');
    expect(find.textContaining('PO-2026-00001 · Parts Ltd'), findsOneWidget);
    expect(find.textContaining('Late'), findsOneWidget);
    expect(find.textContaining('1 line due'), findsWidgets);
    await tester.enterText(find.byType(TextField).first, 'spares');
    await _settle(tester);
    expect(find.textContaining('PO-2026-00001'), findsNothing);
  });

  testWidgets('inspecting a delivery: rejecting part needs a reason, then only the accepted goes in', (tester) async {
    final api = await _pump(tester, const ReceiveOrderScreen(id: 'po1'), role: 'WORKSHOP_MANAGER');
    expect(find.text('Brake pad'), findsOneWidget);
    expect(find.text('Drum skimming'), findsNothing); // nothing due on it
    await tester.enterText(find.byKey(const Key('rejected-ol1')), '2');
    await _settle(tester);
    expect(find.text('Accepted 8 pcs'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Part rejected'), 300, scrollable: find.byType(Scrollable).first);
    expect(find.text('Part rejected'), findsOneWidget);
    await tester.ensureVisible(find.byKey(const Key('record-receipt')));
    await _settle(tester);
    await tester.tap(find.byKey(const Key('record-receipt')));
    await _settle(tester);
    expect(find.text('Say why it was rejected'), findsWidgets);
    expect(api.posts, isEmpty);
    await tester.ensureVisible(find.text('Damaged'));
    await _settle(tester);
    await tester.tap(find.text('Damaged'));
    await tester.enterText(find.byKey(const Key('inspection-notes')), 'Counted and checked');
    await _settle(tester);
    await tester.ensureVisible(find.byKey(const Key('record-receipt')));
    await _settle(tester);
    await tester.tap(find.byKey(const Key('record-receipt')));
    await _settle(tester);
    final post = api.posts.single;
    expect(post.$1, '/stores/purchase-orders/po1/receive');
    expect(post.$2['lines'], [{'orderLineId': 'ol1', 'quantity': 10.0, 'rejectedQty': 2.0, 'rejectReason': 'DAMAGED'}]);
    expect(post.$2['inspectionNotes'], 'Counted and checked');
  });

  testWidgets('rejected goods are recorded as returned to the supplier', (tester) async {
    final api = await _pump(tester, const ReceiveOrderScreen(id: 'po1'), role: 'WORKSHOP_MANAGER', receipts: [
      {'id': 'g1', 'number': 'GRN-2026-00001', 'value': 8000, 'currency': 'TZS', 'receivedAt': '2026-12-10T08:00:00Z', 'inspectionStatus': 'PARTIAL', 'inspectionNotes': 'Two boxes crushed',
        'lines': [{'id': 'gl1', 'orderLineId': 'ol1', 'quantity': 8, 'rejectedQty': 2, 'rejectReason': 'Damaged: crushed boxes', 'returnStatus': 'TO_RETURN'}]},
    ]);
    await tester.scrollUntilVisible(find.text('Returned to supplier'), 300, scrollable: find.byType(Scrollable).first);
    expect(find.textContaining('2 Brake pad rejected: Damaged: crushed boxes · to return to the supplier'), findsOneWidget);
    await tester.ensureVisible(find.text('Returned to supplier'));
    await _settle(tester);
    await tester.tap(find.text('Returned to supplier'));
    await _settle(tester);
    await tester.enterText(find.byType(TextField).last, 'RN-55');
    await tester.tap(find.text('Record return'));
    await _settle(tester);
    expect(api.posts.single.$1, '/stores/goods-receipts/g1/returned');
    expect(api.posts.single.$2, {'reference': 'RN-55'});
  });

  test('the procurement team gets its own home: queue, receiving for buyers, approvals for the manager', () {
    final api = _Api();
    for (final role in ['PROCUREMENT_MANAGER', 'PROCUREMENT_OFFICER', 'PROCUREMENT_TRAINEE']) {
      expect(personaFor(_session(api, role: role)), Persona.procurement);
    }
    expect(_session(api, role: 'PROCUREMENT_MANAGER').goodsReceiving, isTrue);
    expect(_session(api, role: 'PROCUREMENT_OFFICER').goodsReceiving, isTrue);
    expect(_session(api, role: 'PROCUREMENT_TRAINEE').goodsReceiving, isFalse);
    expect(_session(api, role: 'PROCUREMENT_TRAINEE').procurementQueue, isTrue);
    // With Stores & Procurement switched off they fall back to the general home.
    expect(personaFor(_session(api, role: 'PROCUREMENT_OFFICER', modules: {'stores': false})), Persona.general);
  });

  test('the procurement dashboard: open requests by stage, late, unassigned, departments and value', () {
    final s = procurementSummary([
      {'tracker': _tracker(stage: 'APPROVAL'), 'departmentLabel': 'Workshop', 'estimatedTotal': 100, 'currency': 'TZS'},
      {'tracker': _tracker(stage: 'SOURCING', delayed: true), 'departmentLabel': 'Workshop', 'estimatedTotal': 50, 'currency': 'TZS', 'officerId': 'u1'},
      {'tracker': _tracker(stage: 'DELIVERY'), 'departmentLabel': 'ICT', 'estimatedTotal': 9, 'currency': 'USD', 'officerId': 'u2'},
      {'tracker': _tracker(stage: 'DONE'), 'departmentLabel': 'ICT', 'estimatedTotal': 999},
    ]);
    expect(s.byStage, {'APPROVAL': 1, 'SOURCING': 1, 'DELIVERY': 1, 'HANDOVER': 0});
    expect((s.open, s.late, s.unassigned, s.done), (3, 1, 1, 1));
    expect(s.byDepartment, [('Workshop', 2), ('ICT', 1)]);
    expect((s.currency, s.openValue), ('TZS', 150));
    expect(procurementSummary(const []).currency, isNull);
  });

  testWidgets('the procurement dashboard charts open requests and opens the matching queue', (tester) async {
    await _pump(tester, const ProcurementHomeTab(), queue: [
      _request(),
      {..._request(id: 'pr4', number: 'PRQ-2026-00004', tracker: _tracker(delayed: true)), 'departmentLabel': 'Workshop'},
      _request(id: 'pr5', number: 'PRQ-2026-00005', tracker: _tracker(stage: 'APPROVAL')),
    ]);
    tester.view.physicalSize = const Size(880, 2200);
    await _settle(tester);
    expect(tester.widget<PieChart>(find.byType(PieChart)).data.sections.map((section) => section.value), [1, 2]);

    await tester.tap(find.text('Awaiting approval'));
    await _settle(tester);
    expect(tester.widget<PurchaseQueueScreen>(find.byType(PurchaseQueueScreen)).initialFilter, 'APPROVAL');
    expect(find.textContaining('PRQ-2026-00005'), findsOneWidget);
    expect(find.textContaining('PRQ-2026-00004'), findsNothing);
    Navigator.of(tester.element(find.byType(PurchaseQueueScreen))).pop();
    await _settle(tester);

    await tester.scrollUntilVisible(find.text('Workshop'), 180, scrollable: find.byType(Scrollable).first);
    await _settle(tester);
    await tester.tap(find.text('Workshop'));
    await _settle(tester);
    expect(find.widgetWithText(InputChip, 'Workshop'), findsOneWidget);
    expect(find.textContaining('PRQ-2026-00004'), findsOneWidget);
    expect(find.textContaining('PRQ-2026-00005'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('procurement value separates currencies and opens the ICT category', (tester) async {
    final order = {'id': 'po-ict', 'status': 'RECEIVED', 'currency': 'USD', 'total': 120.50};
    final rows = [
      {
        ..._request(id: 'ict1', number: 'PRQ-ICT-001', tracker: _tracker(stage: 'DONE')),
        'category': 'ICT', 'categoryLabel': 'ICT equipment & software',
        'currency': 'USD', 'estimatedTotal': 150, 'orders': [order],
      },
      {
        ..._request(id: 'ict2', number: 'PRQ-ICT-002'),
        'category': 'ICT', 'categoryLabel': 'ICT equipment & software',
        'currency': 'TZS', 'estimatedTotal': 60000,
        'orders': [order, {'id': 'po-cancelled', 'status': 'CANCELLED', 'currency': 'USD', 'total': 500}],
      },
      {..._request(id: 'parts', number: 'PRQ-PARTS-003'), 'category': 'PARTS', 'categoryLabel': 'Spare parts'},
      {..._request(id: 'cancelled', number: 'PRQ-ICT-004', tracker: _tracker(stage: 'CANCELLED')), 'category': 'ICT', 'estimatedTotal': 999999},
    ];
    final totals = procurementValueTotals(rows);
    expect(totals.requestCount, 3);
    expect(totals.estimated, {'TZS': 61000, 'USD': 150});
    expect(totals.ordered, {'USD': 120.50});

    await _pump(tester, const ProcurementHomeTab(), role: 'PROCUREMENT_MANAGER', queue: rows);
    final card = find.byType(ProcurementValueCard);
    expect(find.descendant(of: card, matching: find.textContaining('TZS 61,000.00', findRichText: true)), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Total procurement value'), 180, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Total procurement value'));
    await _settle(tester);
    expect(find.byType(ProcurementValueScreen), findsOneWidget);
    expect(find.text('Spare parts'), findsOneWidget);
    await tester.tap(find.text('ICT equipment & software'));
    await _settle(tester);
    expect(find.textContaining('PRQ-ICT-001'), findsOneWidget);
    expect(find.textContaining('PRQ-ICT-002'), findsOneWidget);
    expect(find.textContaining('PRQ-PARTS-003'), findsNothing);
    expect(find.textContaining('PRQ-ICT-004'), findsNothing);
  });

  testWidgets('the queue works as a home tab, with its title and no back bar', (tester) async {
    await _pump(tester, const PurchaseQueueScreen(asTab: true));
    expect(find.text('Procurement queue'), findsOneWidget);
    expect(find.byType(AppBar), findsNothing);
    expect(find.textContaining('PRQ-2026-00004'), findsOneWidget);
  });

  testWidgets('purchasing summaries open the PO, LPO and supplier registers', (tester) async {
    await _pump(tester, const ProcurementHomeTab(), role: 'PROCUREMENT_MANAGER');
    Future<void> open(String title) async {
      await tester.scrollUntilVisible(find.text(title), 180, scrollable: find.byType(Scrollable).first);
      await _settle(tester);
      await tester.tap(find.text(title));
      await _settle(tester);
    }

    await open('Purchase orders (PO)');
    expect(find.text('PO-2026-00003'), findsOneWidget);
    await tester.tap(find.text('PO-2026-00001'));
    await _settle(tester);
    expect(find.text('Open PO PDF'), findsOneWidget);
    expect(find.text('Open LPO PDF'), findsOneWidget);
    Navigator.of(tester.element(find.byType(AppBar))).pop();
    await _settle(tester);
    Navigator.of(tester.element(find.byType(PurchaseOrdersScreen))).pop();
    await _settle(tester);

    await open('Local purchase orders (LPO)');
    expect(find.text('LPO-2026-00001'), findsOneWidget);
    expect(find.textContaining('21 days'), findsOneWidget);
    Navigator.of(tester.element(find.byType(PurchaseOrdersScreen))).pop();
    await _settle(tester);

    await open('Suppliers');
    expect(find.text('Parts Ltd'), findsOneWidget);
    expect(find.text('Counter Sales'), findsOneWidget);
    await tester.tap(find.text('Parts Ltd'));
    await _settle(tester);
    expect(find.text('80%'), findsOneWidget);
  });
}
