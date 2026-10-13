import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/json.dart';
import '../../core/resource.dart';
import '../../core/session.dart';

const sheqDeskResource = Resource('/sheq/desk', freshOnRefresh: false);
final sheqDeskProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await loadResource(ref, sheqDeskResource)));

const sheqDashboardResource = Resource('/sheq/dashboard');
final sheqDashboardProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await loadResource(ref, sheqDashboardResource)));

/// Officers work their own CAPA actions; managers see every open one.
final sheqActionsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  final manager = const {'SHEQ_MANAGER', 'SUPER_ADMIN', 'GENERAL_MANAGER', 'GCEO'}.contains(ref.watch(sessionProvider).role);
  return asJsonList(await ref.watch(apiProvider).get('/sheq/actions', query: {if (!manager) 'scope': 'mine'}));
});

/// Roles the backend lets read and triage SHEQ queues (`sheqOpsAccess` in
/// backend/src/routes/index.js). Anyone may *report* an observation.
const sheqOpsRoles = {'SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GCEO', 'GCFO'};

final sheqInspectionProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  return asJson(await ref.watch(apiProvider).get('/sheq/inspections/$id'));
});

final sheqObservationsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/sheq/observations'));
});

const observationTypes = ['UNSAFE_ACT', 'UNSAFE_CONDITION', 'NEAR_MISS', 'SAFE_ACT', 'POSITIVE_PRACTICE'];
const positiveObservationTypes = {'SAFE_ACT', 'POSITIVE_PRACTICE'};
const closedObservationStatuses = {'CLOSED', 'CANCELLED'};
const severities = ['MINOR', 'MODERATE', 'SERIOUS', 'CRITICAL'];

/// CAPA transitions (services/sheq/investigation.service.js), ordered so the
/// first entry is the natural "move forward" step.
const capaNext = <String, List<String>>{
  'PROPOSED': ['APPROVED', 'REJECTED'],
  'APPROVED': ['IN_PROGRESS', 'ASSIGNED'],
  'ASSIGNED': ['IN_PROGRESS'],
  'IN_PROGRESS': ['COMPLETED', 'PENDING_VERIFICATION', 'AWAITING_EVIDENCE'],
  'AWAITING_EVIDENCE': ['IN_PROGRESS'],
  'OVERDUE': ['IN_PROGRESS', 'COMPLETED'],
  'COMPLETED': ['PENDING_VERIFICATION', 'CLOSED'],
  'PENDING_VERIFICATION': ['VERIFIED', 'REJECTED'],
  'VERIFIED': ['CLOSED'],
};

final sheqInspectionsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/sheq/inspections'));
});

final inspectionTemplatesProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/sheq/inspection-templates'));
});

/// SHEQ staff a finding's corrective action can be assigned to.
final sheqAssigneesProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/sheq/assignees'));
});

final toolboxTalksProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/sheq/toolbox-talks'));
});

final toolboxTalkProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  return asJson(await ref.watch(apiProvider).get('/sheq/toolbox-talks/$id'));
});

final permitsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/sheq/permits'));
});

/// Permit lifecycle, mirroring PERMIT_TRANSITIONS in
/// backend/src/controllers/sheq/finalControlsController.js.
const permitNext = <String, List<String>>{
  'DRAFT': ['REQUESTED', 'CANCELLED'],
  'REQUESTED': ['SHEQ_REVIEW', 'REJECTED', 'CANCELLED'],
  'SHEQ_REVIEW': ['APPROVED', 'REJECTED', 'CANCELLED'],
  'APPROVED': ['ACTIVE', 'SUSPENDED', 'CANCELLED'],
  'ACTIVE': ['SUSPENDED', 'CLOSED'],
  'SUSPENDED': ['ACTIVE', 'CLOSED', 'CANCELLED'],
  'EXPIRED': ['CLOSED'],
};

