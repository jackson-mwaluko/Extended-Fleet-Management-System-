import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api_client.dart';
import 'json.dart';

/// One open Server-Sent Events link to `/notifications/stream` while the app
/// is in the foreground and someone is signed in. Chat screens and the bell
/// listen here, so messages and alerts appear without refreshing. In the
/// background the phone relies on FCM pushes instead.
class LiveEvents {
  LiveEvents(this.api);

  final ApiClient api;
  final _chat = StreamController<Json>.broadcast();
  final _alerts = StreamController<Json>.broadcast();
  final _connected = StreamController<void>.broadcast();

  /// `{threadId, type: 'message' | 'read', message?, clientId?}`
  Stream<Json> get chat => _chat.stream;

  /// New or updated in-app notifications.
  Stream<Json> get alerts => _alerts.stream;

  /// Fires on every (re)connect, so screens can catch up on anything sent
  /// while the link was down.
  Stream<void> get connected => _connected.stream;

  StreamSubscription<String>? _sub;
  Timer? _retry;
  bool _wanted = false;
  bool _connecting = false;
  int _attempt = 0;

  void start() {
    if (_wanted) return;
    _wanted = true;
    _connect();
  }

  void stop() {
    _wanted = false;
    _retry?.cancel();
    _sub?.cancel();
    _sub = null;
  }

  Future<void> _connect() async {
    if (!_wanted || _sub != null || _connecting) return;
    _connecting = true;
    try {
      final bytes = await api.openEventStream('/notifications/stream');
      if (!_wanted) return;
      _attempt = 0;
      String event = 'message';
      final data = StringBuffer();
      _sub = utf8.decoder.bind(bytes).transform(const LineSplitter()).listen(
        (line) {
          if (line.isEmpty) {
            if (data.isNotEmpty) _dispatch(event, data.toString());
            event = 'message';
            data.clear();
          } else if (line.startsWith('event:')) {
            event = line.substring(6).trim();
          } else if (line.startsWith('data:')) {
            if (data.isNotEmpty) data.write('\n');
            data.write(line.substring(5).trimLeft());
          }
        },
        onError: (_) => _dropped(),
        onDone: _dropped,
        cancelOnError: true,
      );
      _connected.add(null);
    } catch (_) {
      _scheduleRetry();
    } finally {
      _connecting = false;
    }
  }

  void _dispatch(String event, String raw) {
    final Object? decoded;
    try {
      decoded = jsonDecode(raw);
    } catch (_) {
      return;
    }
    if (decoded is! Map) return;
    final json = decoded.cast<String, dynamic>();
    if (event == 'chat') _chat.add(json);
    if (event == 'notification') _alerts.add(json);
  }

  void _dropped() {
    _sub = null;
    _scheduleRetry();
  }

  /// 1, 2, 4 … 30 s between attempts, so a phone without signal does not spin.
  void _scheduleRetry() {
    if (!_wanted) return;
    _retry?.cancel();
    final seconds = min(30, 1 << min(_attempt++, 5));
    _retry = Timer(Duration(seconds: seconds), _connect);
  }
}

/// Created in main() and injected with an override.
final liveProvider = Provider<LiveEvents>((ref) => throw UnimplementedError('liveProvider must be overridden'));
