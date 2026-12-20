import 'dart:async';
import 'dart:convert';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

import 'api_client.dart';

/// Runs in its own isolate when a push arrives while the app is closed or in
/// the background. Pushes with a `notification` block are shown by the OS
/// already, so there is nothing to do here; it only has to exist.
@pragma('vm:entry-point')
Future<void> firebaseBackgroundHandler(RemoteMessage message) async {}

const _channel = AndroidNotificationChannel(
  'fleetops_alerts',
  'FleetOps alerts',
  description: 'Trip, workshop and approval alerts from FleetOps.',
  importance: Importance.high,
);

/// Firebase Cloud Messaging: registers this phone's token with the server
/// for the signed-in user, so `notify()` on the backend also reaches the
/// phone, and shows pushes that arrive while the app is open.
class PushService {
  PushService(this.api);

  final ApiClient api;
  final _messaging = FirebaseMessaging.instance;
  final _local = FlutterLocalNotificationsPlugin();
  StreamSubscription<String>? _refreshSub;
  String? _registered;

  /// Whether this phone's push token is on the server for the signed-in user.
  bool get registered => _registered != null;

  /// The user tapped a push (or its in-app banner); receives its data.
  void Function(Map<String, dynamic> data)? onOpen;

  /// Return true to skip the banner for a push that arrives while the app is
  /// open, e.g. a message in the chat already on screen.
  bool Function(Map<String, dynamic> data)? suppressForeground;

  Future<void> init() async {
    await _local.initialize(
      settings: const InitializationSettings(
        android: AndroidInitializationSettings('@mipmap/ic_launcher'),
        iOS: DarwinInitializationSettings(requestAlertPermission: false, requestBadgePermission: false, requestSoundPermission: false),
      ),
      onDidReceiveNotificationResponse: (response) {
        final payload = response.payload;
        if (payload == null) return;
        try {
          onOpen?.call(Map<String, dynamic>.from(jsonDecode(payload) as Map));
        } catch (_) {}
      },
    );
    await _local.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>()?.createNotificationChannel(_channel);
    // iOS shows banners itself while the app is open; Android needs _showForeground.
    await _messaging.setForegroundNotificationPresentationOptions(alert: true, badge: true, sound: true);
    FirebaseMessaging.onMessage.listen(_showForeground);
    FirebaseMessaging.onMessageOpenedApp.listen((m) => onOpen?.call(m.data));
  }

  /// A push that launched the app from closed. Call once [onOpen] is set.
  Future<void> handleLaunch() async {
    final initial = await _messaging.getInitialMessage();
    if (initial != null) onOpen?.call(initial.data);
  }

  /// Asks for permission and sends the token to the server. Called after
  /// every sign-in or session restore; failures are silent because pushes
  /// are a convenience on top of the in-app notification list.
  Future<void> register() async {
    try {
      final settings = await _messaging.requestPermission();
      if (settings.authorizationStatus == AuthorizationStatus.denied) return;
      final token = await _messaging.getToken();
      if (token != null) await _send(token);
      _refreshSub ??= _messaging.onTokenRefresh.listen(_send);
    } catch (e) {
      debugPrint('Push registration failed: $e');
    }
  }

  /// Detaches this phone from the user signing out, so the next person to
  /// sign in on it does not receive their alerts. Must run while the access
  /// token is still valid.
  Future<void> unregister() async {
    final token = _registered;
    await _refreshSub?.cancel();
    _refreshSub = null;
    _registered = null;
    if (token == null) return;
    try {
      await api.post('/notifications/devices/remove', {'token': token});
    } catch (_) {
      // Offline sign-out: the server drops the token when it next fails to deliver.
    }
  }

  Future<void> _send(String token) async {
    await api.post('/notifications/devices', {'token': token, 'platform': defaultTargetPlatform.name});
    _registered = token;
  }

  void _showForeground(RemoteMessage message) {
    final n = message.notification;
    if (n == null || defaultTargetPlatform != TargetPlatform.android) return;
    if (suppressForeground?.call(message.data) == true) return;
    _local.show(
      id: message.hashCode,
      title: n.title,
      body: n.body,
      payload: jsonEncode(message.data),
      notificationDetails: NotificationDetails(
        android: AndroidNotificationDetails(_channel.id, _channel.name, channelDescription: _channel.description, importance: Importance.high, priority: Priority.high),
      ),
    );
  }
}
