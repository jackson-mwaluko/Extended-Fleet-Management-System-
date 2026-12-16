import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/core/sync.dart';
import 'package:fleetops_mobile/features/ai/ai_data.dart';
import 'package:fleetops_mobile/features/ai/ai_screen.dart';
import 'package:fleetops_mobile/features/fx/exchange_rates_screen.dart';
import 'package:fleetops_mobile/features/notifications/notifications.dart';
import 'package:fleetops_mobile/features/shell/role_home.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

/// Server double for /ai/assistant and /preferences/fx-rates.
class _Api extends ApiClient {
  _Api({this.aiOn = true, this.canManage = false}) : super(TokenStore());
  final bool aiOn;
  final bool canManage;
  final posts = <(String, Map<String, dynamic>)>[];

  @override
  Future<dynamic> get(String path, {Map<String, dynamic>? query, bool cache = true, Duration? timeout, bool fresh = false, bool fallbackToCache = true}) async {
    switch (path) {
      case '/ai/assistant':
        return {
          'enabled': aiOn, 'offReason': aiOn ? null : 'The Super Admin turned the assistant off for Fuel.',
          'dailyLimit': 20, 'usedToday': 2, 'module': query?['module'],
          'reports': ['Fuel losses', 'Fuel efficiency'],
          'suggestions': ['Summarise the open fuel losses and what evidence is missing'],
          'quickQuestions': [{'id': 'fuel-losses', 'question': 'Which fuel loss cases are open?'}],
        };
      case '/ai/assistant/conversations':
        return [{'id': 'c1', 'title': 'How much revenue this month?', 'updatedAt': '2026-12-16T08:00:00Z', 'questions': 1}];
      case '/ai/assistant/conversations/c1':
        return {'id': 'c1', 'messages': [
          {'role': 'user', 'content': 'How much revenue this month?'},
          {'role': 'assistant', 'content': 'Revenue was 1,000.', 'source': 'CACHED'},
        ]};
      case '/preferences/fx-rates':
        return {
          'canManage': canManage,
          'current': [
            {'currency': 'USD', 'tzsPerUnit': 2650, 'effectiveFrom': '2026-12-01T00:00:00Z'},
            {'currency': 'ZMW', 'tzsPerUnit': 100, 'effectiveFrom': '2026-12-02T00:00:00Z', 'groupWide': true},
          ],
          'history': [
            {'id': 'h1', 'baseCurrency': 'USD', 'quoteCurrency': 'TZS', 'rate': 2650, 'effectiveFrom': '2026-12-01T00:00:00Z', 'setBy': 'Neema F'},
          ],
        };
    }
    return <dynamic>[];
  }

  @override
  Future<dynamic> post(String path, [Object? body, Map<String, String>? headers]) async {
    posts.add((path, Map<String, dynamic>.from((body ?? const {}) as Map)));
    return {'id': 'r1'};
  }

  @override
  Future<dynamic> postSlow(String path, Object? body, {Duration timeout = const Duration(minutes: 3)}) async {
    final b = Map<String, dynamic>.from((body ?? const {}) as Map);
    posts.add((path, b));
    if (b['quickId'] != null) {
      return {'answer': 'Open fuel loss cases: 2.', 'sources': [{'n': 1, 'page': 'Fuel losses'}], 'caveats': <dynamic>[], 'quick': true};
    }
    return {
      'answer': 'Two losses are open [1].\n- T 123 ABC: 120 L [1]\n- T 456 DEF: 80 L',
      'sources': [{'n': 1, 'tool': 'fuel_losses', 'page': 'Fuel losses', 'period': 'Dec 2026'}],
      'caveats': ['One case has no odometer reading.'],
    };
  }
}

