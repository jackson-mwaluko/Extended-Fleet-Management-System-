import 'dart:io';
import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:image_picker/image_picker.dart';
import 'package:uuid/uuid.dart';

import 'config.dart';
import 'local_db.dart';
import 'package:isar_community/isar.dart';

/// A failed API call, carrying the backend's own message so screens can show
/// it verbatim (the server already words them for drivers).
class ApiException implements Exception {
  ApiException(this.message, {this.status, this.timedOut = false, this.maintenance = false});
  final String message;
  final int? status;

  /// The server is in maintenance mode: writes stay queued and retry later.
  final bool maintenance;

  /// The server was reached but did not answer in time. A write may have
  /// been applied, so it must never be replayed from the offline queue.
  final bool timedOut;

  /// No connection at all — safe to queue writes and show saved data.
  bool get isNetwork => status == null && !timedOut;

  /// Either no connection or a slow server: reads may fall back to saved data.
  bool get isUnreachable => status == null;

  /// 409: someone else changed the record first (approved it, took the stock,
  /// answered the offer…). The data on screen is out of date; retrying the
  /// same change won't help.
  bool get isConflict => status == 409;

  @override
  String toString() => message;
}

/// Holds the session tokens. The access token lives in memory only; the
/// refresh token is kept in the platform keystore so the driver stays signed
/// in across app restarts.
class TokenStore {
  static const _refreshKey = 'fleetops.refreshToken';
  static const _companyKey = 'fleetops.actingCompany';
  static const _userKey = 'fleetops.lastUser';
  final _secure = const FlutterSecureStorage();

  String? accessToken;
  String? actingCompanyId;

  Future<String?> readRefreshToken() => _secure.read(key: _refreshKey);
  Future<void> saveRefreshToken(String? token) async {
    if (token == null || token.isEmpty) return;
    await _secure.write(key: _refreshKey, value: token);
  }

  Future<void> loadActingCompany() async => actingCompanyId = await _secure.read(key: _companyKey);
  Future<void> saveActingCompany(String? id) async {
    actingCompanyId = id;
    if (id == null) {
      await _secure.delete(key: _companyKey);
    } else {
      await _secure.write(key: _companyKey, value: id);
    }
  }

  /// Id of the user signed in on this phone, so the app can open offline.
  Future<String?> readLastUser() => _secure.read(key: _userKey);
  Future<void> saveLastUser(String? id) => id == null ? _secure.delete(key: _userKey) : _secure.write(key: _userKey, value: id);

  Future<void> clear() async {
    accessToken = null;
    actingCompanyId = null;
    await _secure.delete(key: _refreshKey);
    await _secure.delete(key: _companyKey);
    await _secure.delete(key: _userKey);
  }
}

/// Thin wrapper over the FleetOps REST API.
///
/// Mirrors the web client (frontend/src/api/client.js): bearer token on every
/// call, `X-Acting-Company` to pin the company, one silent refresh on 401 and a
/// single replay of idempotent reads when the database drops a connection.
/// Every response uses the `{success, data}` envelope; callers get `data`.
/// Online/offline state as seen by the API client. Screens show a banner
/// from it; the sync service flushes the outbox when it flips back online.
class NetworkStatus extends ChangeNotifier {
  bool offline = false;

  /// When the data on screen was saved, if it came from the local cache.
  DateTime? showingCacheFrom;

  void markOnline() {
    if (!offline && showingCacheFrom == null) return;
    offline = false;
    showingCacheFrom = null;
    notifyListeners();
  }

  void markOffline({DateTime? cacheFrom}) {
    final changed = !offline || (cacheFrom != null && cacheFrom != showingCacheFrom);
    offline = true;
    if (cacheFrom != null && (showingCacheFrom == null || cacheFrom.isBefore(showingCacheFrom!))) showingCacheFrom = cacheFrom;
    if (changed) notifyListeners();
  }
}

class ApiClient {
  ApiClient(this.tokens, {String? baseUrl}) {
    _dio = Dio(BaseOptions(
      baseUrl: baseUrl ?? AppConfig.apiUrl,
      connectTimeout: const Duration(seconds: 15),
      receiveTimeout: const Duration(seconds: 30),
      sendTimeout: const Duration(seconds: 60),
    ));
    _dio.interceptors.add(InterceptorsWrapper(onRequest: _onRequest, onError: _onError));
  }

  final TokenStore tokens;
  late final Dio _dio;
  Future<String>? _refreshing;
  static const _uuid = Uuid();

  /// Called when the refresh token is rejected, so the app can return to login.
  void Function()? onSessionExpired;

  /// Which app and phone this is (see DeviceIdentity) and where it is (see
  /// SessionLocation), read on every call so the server's activity log can
  /// name the device and place.
  Map<String, String> Function() clientHeaders = _noHeaders;
  static Map<String, String> _noHeaders() => const {};

