import 'dart:typed_data';

import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/json.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/core/sync.dart';
import 'package:fleetops_mobile/features/attendance/attendance_data.dart';
import 'package:fleetops_mobile/features/attendance/attendance_screens.dart';
import 'package:fleetops_mobile/features/attendance/live_selfie.dart';
import 'package:fleetops_mobile/features/notifications/notifications.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image_picker/image_picker.dart';

/// A 1×1 PNG, so the review step can show the "selfie".
final _png = Uint8List.fromList(const [
  0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0xF8, 0xCF, 0xC0, 0xF0,
  0x1F, 0x00, 0x05, 0x00, 0x01, 0xFF, 0x89, 0x99, 0x3D, 0x1D, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
]);

class _FakeTools extends ClockTools {
  _FakeTools({this.fix = const GpsFix(-6.8005, 39.28, 12), this.face = const FaceVerdict(true, 'Face found')});
  final GpsFix fix;
  final FaceVerdict face;
  final sent = <String>[];
  int locationChecks = 0;
  GpsFix? sentFix;

  Map<String, Object?>? liveness;

  @override
  Future<LiveSelfie?> takeLiveSelfie(BuildContext context) async =>
      LiveSelfie(XFile.fromData(_png, name: 'selfie.png'), const {'passed': true, 'steps': ['LEFT', 'RIGHT'], 'method': 'HEAD_TURN', 'ms': 3000});
  @override
  Future<FaceVerdict> checkFace(XFile photo) async => face;
  @override
  Future<GpsFix> locate() async {
    locationChecks++;
    return fix;
  }
  @override
  Future<Json> send(Session s, {required String type, required XFile selfie, required GpsFix? fix, required Map<String, Object?> liveness}) async {
    sent.add(type);
    sentFix = fix;
    this.liveness = liveness;
    return {'location': {'name': 'Head Office', 'distance': 56}};
  }
}

Session _session() => Session(ApiClient(TokenStore()))
  ..user = {
    'role': 'EMPLOYEE', 'firstName': 'Juma', 'lastName': 'Ali', 'fleetPermissions': <String>[], 'permissions': <String>[],
    'hrPermissions': ['attendance.self.view'], 'modules': {'fleet': true, 'hr': true},
  };

final _office = {'id': 'loc1', 'name': 'Head Office', 'gpsLat': '-6.8', 'gpsLng': '39.28', 'radiusMeters': 200};