Future<_Api> _pump(WidgetTester tester, Widget child, {bool aiOn = true, bool canManage = false, bool dark = false, String role = 'FUEL_MANAGER'}) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 2.75;
  addTearDown(tester.view.reset);
  final api = _Api(aiOn: aiOn, canManage: canManage);
  final session = Session(api)
    ..user = {
      'role': role, 'firstName': 'Asha', 'lastName': 'M', 'fleetPermissions': <String>[], 'permissions': <String>[], 'hrPermissions': <String>[],
      'modules': {'fuel': true, 'fx': true},
    };
  await tester.pumpWidget(ProviderScope(
    key: UniqueKey(),
    overrides: [
      sessionProvider.overrideWithValue(session),
      stringsProvider.overrideWithValue(Strings.empty),
      notificationsProvider.overrideWith((ref) async => []),
      syncProvider.overrideWithValue(SyncService(session.api, null)),
    ],
    child: MaterialApp(theme: ThemeData(useMaterial3: true, brightness: dark ? Brightness.dark : Brightness.light), home: child),
  ));
  for (var i = 0; i < 15; i++) {
    await tester.pump(const Duration(milliseconds: 150));
  }
  final error = tester.takeException();
  if (error != null) fail(error is FlutterError ? error.toStringDeep() : '$error');
  return api;
}

