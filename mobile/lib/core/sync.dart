import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';
import 'package:isar_community/isar.dart';
import 'package:path_provider/path_provider.dart';
import 'package:uuid/uuid.dart';

import 'api_client.dart';
import 'local_db.dart';

enum SubmitResult { sent, queued }

/// Marks a failed entry the server refused with 409 (someone else changed the
/// record first), kept in [OutboxEntry.lastError] so no schema change is needed.
const _conflictMark = 'CONFLICT|';

extension OutboxEntryConflict on OutboxEntry {
  /// Refused because someone else changed the record first: resending the
  /// same change won't succeed, so the app offers to discard it.
  bool get isConflict => lastError?.startsWith(_conflictMark) ?? false;

  /// The server's reason, without the internal marker.
  String? get errorText => isConflict ? lastError!.substring(_conflictMark.length) : lastError;
}

/// Offline-first writes.
///
/// [submit] sends straight away when the server is reachable. With no signal
/// the request (and any photo) is saved in Isar and replayed in order once
/// the phone reconnects. Entries the server rejects are kept as `failed` so
/// the user can see why and retry or discard them.
class SyncService extends ChangeNotifier {
  SyncService(this.api, this._db);

  final ApiClient api;

  /// Null only in widget tests that render screens without a database.
  final Isar? _db;
  Isar get db => _db!;

  List<OutboxEntry> entries = const [];
  bool syncing = false;
  DateTime? lastSyncedAt;

  StreamSubscription<void>? _watch;
  StreamSubscription<List<ConnectivityResult>>? _connectivity;
  Timer? _timer;
  bool _wasOffline = false;

  List<OutboxEntry> get pending => entries.where((e) => e.status == OutboxStatus.pending).toList();
  List<OutboxEntry> get failed => entries.where((e) => e.status == OutboxStatus.failed).toList();

  void start() {
    if (_db == null) return;
    _watch ??= db.outboxEntrys.watchLazy(fireImmediately: true).listen((_) => _reload());
    _connectivity ??= Connectivity().onConnectivityChanged.listen((results) {
      if (results.any((r) => r != ConnectivityResult.none)) unawaited(sync());
    });
    _timer ??= Timer.periodic(const Duration(seconds: 45), (_) {
      if (pending.isNotEmpty) unawaited(sync());
    });
    api.network.addListener(_onNetworkChange);
  }

  void _onNetworkChange() {
    final offline = api.network.offline;
    if (_wasOffline && !offline && pending.isNotEmpty) unawaited(sync());
    _wasOffline = offline;
  }

  /// Reloads the queue for the signed-in user (call after login/logout).
  Future<void> _reload() async {
    if (_db == null) return;
    final user = api.userId;
    entries = user == null ? const [] : await db.outboxEntrys.filter().userIdEqualTo(user).sortByCreatedAt().findAll();
    notifyListeners();
  }

  Future<void> refreshForUser() => _reload();

  /// When [photoUploadPath] contains `:id`, the photo is attached *after* the
  /// record is created (e.g. `/sheq/reports/:id/attachments`).
  static bool _attachAfter(String? uploadPath) => uploadPath?.contains(':id') ?? false;

