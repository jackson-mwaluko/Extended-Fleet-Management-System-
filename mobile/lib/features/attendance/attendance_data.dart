import 'dart:convert';
import 'dart:math' as math;

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import 'package:google_mlkit_face_detection/google_mlkit_face_detection.dart';
import 'package:image_picker/image_picker.dart';

import 'live_selfie.dart';

import '../../core/json.dart';
import '../../core/session.dart';

/// Attendance on the phone: the in-app HR module's attendance API, the same
/// one the web My Attendance page uses. Clock in and clock out need a live
/// selfie with one face and either GPS within an HR-approved location or an
/// approved office network. The server verifies the selfie and location.

extension AttendanceAccess on Session {
  bool get attendanceOn => moduleOn('hr') && hrCan('attendance.self.view');
}

/// The server files a punch under today's UTC date.
String attendanceTodayKey([DateTime? now]) => (now ?? DateTime.now()).toUtc().toIso8601String().substring(0, 10);

/// Today's record, or null before clocking in.
final myAttendanceTodayProvider = FutureProvider.autoDispose<Json?>((ref) async {
  ref.watch(actingCompanyProvider);
  final t = attendanceTodayKey();
  final rows = asJsonList(await ref.watch(apiProvider).get('/attendance/mine', query: {'from': t, 'to': t}, cache: false));
  for (final r in rows) {
    if ((r.str('workDate') ?? '').startsWith(t)) return r;
  }
  return null;
});

/// This month's days, newest first.
final myAttendanceMonthProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  final now = DateTime.now();
  final from = DateTime(now.year, now.month, 1);
  final to = DateTime(now.year, now.month + 1, 0);
  String d(DateTime x) => '${x.year}-${x.month.toString().padLeft(2, '0')}-${x.day.toString().padLeft(2, '0')}';
  return asJsonList(await ref.watch(apiProvider).get('/attendance/mine', query: {'from': d(from), 'to': d(to)}, cache: false));
});

/// Working days this month (the server knows the schedule and holidays).
final myAttendanceSummaryProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/attendance/mine/summary', cache: false));
});

/// Where I may clock in and out.
typedef AttendanceLocations = ({List<Json> places, String? networkLocationName});

final myAttendanceLocationsProvider = FutureProvider.autoDispose<AttendanceLocations>((ref) async {
  ref.watch(actingCompanyProvider);
  final response = await ref.watch(apiProvider).getRaw('/attendance/locations/mine', cache: false);
  return (places: asJsonList(response['data']), networkLocationName: response.obj('network')?.str('locationName'));
});

/// Where today stands.
enum DayState { notIn, working, onBreak, done }

DayState dayStateOf(Json? r) {
  if (r == null || r['clockIn'] == null) return DayState.notIn;
  if (r['clockOut'] != null) return DayState.done;
  if (r['breakStart'] != null && r['breakEnd'] == null) return DayState.onBreak;
  return DayState.working;
}

/* ── Location ─────────────────────────────────────────────────────────── */

/// Metres between two GPS points (haversine), the same sum the server uses.
double distanceMeters(double lat1, double lng1, double lat2, double lng2) {
  const r = 6371000.0;
  double rad(double d) => d * math.pi / 180;
  final dLat = rad(lat2 - lat1);
  final dLng = rad(lng2 - lng1);
  final a = math.pow(math.sin(dLat / 2), 2) + math.cos(rad(lat1)) * math.cos(rad(lat2)) * math.pow(math.sin(dLng / 2), 2);
  return 2 * r * math.asin(math.min(1, math.sqrt(a)));
}

class NearestPlace {
  const NearestPlace(this.location, this.distance, this.inside);
  final Json location;
  final double distance;
  final bool inside;
  String get name => location.str('name') ?? '';
  int get radius => (location.number('radiusMeters') ?? 0).round();
}

/// The nearest location, preferring one the point is inside.
NearestPlace? nearestPlace(List<Json> locations, double lat, double lng) {
  NearestPlace? best;
  for (final l in locations) {
    final la = l.number('gpsLat');
    final lo = l.number('gpsLng');
    if (la == null || lo == null) continue;
    final d = distanceMeters(lat, lng, la, lo);
    final inside = d <= (l.number('radiusMeters') ?? 0);
    if (best == null || (inside && !best.inside) || (inside == best.inside && d < best.distance)) best = NearestPlace(l, d, inside);
  }
  return best;
}

String formatDistance(double m) => m >= 1000 ? '${(m / 1000).toStringAsFixed(1)} km' : '${m.round()} m';

/* ── Face ─────────────────────────────────────────────────────────────── */

class FaceVerdict {
  const FaceVerdict(this.ok, this.message, {this.score});
  final bool ok;
  final String message;
  final double? score;
}

