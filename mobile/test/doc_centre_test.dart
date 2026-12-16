import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/core/sync.dart';
import 'package:fleetops_mobile/features/docs/doc_centre.dart';
import 'package:fleetops_mobile/features/notifications/notifications.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

/// Server double for /doc-centre.
class _Api extends ApiClient {
  _Api({this.hasSignature = true}) : super(TokenStore());
  final bool hasSignature;
  bool documentsOnServer = true;
  bool offline = false;
  int meReads = 0;
  final posts = <(String, Map<String, dynamic>)>[];

  static const _doc = {
    'id': 'd1', 'number': 'DOC-TC-2026-000001', 'title': 'Supply agreement', 'category': 'CONTRACT', 'status': 'AWAITING_SIGNATURE',
    'requester': 'Rita Requester', 'signed': 0, 'signers': 2, 'waitingOn': ['Asha M'], 'myTurn': true, 'myAction': 'SIGN',
  };

  @override
  Future<dynamic> get(String path, {Map<String, dynamic>? query, bool cache = true, Duration? timeout, bool fresh = false, bool fallbackToCache = true}) async {
    switch (path) {
      case '/auth/me':
        meReads++;
        if (offline) throw ApiException('No connection');
        return {'id': 'u1', 'role': 'FUEL_MANAGER', 'firstName': 'Asha', 'lastName': 'M', 'modules': {'documents': documentsOnServer}};
      case '/doc-centre/dashboard':
        return {'counts': {'awaiting': 2, 'stamping': 0}};
      case '/doc-centre/correspondence/options':
        return {'counts': {'routed': 1}};
      case '/doc-centre/options':
        return {'hasSignature': hasSignature, 'hasPin': true, 'canManageStamps': false};
      case '/doc-centre/documents':
        return {'rows': query?['box'] == 'awaiting' ? [_doc] : <dynamic>[], 'total': 1};
      case '/doc-centre/correspondence':
        return {'rows': [{'id': 'c1', 'number': 'TC/IN/2026/0001', 'direction': 'INCOMING', 'subject': 'Audit queries', 'partyName': 'NAO', 'waitingFor': ['ACTION'], 'overdue': false}], 'total': 1};
      case '/doc-centre/correspondence/c1':
        return {
          'id': 'c1', 'number': 'TC/IN/2026/0001', 'direction': 'INCOMING', 'subject': 'Audit queries', 'partyName': 'NAO', 'registeredAt': '2026-12-10T08:00:00Z',
          'files': [{'index': 0, 'name': 'scan.pdf', 'type': 'application/pdf'}],
          'me': {'canComplete': true, 'canAcknowledge': false, 'waitingFor': [{'purpose': 'ACTION', 'instructions': 'Answer by Friday'}]},
        };
      case '/doc-centre/documents/d1':
        return {
          ..._doc,
          'instructions': 'Sign on page 2.',
          'steps': [
            {'id': 's1', 'order': 1, 'signer': 'Asha M', 'action': 'SIGN', 'status': 'PENDING', 'designation': 'Fuel Manager'},
            {'id': 's2', 'order': 2, 'signer': 'Hana HR', 'action': 'STAMP', 'status': 'WAITING'},
          ],
          'me': {'step': {'id': 's1', 'action': 'SIGN', 'designation': 'Fuel Manager'}, 'hasSignature': hasSignature, 'stamps': <dynamic>[]},
        };
    }
    return <dynamic>[];
  }

  @override
  Future<dynamic> post(String path, [Object? body, Map<String, String>? headers]) async {
    posts.add((path, Map<String, dynamic>.from((body ?? const {}) as Map)));
    return {'ok': true};
  }

  @override
  Future<dynamic> postSlow(String path, Object? body, {Duration timeout = const Duration(minutes: 3)}) async {
    posts.add((path, Map<String, dynamic>.from((body ?? const {}) as Map)));
    return {'status': 'PARTIALLY_SIGNED'};
  }
}

