import 'package:geocoding/geocoding.dart';
import 'package:geolocator/geolocator.dart';

/// Best-effort GPS fix for journey updates and roadside requests.
///
/// Never blocks a driver's action: if location is off, denied or slow, the
/// update is still sent without coordinates.
Future<Position?> currentPosition({Duration timeout = const Duration(seconds: 8)}) async {
  try {
    if (!await Geolocator.isLocationServiceEnabled()) return null;
    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) permission = await Geolocator.requestPermission();
    if (permission == LocationPermission.denied || permission == LocationPermission.deniedForever) return null;
    return await Geolocator.getCurrentPosition(
      locationSettings: LocationSettings(accuracy: LocationAccuracy.high, timeLimit: timeout),
    );
  } catch (_) {
    return Geolocator.getLastKnownPosition().catchError((_) => null);
  }
}

final _geocoder = Geocoding();

/// A readable place for a GPS fix — "Morogoro Road, Kibaha, Pwani" — from
/// the phone's own geocoder (no API key). Null when offline or unknown, so
/// callers can fall back to the coordinates.
Future<String?> placeName(double lat, double lng, {Duration timeout = const Duration(seconds: 6)}) async {
  try {
    final marks = await _geocoder.placemarkFromCoordinates(lat, lng).timeout(timeout);
    if (marks.isEmpty) return null;
    final p = marks.first;
    // Geocoders often fill name/street with a plus code ("8QPV+XJ") or a
    // bare house number; those mean nothing to the person reading it.
    bool useful(String? s) => s != null && s.trim().isNotEmpty && !s.contains('+') && !RegExp(r'^\d+[A-Za-z]?$').hasMatch(s.trim());
    final parts = <String>[];
    for (final s in [p.thoroughfare, p.street, p.name, p.subLocality, p.locality ?? p.subAdministrativeArea, p.administrativeArea]) {
      if (!useful(s)) continue;
      final value = s!.trim();
      // Skip repeats and parts already contained in an earlier one.
      if (parts.any((x) => x.toLowerCase() == value.toLowerCase() || x.toLowerCase().contains(value.toLowerCase()))) continue;
      parts.add(value);
      if (parts.length == 3) break;
    }
    return parts.isEmpty ? null : parts.join(', ');
  } catch (_) {
    return null;
  }
}

/// `{gpsLat, gpsLng}` for an API payload, or an empty map without a fix.
Future<Map<String, double>> gpsPayload() async {
  final p = await currentPosition();
  if (p == null) return const {};
  return {'gpsLat': double.parse(p.latitude.toStringAsFixed(6)), 'gpsLng': double.parse(p.longitude.toStringAsFixed(6))};
}
