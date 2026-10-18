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
/// Workshop path only. "Completed" hands the truck to SHEQ for testing;
/// SHEQ releases it to Fleet or sends the same job card back.
const jobNext = <String, List<String>>{
  'REPORTED': ['DIAGNOSIS', 'UNDER_REPAIR'],
  'REVIEWED': ['DIAGNOSIS', 'UNDER_REPAIR'],
  'ASSIGNED': ['DIAGNOSIS', 'UNDER_REPAIR'],
  'DIAGNOSIS': ['UNDER_REPAIR', 'WAITING_FOR_PARTS'],
  'AWAITING_APPROVAL': ['UNDER_REPAIR', 'WAITING_FOR_PARTS'],
  'WAITING_FOR_PARTS': ['UNDER_REPAIR'],
  'UNDER_REPAIR': ['COMPLETED', 'WAITING_FOR_PARTS'],
  'TESTING': ['COMPLETED', 'UNDER_REPAIR'],
};
const awaitingSheqStatuses = {'COMPLETED', 'TESTING'};

const jobStages = ['REPORTED', 'DIAGNOSIS', 'WAITING_FOR_PARTS', 'UNDER_REPAIR', 'COMPLETED', 'RELEASED'];
