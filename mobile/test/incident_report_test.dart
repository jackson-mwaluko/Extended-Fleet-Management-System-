import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/core/sync.dart';
import 'package:fleetops_mobile/features/notifications/notifications.dart';
import 'package:fleetops_mobile/features/sheq/incident_report.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

class _Api extends ApiClient {
  _Api() : super(TokenStore());
  final posts = <(String, Map<String, dynamic>)>[];

  @override
  Future<dynamic> get(String path, {Map<String, dynamic>? query, bool cache = true, Duration? timeout, bool fresh = false, bool fallbackToCache = true}) async {
    if (path == '/sheq/reports/r1/incident-report') {
      return {
        'caseNumber': 'SR-2026-000123', 'suggestedTitle': 'Road traffic accident, T 123 ABC', 'aiAvailable': true, 'issued': <dynamic>[],
        'questions': [
          {'key': 'anyoneInjured', 'question': 'Was anyone injured?', 'type': 'yesno'},
          {'key': 'medicalTreatment', 'question': 'Did anyone need medical treatment?', 'type': 'yesno'},
          {'key': 'witnessDetails', 'question': 'Who saw it happen (names and contacts)?', 'type': 'longtext'},
        ],
        'photos': [{'id': 'p1', 'name': 'rear.jpg', 'url': 'https://example.com/rear.jpg'}],
        'defaults': {'categories': ['SAFETY'], 'truck': 'T320ESM/T251ESK', 'customer': 'TEKACCESS', 'consequenceActual': 'HIGH', 'preparedBy': 'Timothy Mbughuni'},
        'categories': [{'value': 'SAFETY', 'label': 'Safety'}, {'value': 'PROPERTY_DAMAGE', 'label': 'Property Damage'}],
        'consequenceLevels': [{'value': 'HIGH', 'label': 'High'}, {'value': 'MAJOR', 'label': 'Major'}],
      };
    }
    return <dynamic>[];
  }

  @override
  Future<dynamic> post(String path, [Object? body, Map<String, String>? headers]) async {
    posts.add((path, Map<String, dynamic>.from(body! as Map)));
    return {'id': 'ir1', 'number': 'IR-2026-000001', 'title': (body as Map)['title'], 'sharedWith': <dynamic>[]};
  }

  @override
  Future<dynamic> postSlow(String path, Object? body, {Duration timeout = const Duration(minutes: 3)}) async {
    posts.add((path, Map<String, dynamic>.from(body! as Map)));
    return {'title': 'Rear-end collision, T 123 ABC', 'summary': 'The truck was hit from behind.', 'nextSteps': '- Repair the bumper', 'details': {'damages': 'Rear bumper damaged'}};
  }
}

void main() {
  setUpAll(() => initializeDateFormatting('en'));

  test('follow-up questions hide when the answer is No', () {
    final qs = [{'key': 'anyoneInjured'}, {'key': 'medicalTreatment'}, {'key': 'policeRef'}];
    expect(visibleQuestions(qs, {'anyoneInjured': false}).map((q) => q['key']), ['anyoneInjured', 'policeRef']);
    expect(visibleQuestions(qs, {'vehicleInvolved': false}).map((q) => q['key']), ['anyoneInjured', 'medicalTreatment']);
    expect(incidentFileName({'number': 'IR-2026-000001'}, 'docx'), 'Incident_Report_IR-2026-000001.docx');
    expect(applyIncidentAnswers({'location': ''}, {'location': 'Sionje', 'likelyCause': 'Brakes jammed', 'anyoneInjured': false}),
        {'location': 'Sionje', 'preliminaryCauses': '- Brakes jammed', 'injuries': 'No injuries reported.'});
  });

  testWidgets('answers the missing facts, drafts with AI and issues the report', (tester) async {
    tester.view.physicalSize = const Size(1080, 2340);
    tester.view.devicePixelRatio = 2.75;
    addTearDown(tester.view.reset);
    final api = _Api();
    final session = Session(api)..user = {'role': 'SHEQ_OFFICER', 'fleetPermissions': <String>[], 'permissions': <String>[], 'hrPermissions': <String>[], 'modules': {'sheq': true}};
    await tester.pumpWidget(ProviderScope(
      overrides: [
        sessionProvider.overrideWithValue(session),
        stringsProvider.overrideWithValue(Strings.empty),
        notificationsProvider.overrideWith((ref) async => []),
        syncProvider.overrideWithValue(SyncService(session.api, null)),
      ],
      child: const MaterialApp(home: IncidentReportScreen(reportId: 'r1')),
    ));
    await tester.pumpAndSettle();
    expect(find.text('Did anyone need medical treatment?'), findsOneWidget);
    await tester.tap(find.descendant(of: find.byKey(const Key('q-anyoneInjured')), matching: find.text('No')));
    await tester.pumpAndSettle();
    expect(find.text('Did anyone need medical treatment?'), findsNothing);
    await tester.enterText(find.byKey(const Key('q-witnessDetails')), 'The turnboy, Ali');
    await tester.tap(find.byKey(const Key('ir-next')));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('ai-draft')));
    await tester.pumpAndSettle();
    expect(find.text('The truck was hit from behind.'), findsOneWidget);
    expect(api.posts.first.$2['answers'], {'anyoneInjured': false, 'witnessDetails': 'The turnboy, Ali'});

    await tester.tap(find.byKey(const Key('ir-next')));
    await tester.pumpAndSettle();
    final (path, body) = api.posts.last;
    expect(path, '/sheq/reports/r1/incident-reports');
    expect(body['title'], 'Rear-end collision, T 123 ABC');
    expect(body['photoIds'], ['p1']);
    final details = body['details'] as Map;
    expect(details['categories'], ['SAFETY']);
    expect(details['truck'], 'T320ESM/T251ESK');
    expect(details['damages'], 'Rear bumper damaged');
    expect(details['injuries'], 'No injuries reported.');
    expect(details['preparedBy'], 'Timothy Mbughuni');
    expect(find.text('Open PDF'), findsOneWidget);
    expect(find.text('Send Word'), findsOneWidget);
    expect(find.text('Share with people'), findsOneWidget);
  });
}