/// Which sign-offs may be recorded in each permit status (signPermit).
const permitSignoffsByStatus = <String, List<String>>{
  'REQUESTED': ['AREA_OWNER', 'SHEQ'],
  'SHEQ_REVIEW': ['AREA_OWNER', 'SHEQ'],
  'APPROVED': ['ISSUER', 'RECEIVER', 'GAS_TEST'],
};

/// May approve JSAs and other lead-only steps (`sheqLead` in routes/index.js).
const sheqLeadRoles = {'SUPER_ADMIN', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO'};

FutureProvider<Json> _sheqObject(String path) => FutureProvider.autoDispose<Json>((ref) async {
      ref.watch(actingCompanyProvider);
      return asJson(await ref.watch(apiProvider).get(path));
    });

FutureProvider<List<Json>> _sheqList(String path) => FutureProvider.autoDispose<List<Json>>((ref) async {
      ref.watch(actingCompanyProvider);
      return asJsonList(await ref.watch(apiProvider).get(path));
    });

final sheqManagementSummaryProvider = _sheqObject('/sheq/management-summary');
final sheqControlSummaryProvider = _sheqObject('/sheq/control-summary');
final riskHeatMapProvider = _sheqObject('/sheq/risk/heat-map');
final riskAssessmentsProvider = _sheqList('/sheq/risk-assessments');
final hazardsProvider = _sheqList('/sheq/hazards');
final jsaProvider = _sheqList('/sheq/jsa');
final driverSafetyProvider = _sheqList('/sheq/fleet-safety/drivers');
final vehicleSafetyProvider = _sheqList('/sheq/fleet-safety/vehicles');
final coachingProvider = _sheqList('/sheq/driver-coaching');
final environmentEventsProvider = _sheqList('/sheq/environment/events');
final qualityNcrsProvider = _sheqList('/sheq/quality/ncrs');

/// JSA lifecycle (JSA_TRANSITIONS in finalControlsController.js).
const jsaNext = <String, List<String>>{
  'DRAFT': ['UNDER_REVIEW'],
  'UNDER_REVIEW': ['APPROVED', 'DRAFT'],
  'APPROVED': ['ACTIVE', 'CLOSED'],
  'ACTIVE': ['CLOSED'],
  'EXPIRED': ['UNDER_REVIEW', 'CLOSED'],
};

/// Next steps the web offers for environmental events and quality NCRs; the
/// backend records any status, so these keep the two apps consistent.
const environmentNext = <String, List<String>>{
  'REPORTED': ['CONTAINED', 'CLEANUP_IN_PROGRESS', 'AWAITING_VERIFICATION'],
  'CONTAINED': ['CLEANUP_IN_PROGRESS', 'REMEDIATION_REQUIRED', 'AWAITING_VERIFICATION'],
  'CLEANUP_IN_PROGRESS': ['REMEDIATION_REQUIRED', 'AWAITING_VERIFICATION'],
  'REMEDIATION_REQUIRED': ['CLEANUP_IN_PROGRESS', 'AWAITING_VERIFICATION'],
  'AWAITING_VERIFICATION': ['CLOSED'],
};
const qualityNext = <String, List<String>>{
  'OPEN': ['CONTAINED', 'INVESTIGATING', 'CLOSED'],
  'CONTAINED': ['INVESTIGATING', 'ACTION_REQUIRED', 'CLOSED'],
  'INVESTIGATING': ['ACTION_REQUIRED', 'AWAITING_VERIFICATION', 'CLOSED'],
  'ACTION_REQUIRED': ['AWAITING_VERIFICATION', 'CLOSED'],
  'AWAITING_VERIFICATION': ['CLOSED'],
};

/// Driver coaching lifecycle (COACHING_TRANSITIONS); escalation and
/// cancelling are offered separately.
const coachingNext = <String, String>{
  'ASSIGNED': 'ACKNOWLEDGED',
  'ACKNOWLEDGED': 'IN_PROGRESS',
  'IN_PROGRESS': 'AWAITING_VERIFICATION',
  'AWAITING_VERIFICATION': 'COMPLETED',
  'ESCALATED': 'IN_PROGRESS',
};
