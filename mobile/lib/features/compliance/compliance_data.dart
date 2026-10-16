import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/resource.dart';
import '../../core/session.dart';
import '../../core/theme.dart';

// ── Who can do what (mirrors backend/src/config/fleetPermissions.js) ────────

/// Company-wide control centre: dashboard, registers, documents.
bool canViewCompliance(Session s) => s.can('fleet.compliance.view');

/// Verify / reject / renew / add / remove documents.
bool canManageCompliance(Session s) => s.can('fleet.compliance.manage');

/// Drivers and TCs see only the trucks they are responsible for.
bool canSeeMyCompliance(Session s) => s.canAny(['fleet.compliance.awareness.view', 'fleet.compliance.view']);

/// Trip closeout list and sign-offs.
bool canSeeCloseouts(Session s) =>
    s.isDriver || s.canAny(['fleet.compliance.view', 'fleet.compliance.review', 'fleet.compliance.close', 'fleet.tracking.verify']);

/// The insurance-vs-company queue is role-gated on the server.
bool canDecideInsurance(Session s) => const {'SUPER_ADMIN', 'COMPLIANCE_MANAGER'}.contains(s.role);

/// The "can this truck dispatch?" check (needs the route list too).
bool canCheckDispatch(Session s) =>
    s.can('fleet.route.view') && s.canAny(['fleet.trip.view', 'fleet.trip.create', 'fleet.trip.assign', 'fleet.compliance.view']);

// ── Data ─────────────────────────────────────────────────────────────────────

/// Full-fleet scan: summary, policy, per-asset rows for all three registers,
/// upcoming expiries, missing/unverified/rejected items and readiness.
const complianceDashboardResource = Resource('/fleet/compliance/dashboard');
final complianceDashboardProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await loadResource(ref, complianceDashboardResource)));

final complianceGateEventsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/fleet/compliance/gate-events', query: {'decision': 'BLOCKED', 'take': 20}));
});

/// Renewal and verification tasks (OperationalActionRequest) still open.
final complianceDeskProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/fleet/compliance/renewal-desk'));
});

final complianceDeskCountProvider = Provider.autoDispose<int>((ref) {
  final desk = ref.watch(complianceDeskProvider).value?.length ?? 0;
  final unverified = ref.watch(complianceDashboardProvider).value?.obj('summary')?.number('unverifiedDocuments')?.round() ?? 0;
  return desk + unverified;
});

/// Role-scoped: a driver's own truck/trailer/licence, a TC's trucks.
final myComplianceProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/fleet/compliance/awareness'));
});

/// One truck, trailer or driver with every requirement. Key: `OWNER:id`.
final complianceAssetProvider = FutureProvider.autoDispose.family<Json, String>((ref, key) async {
  final parts = key.split(':');
  return asJson(await ref.watch(apiProvider).get('/fleet/compliance/assets/${parts.first}/${parts.last}', cache: true));
});

final closeoutDashboardProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/fleet/closeout/dashboard'));
});

/// Closeouts, optionally filtered by status (`''` = all).
final closeoutsProvider = FutureProvider.autoDispose.family<List<Json>, String>((ref, status) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/fleet/closeout', query: {if (status.isNotEmpty) 'status': status}));
});

final closeoutDetailProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  return asJson(await ref.watch(apiProvider).get('/fleet/closeout/$id', cache: true));
});

/// SHEQ cases waiting for Compliance to say who pays for the repair.
final insuranceQueueProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/sheq/compliance-review-queue'));
});

final fleetRoutesProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/fleet/routes'));
});

// ── Labels and colours ──────────────────────────────────────────────────────

const ownerTypes = ['VEHICLE', 'TRAILER', 'DRIVER'];

/// Asset statuses, worst first (overallStatus on a truck/trailer/driver).
const assetStatuses = ['EXPIRED', 'MISSING', 'REJECTED', 'UNVERIFIED', 'WARNING', 'EXPIRING', 'COMPLIANT'];

Color complianceColor(BuildContext context, String? status) => switch (status) {
  'COMPLIANT' || 'VALID' || 'VERIFIED' || 'CLOSED' => Accents.green,
  'EXPIRING' || 'PENDING' || 'UNVERIFIED' || 'WARNING' => Accents.amber,
  'EXPIRED' || 'MISSING' || 'REJECTED' || 'RETURNED_FOR_CORRECTION' => Accents.red,
  'NOT_RECORDED' => Accents.slate,
  _ => statusColor(context, status),
};