Future<void> _pump(WidgetTester tester, _FakeTools tools, {Json? today, String? networkLocationName}) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 2.75;
  addTearDown(tester.view.reset);
  final s = _session();
  await tester.pumpWidget(ProviderScope(
    overrides: [
      sessionProvider.overrideWithValue(s),
      stringsProvider.overrideWithValue(Strings.empty),
      notificationsProvider.overrideWith((ref) async => []),
      syncProvider.overrideWithValue(SyncService(s.api, null)),
      clockToolsProvider.overrideWithValue(tools),
      myAttendanceTodayProvider.overrideWith((ref) async => today),
      myAttendanceMonthProvider.overrideWith((ref) async => [
            {'id': 'a9', 'workDate': '2026-12-09T00:00:00.000Z', 'status': 'PRESENT', 'clockIn': '2026-12-09T05:00:00.000Z', 'clockOut': '2026-12-09T14:05:00.000Z', 'workedHours': '8.58', 'overtimeHours': '0.58'},
          ]),
      myAttendanceSummaryProvider.overrideWith((ref) async => {'workingDays': 23}),
      myAttendanceLocationsProvider.overrideWith((ref) async => (places: [_office], networkLocationName: networkLocationName)),
    ],
    child: const MaterialApp(home: MyAttendanceScreen()),
  ));
  for (var i = 0; i < 10; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
}

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 12; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Android attendance location', () {
    const channel = MethodChannel('flutter.baseflow.com/geolocator');
    const gpsChannel = MethodChannel('fleetops/attendance_location');
    final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

    void handlePosition(Future<Object> Function() position, {Object? gpsReading, Object? networkReading}) {
      debugDefaultTargetPlatformOverride = TargetPlatform.android;
      messenger.setMockMethodCallHandler(channel, (call) async {
        switch (call.method) {
          case 'isLocationServiceEnabled':
            return true;
          case 'checkPermission':
            return 2; // While in use.
          case 'getCurrentPosition':
            return position();
        }
        throw MissingPluginException(call.method);
      });
      messenger.setMockMethodCallHandler(gpsChannel, (call) async {
        expect(call.method, 'currentGpsPosition');
        return (call.arguments as Map)['provider'] == 'network' ? networkReading : gpsReading;
      });
    }

    Map<String, Object> reading(double accuracy, {int age = 0, bool mocked = false}) => {
      'latitude': -6.8,
      'longitude': 39.28,
      'accuracy': accuracy,
      'timestamp': DateTime.now().subtract(Duration(seconds: age)).millisecondsSinceEpoch,
      'is_mocked': mocked,
    };

    tearDown(() {
      messenger.setMockMethodCallHandler(channel, null);
      messenger.setMockMethodCallHandler(gpsChannel, null);
      debugDefaultTargetPlatformOverride = null;
    });

    test('accepts a recent accurate reading returned by Android', () async {
      handlePosition(() async => reading(12, age: 7), gpsReading: reading(8));

      expect((await const ClockTools().locate()).accuracy, 12);
    });

    test('uses satellite GPS when the first provider fails or reports a rough reading', () async {
      handlePosition(() async => throw PlatformException(code: 'LOCATION_UPDATE_FAILURE'), gpsReading: reading(18));
      expect((await const ClockTools().locate()).accuracy, 18);

      handlePosition(() async => reading(300), gpsReading: reading(18));
      expect((await const ClockTools().locate()).accuracy, 18);
    });

    test('rejects stale and mocked GPS readings', () async {
      handlePosition(() async => reading(10, age: 120), gpsReading: reading(10, age: 120));
      await expectLater(const ClockTools().locate(), throwsA(isA<ClockProblem>()));

      handlePosition(() async => reading(10, mocked: true), gpsReading: reading(8));
      await expectLater(const ClockTools().locate(), throwsA(isA<ClockProblem>()));
    });

    test('falls back to the network position when GPS has no signal indoors', () async {
      handlePosition(() async => throw PlatformException(code: 'LOCATION_UPDATE_FAILURE'), networkReading: reading(40));
      expect((await const ClockTools().locate()).accuracy, 40);

      handlePosition(() async => throw PlatformException(code: 'LOCATION_UPDATE_FAILURE'));
      await expectLater(const ClockTools().locate(), throwsA(isA<ClockProblem>()));
    });
  });

  test('distance and the nearest approved place', () {
    expect(distanceMeters(-6.8, 39.28, -6.801, 39.28).round(), 111);
    expect(nearestPlace([_office], -6.8005, 39.28)!.inside, isTrue);
    expect(nearestPlace([_office], -6.81, 39.28)!.inside, isFalse);
    expect(formatDistance(1110), '1.1 km');
  });

  test('the live check needs a head turn each way, then facing the camera', () {
    final t0 = DateTime(2026, 12, 10, 8);
    final check = LiveCheck(now: t0);
    expect(check.see(null, now: t0), LiveStage.noFace);
    // A photo held up keeps facing the camera: it never passes.
    for (var i = 0; i < 20; i++) {
      expect(check.see(2, now: t0.add(Duration(milliseconds: 200 * i))), LiveStage.turning);
    }
    expect(check.passed, isFalse);
    expect(check.see(25, now: t0.add(const Duration(seconds: 5))), LiveStage.turning);
    expect(check.done, {'LEFT'});
    expect(check.see(-22, now: t0.add(const Duration(seconds: 6))), LiveStage.faceCamera);
    expect(check.see(15, now: t0.add(const Duration(seconds: 7))), LiveStage.faceCamera);
    expect(check.see(3, now: t0.add(const Duration(seconds: 8))), LiveStage.ready);
    expect(check.report(now: t0.add(const Duration(seconds: 8))), {'passed': true, 'steps': ['LEFT', 'RIGHT'], 'method': 'HEAD_TURN', 'ms': 8000});
  });

  test('the live check starts again when it takes too long', () {
    final t0 = DateTime(2026, 12, 10, 8);
    final check = LiveCheck(now: t0)..see(25, now: t0);
    expect(check.done, {'LEFT'});
    check.see(-25, now: t0.add(const Duration(seconds: 31)));
    expect(check.done, {'RIGHT'});
    expect(check.passed, isFalse);
  });

  test('a selfie needs exactly one face, close enough', () {
    expect(judgeFaces([], 960).ok, isFalse);
    expect(judgeFaces([const Rect.fromLTWH(0, 0, 300, 300), const Rect.fromLTWH(400, 0, 300, 300)], 960).ok, isFalse);
    expect(judgeFaces([const Rect.fromLTWH(0, 0, 80, 80)], 960).ok, isFalse);
    expect(judgeFaces([const Rect.fromLTWH(0, 0, 300, 300)], 960).ok, isTrue);
  });

  testWidgets('clocks in with a selfie at the approved place', (tester) async {
    final tools = _FakeTools();
    await _pump(tester, tools);
    expect(find.text('Not clocked in'), findsOneWidget);
    expect(find.textContaining('of 23 working days'), findsOneWidget);

    await tester.tap(find.text('Clock in'));
    await _settle(tester);
    expect(find.textContaining('At Head Office · 56 m'), findsOneWidget);

    await tester.tap(find.text('Take selfie'));
    await _settle(tester);
    await tester.tap(find.text('Confirm clock in'));
    await _settle(tester);
    expect(tools.sent, ['CLOCK_IN']);
    expect(tools.sentFix, same(tools.fix));
    expect(tools.locationChecks, 2);
    expect(tools.liveness, containsPair('passed', true));
  });

  testWidgets('uses a server-approved office network without requiring GPS', (tester) async {
    final tools = _FakeTools(fix: const GpsFix(-6.816, 39.28, 1800));
    await _pump(tester, tools, networkLocationName: 'Head Office');
    await tester.tap(find.text('Clock in'));
    await _settle(tester);
    expect(find.text('At Head Office · Approved office network'), findsOneWidget);

    await tester.tap(find.text('Take selfie'));
    await _settle(tester);
    await tester.tap(find.text('Confirm clock in'));
    await _settle(tester);
    expect(tools.sent, ['CLOCK_IN']);
    expect(tools.sentFix, isNull);
    expect(tools.locationChecks, 0);
  });

  testWidgets('reports poor GPS accuracy before showing a distance to the office', (tester) async {
    final tools = _FakeTools(fix: const GpsFix(-6.816, 39.28, 1800));
    await _pump(tester, tools);
    await tester.tap(find.text('Clock in'));
    await _settle(tester);
    expect(find.textContaining('GPS accuracy ±1.8 km'), findsOneWidget);
    expect(find.textContaining('from Head Office'), findsNothing);
    expect(find.text('Take selfie'), findsNothing);
  });

  testWidgets('never takes attendance away from the approved place', (tester) async {
    final tools = _FakeTools(fix: const GpsFix(-6.81, 39.28, 10));
    await _pump(tester, tools);
    await tester.tap(find.text('Clock in'));
    await _settle(tester);
    expect(find.textContaining('1.1 km from Head Office'), findsOneWidget);
    expect(find.text('Take selfie'), findsNothing);
    expect(tools.sent, isEmpty);
  });

  testWidgets('never takes attendance without a face', (tester) async {
    final tools = _FakeTools(face: const FaceVerdict(false, 'No face found in the selfie. Take it again, looking at the camera.'));
    await _pump(tester, tools);
    await tester.tap(find.text('Clock in'));
    await _settle(tester);
    await tester.tap(find.text('Take selfie'));
    await _settle(tester);
    expect(find.textContaining('No face found'), findsOneWidget);
    expect(find.textContaining('Confirm'), findsNothing);
    expect(tools.sent, isEmpty);
  });

  testWidgets('offers break and clock out once clocked in', (tester) async {
    await _pump(tester, _FakeTools(), today: {'id': 'a10', 'workDate': attendanceTodayKey(), 'status': 'PRESENT', 'clockIn': DateTime.now().toUtc().toIso8601String()});
    expect(find.text('Clocked in'), findsOneWidget);
    final clockIn = tester.widget<ButtonStyleButton>(find.ancestor(of: find.text('Clock in'), matching: find.byWidgetPredicate((w) => w is ButtonStyleButton)).first);
    expect(clockIn.onPressed, isNull);
  });
}
