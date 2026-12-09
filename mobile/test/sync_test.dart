import 'dart:convert';
import 'dart:io';

import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/local_db.dart';
import 'package:fleetops_mobile/core/sync.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:isar_community/isar.dart';

/// API double: records calls, and can pretend the phone has no signal or
/// that the server rejects a request.
class FakeApi extends ApiClient {
  FakeApi() : super(TokenStore());

  bool offline = false;
  final sent = <(String, String, Map<String, dynamic>)>[];
  final rejectPaths = <String>{};
  final conflictPaths = <String>{};

  @override
  Future<dynamic> post(String path, [Object? body, Map<String, String>? headers]) async {
    if (offline) throw ApiException('No connection to FleetOps.');
    if (rejectPaths.contains(path)) throw ApiException('Rejected by server', status: 400);
    if (conflictPaths.contains(path)) throw ApiException('This offer has already been answered', status: 409);
    sent.add(('POST', path, Map<String, dynamic>.from(body as Map)));
    return {'id': 'srv-${sent.length}'};
  }

  @override
  Future<Map<String, dynamic>> uploadPath(String filePath, {String path = '/fleet/uploads'}) async {
    if (offline) throw ApiException('No connection to FleetOps.');
    sent.add(('UPLOAD', path, {'file': filePath}));
    return {'key': 'uploaded-key'};
  }
}