// ── Driver licence / passport: expiry problems warn, they never block ───────
// Mirrors the backend trip gate (evaluateTripCompliance `expiryWarning`): a
// licence or passport with no expiry date set, already expired, or with too
// little validity left is shown as a warning and does not stop a safari. A
// licence or passport with no record at all still blocks.

const _warnOnlyTypes = {'DRIVING_LICENCE', 'PASSPORT'};
const _warnOnlyReasons = {'EXPIRY_DATE_MISSING', 'EXPIRED', 'EXPIRES_BEFORE_TRIP_END', 'LESS_THAN_MINIMUM_VALIDITY'};

/// A compliance item (register item or trip-gate row) that only warns.
bool isExpiryWarningOnly(Json item) {
  if (!_warnOnlyTypes.contains(item.str('typeCode') ?? item.str('kind'))) return false;
  if (_warnOnlyReasons.contains(item.str('reason'))) return true;
  // Register items carry a status instead of a gate reason.
  return item.obj('document') != null && const {'EXPIRED', 'EXPIRING'}.contains(item.str('status'));
}

/// Whether the item really stops a trip.
bool blocksDispatch(Json item) => item.flag('blocksTrip') && !isExpiryWarningOnly(item);

/// Status to show: warn-only problems read as WARNING (amber), not red.
String? itemDisplayStatus(Json item) =>
    isExpiryWarningOnly(item) && const {'MISSING', 'EXPIRED'}.contains(item.str('status')) ? 'WARNING' : item.str('status');

/// "No expiry date set — warning only", "Expired — warning only", or null.
String? expiryWarningText(Json item, String Function(String) tr) {
  if (!isExpiryWarningOnly(item)) return null;
  final noDate = item.str('reason') == 'EXPIRY_DATE_MISSING' || (item.obj('document') != null && item.obj('document')!['expiryDate'] == null);
  return noDate ? tr('No expiry date set — warning only') : tr('Warning only — does not block the safari');
}

const _hardStates = {'MISSING', 'EXPIRED', 'REJECTED'};

/// Items that actually hold the asset back from dispatch.
int blockingCountOf(Json asset) {
  final items = asset.list('items');
  if (items.isEmpty) return (asset.number('blockingCount') ?? 0).round();
  return items.where((i) => blocksDispatch(i) && _hardStates.contains(i.str('status'))).length;
}

/// Overall status to show for a truck/trailer/driver: when its only
/// problems are warn-only licence/passport expiry, it reads WARNING.
String? assetDisplayStatus(Json asset) {
  final overall = asset.str('overallStatus');
  if (!_hardStates.contains(overall)) return overall;
  final problems = asset.list('items').where((i) => _hardStates.contains(i.str('status'))).toList();
  return problems.isNotEmpty && problems.every(isExpiryWarningOnly) ? 'WARNING' : overall;
}

/// "12 days left", "3 days late", or nothing.
String? daysLeftText(num? days, String Function(String) tr) {
  if (days == null) return null;
  final d = days.round();
  if (d < 0) return '${-d} ${tr('days late')}';
  if (d == 0) return tr('Expires today');
  return '$d ${tr('days left')}';
}

/// Title for a register row: plate for trucks/trailers, name for drivers.
String assetTitle(Json a) => a.str('ownerType') == 'DRIVER' ? (a.str('name') ?? 'Driver') : (a.str('registrationNumber') ?? '—');

/// Driver licences and passports read from the HR profile come back with
/// ids like `profile:…` or `driverdoc:…`: they can be shown but not
/// verified or renewed in place — a proper record must be added instead.
bool isRegisterDocument(Json? doc) {
  final id = doc?.str('id');
  return id != null && !id.contains(':');
}

// ── Actions ──────────────────────────────────────────────────────────────────

Future<void> verifyComplianceDocument(ApiClient api, String id, {required bool approve, String? comment}) =>
    api.post('/fleet/compliance/documents/$id/verify', {'decision': approve ? 'VERIFIED' : 'REJECTED', 'comment': comment});