/// Exactly one face, filling enough of the photo.
FaceVerdict judgeFaces(List<Rect> faces, double imageWidth) {
  if (faces.isEmpty) return const FaceVerdict(false, 'No face found in the selfie. Take it again, looking at the camera.');
  if (faces.length > 1) return const FaceVerdict(false, 'Only you should be in the selfie. Take it again.');
  if (imageWidth > 0 && faces.first.width / imageWidth < 0.18) return const FaceVerdict(false, 'Your face is too small in the selfie. Hold the phone closer and take it again.');
  return const FaceVerdict(true, 'Face found');
}

class GpsFix {
  const GpsFix(this.lat, this.lng, this.accuracy);
  // The backend uses the same limit for GPS attendance.
  static const maxAccuracy = 150;
  final double lat;
  final double lng;
  final double accuracy;

  bool get isPrecise => accuracy <= maxAccuracy;
}

class ClockProblem implements Exception {
  const ClockProblem(this.message);
  final String message;
  @override
  String toString() => message;
}

/// The phone pieces behind clocking: camera, face check and GPS. Tests replace it.
class ClockTools {
  const ClockTools();

  /// A selfie from the live front camera after the head-turn check (never the gallery), or null if cancelled.
  Future<LiveSelfie?> takeLiveSelfie(BuildContext context) => openLiveSelfie(context);

  /// Looks for a face in the photo, on the phone (nothing is sent for this).
  Future<FaceVerdict> checkFace(XFile photo) async {
    final detector = FaceDetector(options: FaceDetectorOptions(performanceMode: FaceDetectorMode.accurate, minFaceSize: 0.15));
    try {
      final faces = await detector.processImage(InputImage.fromFilePath(photo.path));
      final image = await decodeImageFromList(await photo.readAsBytes());
      return judgeFaces([for (final f in faces) f.boundingBox], image.width.toDouble());
    } finally {
      await detector.close();
    }
  }

  /// A fresh, precise GPS fix; throws [ClockProblem] when location is off or blocked.
  Future<GpsFix> locate() async {
    if (!await Geolocator.isLocationServiceEnabled()) {
      throw const ClockProblem('Turn on location. Attendance is only recorded from an approved location.');
    }
    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) permission = await Geolocator.requestPermission();
    if (permission == LocationPermission.denied || permission == LocationPermission.deniedForever) {
      throw const ClockProblem('Location is blocked for this app. Allow location in the phone settings, then try again.');
    }
    final first = await _readFix(() => Geolocator.getCurrentPosition(
      locationSettings: const LocationSettings(accuracy: LocationAccuracy.best, timeLimit: Duration(seconds: 15)),
    ));
    if (first != null && first.accuracy <= 30) return first;

    // Ask for satellite GPS on Android when the combined location estimate is rough or unavailable.
    final android = defaultTargetPlatform == TargetPlatform.android;
    var retry = await _readFix(android
        ? () => _androidPosition('gps')
        : () => Geolocator.getCurrentPosition(
              locationSettings: const LocationSettings(accuracy: LocationAccuracy.best, timeLimit: Duration(seconds: 14)),
            ));
    // Indoors satellite GPS often gets no signal: fall back to the Wi-Fi/cell network position.
    if (android && retry == null && first == null) retry = await _readFix(() => _androidPosition('network'));
    if (retry != null && (first == null || retry.accuracy < first.accuracy)) return retry;
    if (first != null) return first;
    throw const ClockProblem('Your phone could not find your location. Move near a window or outside, check that the phone date and time are set automatically, then try again.');
  }

  Future<Position?> _androidPosition(String provider) async {
    const channel = MethodChannel('fleetops/attendance_location');
    final data = await channel.invokeMapMethod<String, dynamic>('currentGpsPosition', {'provider': provider});
    return data == null ? null : Position.fromMap(data);
  }

  Future<GpsFix?> _readFix(Future<Position?> Function() read) async {
    final Position? position;
    try {
      position = await read();
    } catch (_) {
      return null;
    }
    if (position == null) return null;
    if (position.isMocked) throw const ClockProblem('Fake location apps are not allowed. Turn them off to record attendance.');
    final age = DateTime.now().difference(position.timestamp);
    if (age > const Duration(seconds: 30) || !position.accuracy.isFinite || position.accuracy <= 0) return null;
    return GpsFix(position.latitude, position.longitude, position.accuracy);
  }

  /// Sends the punch with the selfie and a GPS position when one is required.
  Future<Json> send(Session s, {required String type, required XFile selfie, required GpsFix? fix, required Map<String, Object?> liveness}) async {
    final form = FormData.fromMap({
      'liveness': jsonEncode(liveness),
      'type': type,
      'source': 'MOBILE',
      if (fix != null) ...{
        'gpsLat': fix.lat.toStringAsFixed(7),
        'gpsLng': fix.lng.toStringAsFixed(7),
        'gpsAccuracy': fix.accuracy.round().toString(),
      },
      'selfie': MultipartFile.fromBytes(await selfie.readAsBytes(), filename: 'selfie.jpg', contentType: DioMediaType('image', 'jpeg')),
    });
    return asJson(await s.api.post('/attendance/punch', form));
  }
}

final clockToolsProvider = Provider<ClockTools>((ref) => const ClockTools());
