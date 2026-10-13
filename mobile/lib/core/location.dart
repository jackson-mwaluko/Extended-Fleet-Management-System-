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

/// `{gpsLat, gpsLng}` for an API payload, or an empty map without a fix.
Future<Map<String, double>> gpsPayload() async {
  final p = await currentPosition();
  if (p == null) return const {};
  return {'gpsLat': double.parse(p.latitude.toStringAsFixed(6)), 'gpsLng': double.parse(p.longitude.toStringAsFixed(6))};
}