  /// Local database for the read cache; set once at startup.
  Isar? db;

  /// Signed-in user, so cached data is never shown to someone else.
  String? userId;

  final network = NetworkStatus();

  /// When a change was last refused with 409 because someone else got there
  /// first. Loaded screens listen to it and fetch the latest copy.
  final conflicts = ValueNotifier<DateTime?>(null);

  /// System maintenance status from the server; null until first checked.
  /// Set by [checkMaintenance] and by any call refused with 503 MAINTENANCE.
  final maintenance = ValueNotifier<Map<String, dynamic>?>(null);

  /// GET /public/system-status — works signed out, so login sees it too.
  Future<void> checkMaintenance() async {
    try {
      final res = await _dio.get('/public/system-status');
      final data = res.data;
      if (data is Map && data['data'] is Map && data['data']['maintenance'] is Map) {
        maintenance.value = Map<String, dynamic>.from(data['data']['maintenance'] as Map);
      }
    } catch (_) {
      // Unreachable server: keep the last known status.
    }
  }
  DateTime? _freshUntil;

  /// Pull-to-refresh: ask the server to bypass its own dashboard caches
  /// (`?fresh=1`, as the web refresh buttons do) for the next few seconds.
  void forceFresh() => _freshUntil = DateTime.now().add(const Duration(seconds: 4));

  /// GET with a read-through cache: fresh data is saved locally, and when the
  /// phone has no connection the last saved copy is returned instead.
  Future<dynamic> get(String path, {Map<String, dynamic>? query, bool cache = true, Duration? timeout, bool fresh = false, bool fallbackToCache = true}) async {
    final envelope = await _getEnvelope(path, query: query, cache: cache, timeout: timeout, fresh: fresh, fallbackToCache: fallbackToCache);
    return envelope['data'];
  }

  /// Full response envelope, for endpoints that put extra keys next to `data`.
  Future<Map<String, dynamic>> getRaw(String path, {Map<String, dynamic>? query, bool cache = true, Duration? timeout}) =>
      _getEnvelope(path, query: query, cache: cache, timeout: timeout);

  /// The saved copy of a GET, if any, without touching the network.
  Future<({dynamic data, DateTime savedAt})?> peek(String path, {Map<String, dynamic>? query}) async {
    final row = await _readCache(_cacheKey(path, query));
    if (row == null) return null;
    return (data: (jsonDecode(row.body) as Map)['data'], savedAt: row.savedAt);
  }

  Future<Map<String, dynamic>> _getEnvelope(String path, {Map<String, dynamic>? query, required bool cache, Duration? timeout, bool fresh = false, bool fallbackToCache = true}) async {
    final key = cache ? _cacheKey(path, query) : null;
    final params = {...?query, if (fresh || (_freshUntil != null && DateTime.now().isBefore(_freshUntil!))) 'fresh': '1'};
    try {
      final res = await _dio.get(path, queryParameters: params, options: timeout == null ? null : Options(receiveTimeout: timeout));
      final body = res.data is Map ? Map<String, dynamic>.from(res.data as Map) : <String, dynamic>{'data': res.data};
      network.markOnline();
      if (key != null) unawaited(_saveCache(key, body));
      return body;
    } on DioException catch (e) {
      final error = _toApiException(e);
      if (error.isUnreachable || (error.status != null && error.status! >= 500)) {
        final cached = key == null || !fallbackToCache ? null : await _readCache(key);
        // A slow server is not "offline"; only a missing connection is.
        if (error.isNetwork) network.markOffline(cacheFrom: cached?.savedAt);
        if (cached != null) return Map<String, dynamic>.from(jsonDecode(cached.body) as Map);
      }
      throw error;
    }
  }

  String _cacheKey(String path, Map<String, dynamic>? query) {
    final q = (query == null || query.isEmpty) ? '' : '?${(query.entries.toList()..sort((a, b) => a.key.compareTo(b.key))).map((e) => '${e.key}=${e.value}').join('&')}';
    return '${userId ?? '-'}|${tokens.actingCompanyId ?? 'ALL'}|$path$q';
  }

  Future<void> _saveCache(String key, Map<String, dynamic> body) async {
    final isar = db;
    if (isar == null) return;
    try {
      final row = CachedResponse()
        ..key = key
        ..body = jsonEncode(body)
        ..savedAt = DateTime.now();
      await isar.writeTxn(() => isar.cachedResponses.putByKey(row));
    } catch (_) {
      // A cache write must never break a screen.
    }
  }

  Future<CachedResponse?> _readCache(String key) async {
    try {
      return await db?.cachedResponses.getByKey(key);
    } catch (_) {
      return null;
    }
  }