void main() {
  setUpAll(() => initializeDateFormatting('en'));

  test('the assistant opens in the module of each home', () {
    expect(aiModuleForPersona(Persona.fuel), 'fuel');
    expect(aiModuleForPersona(Persona.procurement), 'stores');
    expect(aiModuleForPersona(Persona.hr), 'hr');
    expect(aiModuleForPersona(Persona.coordinator), 'fleet');
    expect(aiModuleForPersona(Persona.general), 'overview');
  });

  test('answers split into paragraphs, bullet lists and known citations', () {
    expect(aiBlocks('One\ntwo\n\n- a [1]\n- b'), ['One two', ['a [1]', 'b']]);
    expect(aiCitations('Fuel [1] and [7].', [{'n': 1}]), ['Fuel ', 1, ' and ', '[7]', '.']);
  });

  test('attachments: photos, PDFs and text files, at most three of 5 MB', () {
    expect(aiFileType('scan.PDF'), 'application/pdf');
    expect(aiFileType('photo.jpg'), 'image/jpeg');
    expect(aiFileType('virus.exe'), isNull);
    final small = AiFile('a.png', 'image/png', Uint8List(10));
    expect(aiFileProblem(small, const []), isNull);
    expect(aiFileProblem(small, [small, small, small]), contains('at most 3'));
    expect(aiFileProblem(AiFile('big.pdf', 'application/pdf', Uint8List(6 * 1024 * 1024)), const []), contains('over 5 MB'));
  });

  test('exchange rates read the way people write them', () {
    expect(fmtFxRate(2650), '2,650');
    expect(fmtFxRate(0.0377), '0.0377');
    expect(tzsPerUnit([{'currency': 'USD', 'tzsPerUnit': 2650}]), {'TZS': 1, 'USD': 2650});
  });

  testWidgets('Ask AI shows only where the assistant is on', (tester) async {
    await _pump(tester, const Scaffold(body: AskAiButton()));
    expect(find.byKey(const Key('ask-ai')), findsOneWidget);
    await _pump(tester, const Scaffold(body: AskAiButton()), aiOn: false);
    expect(find.byKey(const Key('ask-ai')), findsNothing);
  });

  testWidgets('asks a question and shows the answer with its sources and caveats', (tester) async {
    final api = await _pump(tester, const AiAssistantScreen(module: 'fuel'));
    expect(find.text('2 of 20 questions today'), findsOneWidget);
    // A typed question goes to the AI.
    await tester.enterText(find.byKey(const Key('ai-question')), 'Summarise the open fuel losses and what evidence is missing');
    await tester.pump();
    await tester.tap(find.byKey(const Key('ai-send')));
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 150));
    }
    final (path, body) = api.posts.single;
    expect(path, '/ai/assistant/ask');
    expect(body['module'], 'fuel');
    expect(body['history'], isEmpty);
    expect(find.textContaining('Two losses are open', findRichText: true), findsOneWidget);
    expect(find.text('One case has no odometer reading.'), findsOneWidget);
    expect(find.text('1. Fuel losses · Dec 2026'), findsOneWidget);
  });

  testWidgets('the composer stays aligned above the keyboard on a narrow phone', (tester) async {
    final api = await _pump(tester, const AiAssistantScreen(module: 'workshop'), dark: true);
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(320, 640);
    tester.view.viewInsets = const FakeViewPadding(bottom: 270);
    await tester.pump();

    final composer = find.byKey(const Key('ai-composer'));
    final question = find.byKey(const Key('ai-question'));
    final send = find.byKey(const Key('ai-send'));
    final attach = find.byTooltip('Attach');
    for (final control in [attach, question, send]) {
      expect(find.descendant(of: composer, matching: control), findsOneWidget);
    }
    expect(tester.getCenter(attach).dy, closeTo(tester.getCenter(send).dy, 1));
    expect(tester.getTopLeft(find.text('2 of 20 questions today')).dy, greaterThan(tester.getBottomLeft(composer).dy));
    expect(tester.getBottomLeft(composer).dy, lessThan(370));
    expect(tester.widget<IconButton>(send).onPressed, isNull);

    await tester.enterText(question, 'Which jobs need attention?\nGroup them by priority.');
    await tester.pump();
    expect(tester.takeException(), isNull);
    await tester.tap(send);
    await tester.pumpAndSettle();
    expect(api.posts.single.$2['question'], 'Which jobs need attention?\nGroup them by priority.');
  });

  testWidgets('an instant answer is marked, and the quick questions stay at hand', (tester) async {
    // A module no other test has talked in (conversations are kept per module while the app runs).
    final api = await _pump(tester, const AiAssistantScreen(module: 'stores'));
    expect(find.text('Instant answers · no AI used'), findsOneWidget);
    await tester.tap(find.text('Which fuel loss cases are open?'));
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 150));
    }
    expect(find.text('Instant answer · no AI used'), findsOneWidget);
    expect(api.posts.single.$2['quickId'], 'fuel-losses');
    expect(find.byKey(const Key('ai-deeper')), findsOneWidget);
    await tester.tap(find.byKey(const Key('quick-fuel-losses')));
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 150));
    }
    expect(api.posts.length, 2);
    expect(api.posts.last.$2['quickId'], 'fuel-losses');
  });

  testWidgets('opens a saved conversation from history and continues it', (tester) async {
    final api = await _pump(tester, const AiAssistantScreen(module: 'hr'));
    await tester.tap(find.byKey(const Key('ai-history')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('How much revenue this month?'));
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 150));
    }
    expect(find.text('Answered before · no AI used'), findsOneWidget);
    expect(find.byKey(const Key('ai-again')), findsOneWidget);
    await tester.enterText(find.byKey(const Key('ai-question')), 'And last month?');
    await tester.pump();
    await tester.tap(find.byKey(const Key('ai-send')));
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 150));
    }
    expect(api.posts.last.$2['conversationId'], 'c1');
    expect((api.posts.last.$2['history'] as List).length, 2);
  });

  testWidgets('says why the assistant is off', (tester) async {
    await _pump(tester, const AiAssistantScreen(module: 'fuel'), aiOn: false);
    expect(find.text('The Super Admin turned the assistant off for Fuel.'), findsOneWidget);
    expect(find.byKey(const Key('ai-question')), findsNothing);
  });

  testWidgets('everyone sees the company rates; only Finance can set one', (tester) async {
    await _pump(tester, const ExchangeRatesScreen());
    expect(find.text('1 USD = 2,650 TZS'), findsWidgets);
    expect(find.textContaining('1 ZMW = 100 TZS'), findsOneWidget);
    expect(find.text('Set a rate'), findsNothing);

    final api = await _pump(tester, const ExchangeRatesScreen(), canManage: true);
    await tester.tap(find.text('Set a rate'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('fx-rate')), '2700');
    await tester.tap(find.text('Save rate'));
    await tester.pumpAndSettle();
    final (path, body) = api.posts.single;
    expect(path, '/preferences/fx-rates');
    expect(body, containsPair('currency', 'USD'));
    expect(body, containsPair('rate', 2700.0));
    expect(body, containsPair('quoteCurrency', 'TZS'));
  });
}
