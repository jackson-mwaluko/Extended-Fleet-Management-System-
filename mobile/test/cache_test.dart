import 'dart:convert';
import 'dart:io';

import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/local_db.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:isar_community/isar.dart';

void main() {
  setUpAll(() => Isar.initializeIsarCore(download: true));

  test('GETs are cached and served from the phone when the server is unreachable', () async {
    final dir = await Directory.systemTemp.createTemp('fleetops_cache_test');
    final db = await Isar.open([CachedResponseSchema, OutboxEntrySchema], directory: dir.path, name: 'cache');
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final queries = <String>[];
    var returnGatewayTimeout = false;
    server.listen((req) {
      queries.add(req.uri.query);
      req.response
        ..statusCode = returnGatewayTimeout ? HttpStatus.gatewayTimeout : HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write(returnGatewayTimeout ? '{"error":"Request failed (504)"}' : jsonEncode({'success': true, 'data': {'trucks': 12}}))
        ..close();
    });
    final api = ApiClient(TokenStore(), baseUrl: 'http://127.0.0.1:${server.port}/api')
      ..db = db
      ..userId = 'u1';

    expect(await api.get('/fleet/dashboard'), {'trucks': 12});
    expect(api.network.offline, isFalse);

    // Pull-to-refresh asks the server to skip its own cache.
    api.forceFresh();
    await api.get('/fleet/dashboard');
    expect(queries.last, contains('fresh=1'));

    await Future<void>.delayed(const Duration(milliseconds: 100)); // cache write is fire-and-forget
    returnGatewayTimeout = true;

    // A gateway timeout still serves the last successful GET response.
    expect(await api.get('/fleet/dashboard'), {'trucks': 12});
    expect(api.network.offline, isFalse);

    await server.close(force: true);
    expect(await api.get('/fleet/dashboard'), {'trucks': 12});
    expect(api.network.offline, isTrue);
    expect(api.network.showingCacheFrom, isNotNull);

    // Another user on the same phone never sees it.
    api.userId = 'u2';
    await expectLater(api.get('/fleet/dashboard'), throwsA(isA<ApiException>().having((e) => e.isNetwork, 'isNetwork', true)));

    await db.close(deleteFromDisk: true);
  });
}
