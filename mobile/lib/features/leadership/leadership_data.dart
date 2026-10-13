import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/json.dart';
import '../../core/resource.dart';

/// GET /dashboard/executive — GCEO, GM, GCFO, SUPER_ADMIN. Any module the
/// user lacks permission for is missing from the response, so every reader
/// must treat keys as optional.
///
/// Loaded in two steps like the web page: a quick summary first, then the
/// full version with fleet readiness and finance details, which the server
/// can take a minute to compute.
const executiveQuickResource = Resource('/dashboard/executive');
const executiveFullResource = Resource(
  '/dashboard/executive',
  query: {'includeReadiness': 'true', 'includeDetails': 'true', 'includeCompanyComparison': 'true'},
  timeout: Duration(seconds: 150),
);
final executiveQuickProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await loadResource(ref, executiveQuickResource)));
final executiveProvider = FutureProvider.autoDispose<Json>((ref) async {
  await ref.read(executiveQuickProvider.future);
  return asJson(await loadResource(ref, executiveFullResource));
});

/// GET /dashboard/cfo — month-to-date P&L, YTD, unit economics, trend.
const cfoResource = Resource('/dashboard/cfo');
final cfoProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await loadResource(ref, cfoResource)));

Resource cfoAnalyticsResource(int months) => Resource('/dashboard/cfo/analytics', query: {'months': months});

/// GET /dashboard/cfo/analytics?months= — monthly revenue/cost lines.
final cfoAnalyticsProvider = FutureProvider.autoDispose.family<Json, int>((ref, months) async => asJson(await loadResource(ref, cfoAnalyticsResource(months))));

/// GET /operations/desk — personal "needs action / overdue / coming next" inbox
/// available to every signed-in user.
const deskResource = Resource('/operations/desk', query: {'touch': 0}, freshOnRefresh: false);
final deskProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await loadResource(ref, deskResource)));

final deskCountProvider = Provider.autoDispose<int>((ref) {
  final desk = ref.watch(deskProvider).value;
  if (desk == null) return 0;
  return desk.list('needsAction').length + desk.list('overdue').length;
});