void main() {
  late Isar db;
  late FakeApi api;
  late SyncService sync;

  setUpAll(() async {
    await Isar.initializeIsarCore(download: true);
  });

  setUp(() async {
    final dir = await Directory.systemTemp.createTemp('fleetops_sync_test');
    db = await Isar.open([CachedResponseSchema, OutboxEntrySchema], directory: dir.path, name: 'test${DateTime.now().microsecondsSinceEpoch}');
    api = FakeApi()..userId = 'u1';
    sync = SyncService(api, db);
    await sync.refreshForUser();
  });

  tearDown(() => db.close(deleteFromDisk: true));

  test('online submit is sent straight away', () async {
    final result = await sync.submit(path: '/fleet/fuel/requests', body: {'requestedLitres': 200}, label: 'Fuel');
    expect(result, SubmitResult.sent);
    expect(api.sent.single.$2, '/fleet/fuel/requests');
    expect(await db.outboxEntrys.count(), 0);
  });

  test('offline submits are queued and replayed in order on reconnect', () async {
    api.offline = true;
    expect(await sync.submit(path: '/fleet/trips/t1/updates', body: {'status': 'LOADING'}, label: 'Loading', kind: 'journey', refId: 't1', code: 'LOADING'), SubmitResult.queued);
    expect(await sync.submit(path: '/fleet/trips/t1/updates', body: {'status': 'LOADED', 'loadedTonnes': 30}, label: 'Loaded', kind: 'journey', refId: 't1', code: 'LOADED'), SubmitResult.queued);
    await sync.refreshForUser();
    expect(sync.pending.map((e) => e.code), ['LOADING', 'LOADED']);

    api.offline = false;
    await sync.sync();
    expect(api.sent.map((c) => c.$3['status']), ['LOADING', 'LOADED']);
    expect(await db.outboxEntrys.count(), 0);
  });

  test('a new change waits behind older queued ones even when back online', () async {
    api.offline = true;
    await sync.submit(path: '/fleet/trips/t1/updates', body: {'status': 'LOADING'}, label: 'Loading');
    await sync.refreshForUser();
    api.offline = false;
    // Sync is triggered by submit; the older entry must still go first.
    final result = await sync.submit(path: '/fleet/trips/t1/updates', body: {'status': 'LOADED'}, label: 'Loaded');
    expect(result, SubmitResult.queued);
    await sync.sync();
    expect(api.sent.map((c) => c.$3['status']), ['LOADING', 'LOADED']);
  });

  test('server rejections are kept as failed with the reason, others still send', () async {
    api.offline = true;
    await sync.submit(path: '/bad', body: {'a': 1}, label: 'Bad');
    await sync.submit(path: '/good', body: {'b': 2}, label: 'Good');
    api
      ..offline = false
      ..rejectPaths.add('/bad');
    await sync.sync();
    expect(api.sent.map((c) => c.$2), ['/good']);
    expect(sync.failed.single.lastError, 'Rejected by server');

    api.rejectPaths.clear();
    await sync.retry(sync.failed.single);
    expect(await db.outboxEntrys.count(), 0);
  });

  test('a 409 is kept as a conflict with the clean reason, and the queue moves on', () async {
    api.offline = true;
    await sync.submit(path: '/taken', body: {'a': 1}, label: 'Accept offer');
    await sync.submit(path: '/bad', body: {'b': 2}, label: 'Bad');
    await sync.submit(path: '/good', body: {'c': 3}, label: 'Good');
    api
      ..offline = false
      ..conflictPaths.add('/taken')
      ..rejectPaths.add('/bad');
    await sync.sync();

    expect(api.sent.map((c) => c.$2), ['/good']);
    final conflict = sync.failed.firstWhere((e) => e.label == 'Accept offer');
    expect(conflict.isConflict, isTrue);
    expect(conflict.errorText, 'This offer has already been answered');
    // An ordinary rejection is not a conflict and shows its reason unchanged.
    final rejected = sync.failed.firstWhere((e) => e.label == 'Bad');
    expect(rejected.isConflict, isFalse);
    expect(rejected.errorText, 'Rejected by server');

    await sync.discard(conflict);
    await sync.refreshForUser();
    expect(sync.failed.map((e) => e.label), ['Bad']);
  });

  test('queued photo is uploaded first and its key put into the body', () async {
    final photo = File('${(await Directory.systemTemp.createTemp()).path}/pod.jpg')..writeAsBytesSync([1, 2, 3]);
    api.offline = true;
    final entry = OutboxEntry()
      ..userId = 'u1'
      ..method = 'POST'
      ..path = '/fleet/trips/t1/updates'
      ..body = jsonEncode({'status': 'DELIVERY_COMPLETED'})
      ..label = 'Delivered'
      ..photoPath = photo.path
      ..photoField = 'proofOfDeliveryKey'
      ..photoUploadPath = '/fleet/uploads'
      ..createdAt = DateTime.now();
    await db.writeTxn(() => db.outboxEntrys.put(entry));
    api.offline = false;
    await sync.sync();
    expect(api.sent.first.$1, 'UPLOAD');
    expect(api.sent.last.$3['proofOfDeliveryKey'], 'uploaded-key');
  });

  test('attach-after-create uploads the photo to the new record', () async {
    final photo = File('${(await Directory.systemTemp.createTemp()).path}/issue.jpg')..writeAsBytesSync([1]);
    final entry = OutboxEntry()
      ..userId = 'u1'
      ..method = 'POST'
      ..path = '/sheq/reports'
      ..body = jsonEncode({'serviceArea': 'WORKSHOP', 'description': 'Brake noise'})
      ..label = 'Issue'
      ..photoPath = photo.path
      ..photoField = 'file'
      ..photoUploadPath = '/sheq/reports/:id/attachments'
      ..createdAt = DateTime.now();
    await db.writeTxn(() => db.outboxEntrys.put(entry));
    await sync.sync();
    expect(api.sent.map((c) => c.$2), ['/sheq/reports', '/sheq/reports/srv-1/attachments']);
    expect(await db.outboxEntrys.count(), 0);
  });

  test("queue only shows the signed-in user's entries", () async {
    api.offline = true;
    await sync.submit(path: '/x', body: const {}, label: 'Mine');
    api.userId = 'u2';
    await sync.refreshForUser();
    expect(sync.entries, isEmpty);
  });
}