  /// Saves an arbitrary JSON value under [key] (used for the signed-in user,
  /// so the app can open offline).
  Future<void> remember(String key, Object value) => _saveCache('${userId ?? '-'}|local|$key', {'data': value});
  Future<dynamic> recall(String key, {String? forUser}) async {
    final row = await _readCache('${forUser ?? userId ?? '-'}|local|$key');
    return row == null ? null : (jsonDecode(row.body) as Map)['data'];
  }

  Future<void> clearCache() async {
    final isar = db;
    if (isar == null) return;
    await isar.writeTxn(() => isar.cachedResponses.clear());
  }

  Future<dynamic> post(String path, [Object? body, Map<String, String>? headers]) =>
      _send(() => _dio.post(path, data: body, options: headers == null ? null : Options(headers: headers)));

  Future<dynamic> put(String path, [Object? body]) => _send(() => _dio.put(path, data: body));

  /// A POST that may take long to answer (the AI assistant reads several reports).
  Future<dynamic> postSlow(String path, Object? body, {Duration timeout = const Duration(minutes: 3)}) =>
      _send(() => _dio.post(path, data: body, options: Options(receiveTimeout: timeout, sendTimeout: const Duration(minutes: 2))));

  Future<dynamic> delete(String path) => _send(() => _dio.delete(path));

  /// Downloads a file (PDF, Excel…) as raw bytes with the user's session.
  /// Error bodies arrive as bytes too, so they are decoded to show the server's message.
  Future<Uint8List> getBytes(String path, {Map<String, dynamic>? query, Duration? timeout}) async {
    try {
      final res = await _dio.get<List<int>>(path,
          queryParameters: query, options: Options(responseType: ResponseType.bytes, receiveTimeout: timeout ?? const Duration(seconds: 120)));
      network.markOnline();
      return Uint8List.fromList(res.data ?? const []);
    } on DioException catch (e) {
      var err = e;
      final raw = e.response?.data;
      if (raw is List<int>) {
        try {
          err = e.copyWith(response: Response(requestOptions: e.requestOptions, statusCode: e.response?.statusCode, data: jsonDecode(utf8.decode(raw))));
        } catch (_) {}
      }
      final error = _toApiException(err);
      if (error.isNetwork) network.markOffline();
      throw error;
    }
  }

  Future<dynamic> patch(String path, [Object? body, Map<String, String>? headers]) =>
      _send(() => _dio.patch(path, data: body, options: headers == null ? null : Options(headers: headers)));

  /// Opens a long-lived Server-Sent Events response (live chat and alerts).
  /// The server pings every 25 s, so a quiet minute means the link is dead.
  Future<Stream<List<int>>> openEventStream(String path) async {
    try {
      final res = await _dio.get<ResponseBody>(
        path,
        options: Options(responseType: ResponseType.stream, receiveTimeout: const Duration(seconds: 70), headers: {'Accept': 'text/event-stream'}),
      );
      network.markOnline();
      return res.data!.stream;
    } on DioException catch (e) {
      throw _toApiException(e);
    }
  }

  /// Uploads a file already saved on the phone (used by the offline outbox).
  Future<Map<String, dynamic>> uploadPath(String filePath, {String path = '/fleet/uploads'}) async {
    final form = FormData.fromMap({'file': await MultipartFile.fromFile(filePath, filename: filePath.split(RegExp(r'[\\/]')).last)});
    final data = await post(path, form);
    return Map<String, dynamic>.from(data as Map);
  }

  /// Uploads a photo to a Fleet upload endpoint and returns `{key, url}`.
  /// [fields] go with the file (e.g. a document type).
  Future<Map<String, dynamic>> upload(XFile file, {String path = '/fleet/uploads', String field = 'file', Map<String, dynamic> fields = const {}}) async {
    // A file picked from Files may have no plain path (Android content URI): send its bytes then.
    final part = file.path.isNotEmpty && File(file.path).existsSync()
        ? await MultipartFile.fromFile(file.path, filename: file.name)
        : MultipartFile.fromBytes(await file.readAsBytes(), filename: file.name);
    final form = FormData.fromMap({...fields, field: part});
    final data = await post(path, form);
    return Map<String, dynamic>.from(data as Map);
  }

  /// Turns a server-relative file URL (e.g. `/api/profile/avatar/x.png`) into
  /// one an image widget can load.
  String? absoluteUrl(String? url) {
    if (url == null || url.isEmpty) return null;
    if (url.startsWith('http')) return url;
    final base = Uri.parse(_dio.options.baseUrl);
    return base.replace(path: url.startsWith('/') ? url : '/$url', query: null).toString();
  }