Future<_Api> _pump(WidgetTester tester, Widget child, {bool hasSignature = true, bool documentsOn = true}) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 2.75;
  addTearDown(tester.view.reset);
  final api = _Api(hasSignature: hasSignature);
  final session = Session(api)
    ..user = {'role': 'FUEL_MANAGER', 'firstName': 'Asha', 'lastName': 'M', 'fleetPermissions': <String>[], 'permissions': <String>[], 'hrPermissions': <String>[], 'modules': <String, bool>{'documents': documentsOn}};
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

  test('statuses read as people say them', () {
    expect(docStatusLabel('AWAITING_STAMP'), 'Awaiting stamp');
    expect(docStatusLabel('SOMETHING_NEW'), 'Something New');
    expect(docSigns('SIGN_AND_STAMP'), isTrue);
    expect(docStamps('SIGN'), isFalse);
  });

  testWidgets('the Document Centre card shows what waits, and is gone when the module is off', (tester) async {
    await _pump(tester, const Scaffold(body: DocCentreCard()));
    expect(find.text('Document Centre'), findsOneWidget);
    expect(find.text('2 to sign · 1 circulated to you'), findsOneWidget);
    expect(find.text('3'), findsOneWidget);

    await _pump(tester, const Scaffold(body: DocCentreCard()), documentsOn: false);
    expect(find.text('Document Centre'), findsNothing);
  });

  testWidgets('switching the module off in Settings reaches an open app when it comes back to the front', (tester) async {
    final api = await _pump(tester, const Scaffold(body: DocCentreCard()));
    final session = ProviderScope.containerOf(tester.element(find.byType(DocCentreCard))).read(sessionProvider);
    session.status = SessionStatus.signedIn;
    expect(find.text('Document Centre'), findsOneWidget);

    api.documentsOnServer = false;
    await tester.runAsync(() => session.refreshMe());
    await _settle(tester);
    expect(api.meReads, 1);
    expect(find.text('Document Centre'), findsNothing);

    // Not again within 30 seconds; and offline it keeps what it had.
    await tester.runAsync(() => session.refreshMe());
    expect(api.meReads, 1);
    api.offline = true;
    await tester.runAsync(() => session.refreshMe(minGap: Duration.zero));
    expect(session.moduleOn('documents'), isFalse);
  });

  testWidgets('lists what needs me and opens a document', (tester) async {
    await _pump(tester, const DocCentreScreen());
    expect(find.text('Document Centre'), findsOneWidget);
    expect(find.text('Supply agreement'), findsOneWidget);
    expect(find.text('Sign'), findsWidgets);
    await tester.tap(find.text('Supply agreement'));
    await _settle(tester);
    expect(find.text('Your signature is needed'), findsOneWidget);
    expect(find.text('Sign on page 2.'), findsOneWidget);
    expect(find.text('Hana HR'), findsOneWidget);
  });

  testWidgets('signs with a PIN', (tester) async {
    final api = await _pump(tester, const DocumentScreen(id: 'd1'));
    await tester.tap(find.widgetWithText(FilledButton, 'Sign'));
    await _settle(tester);
    expect(find.text('Your PIN'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Your PIN'), '1357');
    await tester.tap(find.widgetWithText(FilledButton, 'Sign').last);
    await _settle(tester);
    final (path, body) = api.posts.single;
    expect(path, '/doc-centre/documents/d1/act');
    expect(body, containsPair('decision', 'COMPLETE'));
    expect(body, containsPair('pin', '1357'));
    expect(body, containsPair('designation', 'Fuel Manager'));
  });

  testWidgets('a return needs a reason', (tester) async {
    final api = await _pump(tester, const DocumentScreen(id: 'd1'));
    await tester.tap(find.widgetWithText(OutlinedButton, 'Return'));
    await _settle(tester);
    await tester.tap(find.widgetWithText(FilledButton, 'Return'));
    await _settle(tester);
    expect(api.posts, isEmpty);
    await tester.enterText(find.widgetWithText(TextField, 'What needs to change?'), 'Wrong date');
    await tester.tap(find.widgetWithText(FilledButton, 'Return'));
    await _settle(tester);
    expect(api.posts.single.$2, {'decision': 'RETURN', 'comment': 'Wrong date'});
  });

  testWidgets('correspondence circulated to me: open it and mark my action done', (tester) async {
    final api = await _pump(tester, const DocCentreScreen());
    await tester.tap(find.text('Circulated to me'));
    await _settle(tester);
    expect(find.text('Audit queries'), findsOneWidget);
    expect(find.text('For action'), findsOneWidget);
    await tester.tap(find.text('Audit queries'));
    await _settle(tester);
    expect(find.text('For action: Answer by Friday'), findsOneWidget);
    expect(find.text('scan.pdf'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Mark done'));
    await _settle(tester);
    await tester.enterText(find.byType(TextField).last, 'Schedules sent');
    await tester.tap(find.widgetWithText(FilledButton, 'Mark done').last);
    await _settle(tester);
    final (path, body) = api.posts.single;
    expect(path, '/doc-centre/correspondence/c1/complete');
    expect(body, {'note': 'Schedules sent'});
  });

  testWidgets('draws and saves a signature', (tester) async {
    final api = await _pump(tester, const MySignatureScreen(), hasSignature: false);
    final pad = find.byKey(const ValueKey('signature-pad'));
    await tester.drag(pad, const Offset(160, 30));
    await tester.drag(pad, const Offset(-80, 40));
    await tester.enterText(find.widgetWithText(TextField, 'Your PIN'), '2468');
    await tester.runAsync(() async {
      await tester.tap(find.widgetWithText(FilledButton, 'Save signature'));
      for (var i = 0; i < 20 && api.posts.isEmpty; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 50));
      }
    });
    await _settle(tester);
    final (path, body) = api.posts.single;
    expect(path, '/doc-centre/signature');
    expect(body['dataUrl'], startsWith('data:image/png;base64,'));
    expect(body['pin'], '2468');
  });
}
