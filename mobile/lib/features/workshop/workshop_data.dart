import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/json.dart';
import '../../core/resource.dart';
import '../../core/session.dart';

const workshopAnalyticsResource = Resource('/workshop/analytics', freshOnRefresh: false);
final workshopAnalyticsProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await loadResource(ref, workshopAnalyticsResource)));

/// GET /workshop/queue — open job cards plus SHEQ/driver reports not yet turned into jobs.
const workshopQueueResource = Resource('/workshop/queue', freshOnRefresh: false);
final workshopQueueProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await loadResource(ref, workshopQueueResource)));

final stockRequestsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/fleet/workshop/stock-requests', query: {'status': 'PENDING'}));
});

final vehicleIssuesProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/fleet/workshop/issues', query: {'status': 'REPORTED'}));
});

final workshopInboxCountProvider = Provider.autoDispose<int>((ref) =>
    (ref.watch(stockRequestsProvider).value?.length ?? 0) + (ref.watch(vehicleIssuesProvider).value?.length ?? 0));

/// Job card lifecycle (services/workshop/job.service.js). First entry is the
/// usual next step; RELEASED goes through the release endpoint instead.
const jobNext = <String, List<String>>{
  'REPORTED': ['REVIEWED'],
  'REVIEWED': ['DIAGNOSIS'],
  'ASSIGNED': ['DIAGNOSIS'],
  'DIAGNOSIS': ['UNDER_REPAIR', 'WAITING_FOR_PARTS', 'AWAITING_APPROVAL'],
  'AWAITING_APPROVAL': ['UNDER_REPAIR', 'WAITING_FOR_PARTS', 'REVIEWED'],
  'WAITING_FOR_PARTS': ['UNDER_REPAIR'],
  'UNDER_REPAIR': ['TESTING', 'WAITING_FOR_PARTS'],
  'TESTING': ['COMPLETED', 'UNDER_REPAIR'],
  'COMPLETED': ['RELEASED', 'TESTING'],
};

const jobStages = ['REPORTED', 'REVIEWED', 'DIAGNOSIS', 'AWAITING_APPROVAL', 'WAITING_FOR_PARTS', 'UNDER_REPAIR', 'TESTING', 'COMPLETED'];