  /// Exchanges the stored refresh token for a new access token.
  Future<String> refresh() {
    return _refreshing ??= () async {
      try {
        final stored = await tokens.readRefreshToken();
        if (stored == null) throw ApiException('Session expired', status: 401);
        final res = await _dio.post('/auth/refresh', data: {'refreshToken': stored});
        final data = res.data['data'] as Map;
        await tokens.saveRefreshToken(data['refreshToken'] as String?);
        return tokens.accessToken = data['accessToken'] as String;
      } on DioException catch (e) {
        throw _toApiException(e);
      } finally {
        _refreshing = null;
      }
    }();
  }

  Future<dynamic> _send(Future<Response<dynamic>> Function() call) async {
    try {
      final res = await call();
      network.markOnline();
      final body = res.data;
      return body is Map ? body['data'] : body;
    } on DioException catch (e) {
      final error = _toApiException(e);
      if (error.isNetwork) network.markOffline();
      if (error.isConflict) {
        // What is on screen is stale: skip the server's caches on the next
        // reads and tell loaded screens to refetch.
        forceFresh();
        conflicts.value = DateTime.now();
      }
      throw error;
    }
  }

  void _onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    final token = tokens.accessToken;
    if (token != null) options.headers['Authorization'] = 'Bearer $token';
    final company = tokens.actingCompanyId;
    if (company != null && company != 'ALL') options.headers['X-Acting-Company'] = company;
    options.headers['X-Request-ID'] ??= _uuid.v4();
    clientHeaders().forEach((k, v) => options.headers[k] ??= v);
    handler.next(options);
  }

  Future<void> _onError(DioException error, ErrorInterceptorHandler handler) async {
    final options = error.requestOptions;
    final status = error.response?.statusCode;
    final method = options.method.toUpperCase();

    // The backend returns a controlled 500/503 when PostgreSQL drops an idle
    // socket. Replay reads once; never replay writes.
    final message = _messageOf(error.response?.data) ?? '';
    final transientDb = (status == 500 || status == 503) &&
        RegExp(r'database connection was interrupted|server has closed the connection|connection.*reset|forcibly closed', caseSensitive: false)
            .hasMatch(message);
    if (transientDb && method == 'GET' && options.extra['dbRetry'] != true) {
      options.extra['dbRetry'] = true;
      await Future<void>.delayed(const Duration(milliseconds: 250));
      try {
        return handler.resolve(await _dio.fetch(options));
      } on DioException catch (e) {
        return handler.next(e);
      }
    }

    final isAuthCall = options.path.contains('/auth/');
    if (status == 401 && !isAuthCall && options.extra['retried'] != true) {
      options.extra['retried'] = true;
      try {
        final token = await refresh();
        options.headers['Authorization'] = 'Bearer $token';
        return handler.resolve(await _dio.fetch(options));
      } catch (_) {
        await tokens.clear();
        onSessionExpired?.call();
      }
    }
    final maintenanceInfo = status == 503 ? _maintenanceOf(error.response?.data) : null;
    if (maintenanceInfo != null) maintenance.value = maintenanceInfo;
    handler.next(error);
  }

  ApiException _toApiException(DioException e) {
    final status = e.response?.statusCode;
    final serverMessage = _messageOf(e.response?.data);
    if (serverMessage != null) {
      // A module under maintenance: show its message and keep queued writes for later,
      // but do not close the whole app (that is only for MAINTENANCE).
      final inMaintenance = status == 503 && (_maintenanceOf(e.response?.data) != null || _isModuleMaintenance(e.response?.data));
      return ApiException(serverMessage, status: status, maintenance: inMaintenance);
    }
    switch (e.type) {
      case DioExceptionType.receiveTimeout:
        return ApiException('FleetOps is taking too long to answer. Try again in a moment.', timedOut: true);
      case DioExceptionType.connectionTimeout:
      case DioExceptionType.sendTimeout:
      case DioExceptionType.connectionError:
        return ApiException('Could not reach the FleetOps server. Please try again in a moment.');
      default:
        return ApiException(status == null ? 'Something went wrong. Please try again.' : 'Request failed ($status)', status: status);
    }
  }

  static bool _isModuleMaintenance(dynamic body) =>
      body is Map && body['details'] is Map && (body['details'] as Map)['code'] == 'MODULE_MAINTENANCE';

  static Map<String, dynamic>? _maintenanceOf(dynamic body) {
    if (body is! Map || body['details'] is! Map) return null;
    final details = body['details'] as Map;
    if (details['code'] != 'MAINTENANCE') return null;
    final info = details['maintenance'];
    return info is Map ? Map<String, dynamic>.from(info) : {'active': true};
  }

  static String? _messageOf(dynamic body) {
    if (body is Map && body['message'] is String && (body['message'] as String).isNotEmpty) return body['message'] as String;
    return null;
  }
}