  /// Sends now if possible, otherwise saves for later. Never throws for a
  /// missing connection; server validation errors are still thrown so the
  /// form can show them while the user is looking.
  Future<SubmitResult> submit({
    String method = 'POST',
    required String path,
    required Map<String, dynamic> body,
    required String label,
    String? kind,
    String? refId,
    String? code,
    XFile? photo,
    String? photoField,
    String photoUploadPath = '/fleet/uploads',
  }) async {
    // Keep order: if older changes are still waiting, queue behind them.
    if (pending.isEmpty) {
      final live = Map<String, dynamic>.from(body);
      String? uploadedKey;
      try {
        if (photo != null && photoField != null && !_attachAfter(photoUploadPath)) {
          final uploaded = await api.upload(photo, path: photoUploadPath);
          uploadedKey = uploaded['key'] as String?;
          _applyPhoto(live, photoField, uploaded);
        }
        final created = await _send(method, path, live, api.tokens.actingCompanyId);
        if (photo != null && _attachAfter(photoUploadPath)) {
          final id = created is Map ? created['id'] : null;
          // The record exists; a failed attachment must not duplicate it.
          if (id != null) {
            try {
              await api.upload(photo, path: photoUploadPath.replaceFirst(':id', '$id'));
            } on ApiException catch (e) {
              if (!e.isNetwork && !e.maintenance) rethrow;
              await _enqueue(method: 'UPLOAD', path: photoUploadPath.replaceFirst(':id', '$id'), body: const {}, label: '$label · photo', kind: kind, refId: refId, code: code, photo: photo, photoField: 'file', photoUploadPath: photoUploadPath.replaceFirst(':id', '$id'));
            }
          }
        }
        return SubmitResult.sent;
      } on ApiException catch (e) {
        // Offline or in maintenance: keep it on the phone and send it later.
        if (!e.isNetwork && !e.maintenance) rethrow;
        if (uploadedKey != null) {
          body = live;
          photo = null;
        }
      }
    }
    await _enqueue(method: method, path: path, body: body, label: label, kind: kind, refId: refId, code: code, photo: photo, photoField: photoField, photoUploadPath: photoUploadPath);
    unawaited(sync());
    return SubmitResult.queued;
  }

  Future<void> _enqueue({
    required String method,
    required String path,
    required Map<String, dynamic> body,
    required String label,
    String? kind,
    String? refId,
    String? code,
    XFile? photo,
    String? photoField,
    required String photoUploadPath,
  }) async {
    String? savedPhoto;
    if (photo != null) {
      // Picker files live in a temp folder the OS may clear; keep our own copy.
      final dir = Directory('${(await getApplicationDocumentsDirectory()).path}/outbox');
      await dir.create(recursive: true);
      final ext = photo.name.contains('.') ? photo.name.substring(photo.name.lastIndexOf('.')) : '.jpg';
      savedPhoto = '${dir.path}/${const Uuid().v4()}$ext';
      await File(photo.path).copy(savedPhoto);
    }
    final entry = OutboxEntry()
      ..userId = api.userId ?? '-'
      ..method = method
      ..path = path
      ..body = jsonEncode(body)
      ..label = label
      ..kind = kind
      ..refId = refId
      ..code = code
      ..photoPath = savedPhoto
      ..photoField = photoField
      ..photoUploadPath = photoUploadPath
      ..companyId = api.tokens.actingCompanyId
      ..createdAt = DateTime.now();
    await db.writeTxn(() => db.outboxEntrys.put(entry));
  }

  Future<void>? _running;

  /// Replays waiting entries oldest first. Concurrent callers share the run
  /// in progress. Stops at the first connection failure; a server rejection
  /// marks that entry failed and moves on.
  Future<void> sync() {
    if (api.userId == null) return Future.value();
    // A run in progress may already have given up on a dropped connection, so
    // a call made now (e.g. "Send now" once signal is back) always gets its
    // own pass after it. `_running` is cleared before the chained call runs.
    final running = _running;
    if (running != null) return running.then((_) => sync());
    return _running = _run().whenComplete(() => _running = null);
  }

  Future<void> _run() async {
    syncing = true;
    notifyListeners();
    try {
      await _pass();
      lastSyncedAt = DateTime.now();
    } finally {
      syncing = false;
      await _reload();
    }
  }

  Future<void> _pass() async {
    final attempted = <int>{};
    {
      while (true) {
        await _reload();
        final batch = pending.where((e) => !attempted.contains(e.id)).toList();
        if (batch.isEmpty) break;
        var connectionLost = false;
        for (final entry in batch) {
          attempted.add(entry.id);
          try {
            await _replay(entry);
          } on ApiException catch (e) {
            if (e.isNetwork || e.maintenance) {
              connectionLost = true;
              break;
            }
            entry
              ..status = OutboxStatus.failed
              ..attempts = entry.attempts + 1
              ..lastError = e.isConflict ? '$_conflictMark${e.message}' : e.message;
            await db.writeTxn(() => db.outboxEntrys.put(entry));
          }
        }
        if (connectionLost) break;
      }
    }
  }