Future<void> archiveComplianceDocument(ApiClient api, String id, String reason) => api.post('/fleet/compliance/documents/$id/archive', {'reason': reason});

/// Adds a new current record, or renews [renewId] (the old one is kept in
/// history). The evidence photo is uploaded first.
Future<void> saveComplianceDocument(
  ApiClient api, {
  required String ownerType,
  required String ownerId,
  required String typeCode,
  String? renewId,
  String? number,
  DateTime? issueDate,
  DateTime? expiryDate,
  String? remarks,
  bool verified = false,
  XFile? evidence,
}) async {
  Json? file;
  if (evidence != null) file = await api.upload(evidence);
  String? day(DateTime? d) => d == null ? null : DateTime.utc(d.year, d.month, d.day).toIso8601String();
  final body = <String, dynamic>{
    'ownerType': ownerType,
    ownerType == 'VEHICLE' ? 'vehicleId' : ownerType == 'TRAILER' ? 'trailerId' : 'driverId': ownerId,
    'kind': typeCode,
    'typeCode': typeCode,
    'number': (number?.trim().isEmpty ?? true) ? null : number!.trim(),
    'issueDate': day(issueDate),
    'expiryDate': day(expiryDate),
    'remarks': remarks,
    'verified': verified,
    if (file != null) ...{'fileKey': file['key'], 'fileUrl': file['url'], 'fileName': file['fileName'], 'mimeType': file['mimeType']},
  };
  if (renewId != null) {
    await api.post('/fleet/compliance/documents/$renewId/renew', body);
  } else {
    await api.post('/fleet/compliance/documents', body);
  }
}

/// Action desk: ACKNOWLEDGE, START or COMPLETE (a note is required to complete).
Future<void> moveComplianceAction(ApiClient api, String id, String action, {String? note}) =>
    api.patch('/operations/actions/$id', {'action': action, 'note': note});

Future<Json> previewDispatch(ApiClient api, {String? routeId, String? vehicleId, String? driverId, DateTime? expectedArrival}) async => asJson(await api.post(
      '/fleet/compliance/trip-gate/preview',
      {'routeId': routeId, 'vehicleId': vehicleId, 'driverId': driverId, 'expectedArrival': expectedArrival?.toUtc().toIso8601String()},
    ));

Future<void> signOffCloseout(ApiClient api, String id, {required bool returning, String? comment}) =>
    api.post('/fleet/closeout/$id/signoff', {'decision': returning ? 'RETURNED' : 'ADVANCE', 'comment': comment});

Future<void> reopenCloseout(ApiClient api, String id, String reason) => api.post('/fleet/closeout/$id/reopen', {'reason': reason});

Future<void> updateViolation(ApiClient api, String id, Map<String, dynamic> changes) => api.patch('/fleet/closeout/violations/$id', changes);

Future<void> decideInsurance(ApiClient api, String reportId, {required String decision, String? policyRef, String? claimRef, String? notes}) =>
    api.post('/sheq/reports/$reportId/compliance-decision', {'decision': decision, 'policyRef': policyRef, 'claimRef': claimRef, 'notes': notes});

// ── Trip closeout pipeline (services/fleet/tripCompliance.service.js) ───────

const closeoutStages = [
  ('AWAITING_DRIVER', 'DRIVER', 'Driver confirms'),
  ('AWAITING_TRACKING', 'TRACKING', 'Tracking verifies'),
  ('AWAITING_TC', 'TC', 'TC reviews'),
  ('AWAITING_SHEQ', 'SHEQ', 'SHEQ reviews'),
  ('AWAITING_MANAGEMENT', 'MANAGEMENT', 'Management approves'),
];

/// Whether the signed-in user may sign the stage [status] is waiting on,
/// using the permissions the server returned with the record.
bool canSignStage(String? status, Json permissions, Session s) {
  if (s.role == 'SUPER_ADMIN') return true;
  final close = permissions.flag('close');
  return switch (status) {
    'AWAITING_DRIVER' => permissions.flag('isDriver') || close,
    'AWAITING_TRACKING' => permissions.flag('tracking'),
    'AWAITING_TC' || 'AWAITING_SHEQ' => permissions.flag('review') || close,
    'AWAITING_MANAGEMENT' => close,
    _ => false,
  };
}
