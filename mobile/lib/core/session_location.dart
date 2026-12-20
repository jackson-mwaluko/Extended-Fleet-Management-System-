import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:geolocator/geolocator.dart';

/// Where the phone is while the app is in use, for the activity log and the
/// mobile device register.
///
/// Read when the app starts, at each sign-in and open, and every few minutes
/// while it stays on screen. Never in the background, and never
/// blocking: without a fix the server is told why (denied, off, unavailable)
/// and the action goes ahead.
class SessionLocation with WidgetsBindingObserver {
  static const _every = Duration(minutes: 5);

  Position? _fix;
  DateTime? _fixAt;
  String _status = 'pending';
  Timer? _timer;
  Future<void>? _reading;
  bool _active = false;

  /// Sent on every API call: X-Geo "lat,lng,accuracy,ageSeconds", or X-Geo-Status.
  Map<String, String> get headers {
    final fix = _fix;
    final at = _fixAt;
    if (fix == null || at == null) return {'X-Geo-Status': _status};
    final age = DateTime.now().difference(at).inSeconds.clamp(0, 1 << 30);
    return {
      'X-Geo': '${fix.latitude.toStringAsFixed(6)},${fix.longitude.toStringAsFixed(6)},${fix.accuracy.round()},$age',
    };
  }

  /// Starts reading (and asks for permission once) — call at launch.
  Future<void> start() async {
    if (!_active) {
      _active = true;
      WidgetsBinding.instance.addObserver(this);
      _timer = Timer.periodic(_every, (_) => refresh());
    }
    await refresh(ask: true);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _timer ??= Timer.periodic(_every, (_) => refresh());
      refresh();
    } else if (state == AppLifecycleState.paused || state == AppLifecycleState.hidden) {
      // Only while in use.
      _timer?.cancel();
      _timer = null;
    }
  }

  /// Reads a fix; concurrent calls share one reading.
  Future<void> refresh({bool ask = false}) => _reading ??= _read(ask).whenComplete(() => _reading = null);

  Future<void> _read(bool ask) async {
    try {
      if (!await Geolocator.isLocationServiceEnabled()) {
        _status = 'off';
        return;
      }
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied && ask) permission = await Geolocator.requestPermission();
      if (permission == LocationPermission.denied || permission == LocationPermission.deniedForever) {
        _status = 'denied';
        return;
      }
      final fix = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.medium, timeLimit: Duration(seconds: 10)),
      ).catchError((_) => Geolocator.getLastKnownPosition().then((p) => p ?? (throw StateError('no fix'))));
      _fix = fix;
      _fixAt = fix.timestamp.isAfter(DateTime.now()) ? DateTime.now() : fix.timestamp;
    } catch (e) {
      if (_fix == null) _status = 'unavailable';
      debugPrint('Session location unavailable: $e');
    }
  }
}