  Future<void> _replay(OutboxEntry entry) async {
    final body = Map<String, dynamic>.from(jsonDecode(entry.body) as Map);
    if (entry.method == 'UPLOAD' && entry.photoPath != null) {
      await api.uploadPath(entry.photoPath!, path: entry.path);
      await _done(entry);
      return;
    }
    if (entry.photoPath != null && entry.photoField != null && _attachAfter(entry.photoUploadPath)) {
      final created = await _send(entry.method, entry.path, body, entry.companyId);
      final id = created is Map ? created['id'] : null;
      if (id == null) return _done(entry);
      // The record exists now; turn the rest into a plain photo upload so a
      // retry never creates it twice.
      entry
        ..method = 'UPLOAD'
        ..path = entry.photoUploadPath!.replaceFirst(':id', '$id');
      await db.writeTxn(() => db.outboxEntrys.put(entry));
      await api.uploadPath(entry.photoPath!, path: entry.path);
      await _done(entry);
      return;
    }
    if (entry.photoPath != null && entry.photoField != null) {
      _applyPhoto(body, entry.photoField!, await api.uploadPath(entry.photoPath!, path: entry.photoUploadPath ?? '/fleet/uploads'));
      // Remember the uploaded key so a retry doesn't upload twice.
      final photo = entry.photoPath!;
      entry
        ..body = jsonEncode(body)
        ..photoPath = null;
      await db.writeTxn(() => db.outboxEntrys.put(entry));
      _deleteFile(photo);
    }
    await _send(entry.method, entry.path, body, entry.companyId);
    await _done(entry);
  }

  Future<void> _done(OutboxEntry entry) async {
    await db.writeTxn(() => db.outboxEntrys.delete(entry.id));
    if (entry.photoPath != null) _deleteFile(entry.photoPath!);
  }

  void _deleteFile(String path) => unawaited(File(path).delete().then((_) {}, onError: (_) {}));

  Future<void> retry(OutboxEntry entry) async {
    entry
      ..status = OutboxStatus.pending
      ..lastError = null;
    await db.writeTxn(() => db.outboxEntrys.put(entry));
    await sync();
  }

  Future<void> discard(OutboxEntry entry) => _done(entry);

  Future<dynamic> _send(String method, String path, Map<String, dynamic> body, String? companyId) {
    final headers = companyId == null || companyId == 'ALL' ? null : {'X-Acting-Company': companyId};
    return method == 'PATCH' ? api.patch(path, body, headers) : api.post(path, body, headers);
  }

  @override
  void dispose() {
    _watch?.cancel();
    _connectivity?.cancel();
    _timer?.cancel();
    api.network.removeListener(_onNetworkChange);
    super.dispose();
  }
}

/// Created in main() and injected with an override. Widgets that show queue
/// state wrap themselves in a ListenableBuilder on it.
final syncProvider = Provider<SyncService>((ref) => throw UnimplementedError('syncProvider must be overridden'));

/// Puts an uploaded file into [body]: its key in `field`, or — when the
/// field is named like `photos[]` — appended as `{key, url, fileName,
/// mimeType}` to a list under `photos`, the shape the web app also sends.
void _applyPhoto(Map<String, dynamic> body, String field, Map<String, dynamic> uploaded) {
  if (!field.endsWith('[]')) {
    body[field] = uploaded['key'];
    return;
  }
  final name = field.substring(0, field.length - 2);
  final existing = body[name] is List ? List<dynamic>.from(body[name] as List) : <dynamic>[];
  body[name] = [
    ...existing,
    {'key': uploaded['key'], 'url': uploaded['url'], 'fileName': uploaded['fileName'], 'mimeType': uploaded['mimeType']},
  ];
}
