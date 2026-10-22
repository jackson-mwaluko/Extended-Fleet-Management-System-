import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/json.dart';
import '../../core/session.dart';

/// Service areas offered by the web "Report an Issue" page
/// (frontend/src/pages/issues/ReportIssue.jsx). Drivers get a smaller set.
class IssueArea {
  const IssueArea(this.code, this.label, this.icon);
  final String code;
  final String label;
  final IconData icon;
}

const issueAreas = <IssueArea>[
  IssueArea('WORKSHOP', 'Workshop', Iconsax.setting_2),
  IssueArea('FLEET', 'Fleet', Iconsax.truck),
  IssueArea('SAFETY', 'Safety', Iconsax.shield_tick),
  IssueArea('HEALTH', 'Health', Iconsax.health),
  IssueArea('ENVIRONMENT', 'Environment', Iconsax.tree),
  IssueArea('SECURITY', 'Security', Iconsax.security_user),
  IssueArea('QUALITY', 'Quality', Iconsax.medal_star),
  IssueArea('ICT', 'ICT', Iconsax.monitor),
  IssueArea('FACILITIES', 'Facilities', Iconsax.building_4),
];

const _driverAreas = {'WORKSHOP', 'FLEET', 'SAFETY', 'HEALTH', 'ENVIRONMENT', 'SECURITY'};

List<IssueArea> areasFor(Session s) => s.isDriver ? issueAreas.where((a) => _driverAreas.contains(a.code)).toList() : issueAreas;

/// Roles that can work issues: internal notes etc. (REPORT_MANAGER_ROLES on the server).
const issueManagerRoles = {
  'SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'TRANSPORT_MANAGER',
  'OPERATIONS_MANAGER', 'GCEO',
};

/// Roles that can move an issue's status (sheqManage on PATCH /sheq/reports/:id/transition).
const issueTransitionRoles = {
  'SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO',
};

/// Take/respond are limited to the SHEQ operations roles (no ICT/HR).
const issueOpsRoles = {
  'SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GCEO', 'GCFO',
};

/// Status moves allowed by services/sheq/report.service.js (NEXT map).
const issueNext = <String, List<String>>{
  'SUBMITTED': ['ACKNOWLEDGED', 'ASSIGNED', 'REJECTED'],
  'ACKNOWLEDGED': ['IN_PROGRESS', 'ASSIGNED'],
  'ASSIGNED': ['IN_PROGRESS', 'WAITING_REPORTER', 'WAITING_EXTERNAL', 'UNDER_INVESTIGATION'],
  'IN_PROGRESS': ['RESOLVED', 'WAITING_REPORTER', 'WAITING_EXTERNAL', 'CONTAINED', 'UNDER_INVESTIGATION', 'CORRECTIVE_ACTION_REQUIRED', 'PENDING_VERIFICATION'],
  'WAITING_REPORTER': ['IN_PROGRESS', 'RESOLVED', 'CANCELLED'],
  'WAITING_EXTERNAL': ['IN_PROGRESS', 'RESOLVED'],
  'CONTAINED': ['RESOLVED', 'UNDER_INVESTIGATION', 'CORRECTIVE_ACTION_REQUIRED'],
  'UNDER_INVESTIGATION': ['RESOLVED', 'CORRECTIVE_ACTION_REQUIRED', 'PENDING_VERIFICATION'],
  'CORRECTIVE_ACTION_REQUIRED': ['RESOLVED', 'PENDING_VERIFICATION'],
  'PENDING_VERIFICATION': ['RESOLVED', 'CORRECTIVE_ACTION_REQUIRED'],
  'RESOLVED': ['CLOSED', 'REOPENED'],
  'CLOSED': ['REOPENED'],
  'REOPENED': ['IN_PROGRESS', 'ASSIGNED'],
  'REJECTED': ['REOPENED'],
};

/// Moves the server refuses without a reason.
const issueReasonRequired = {'REJECTED', 'REOPENED', 'CANCELLED', 'WAITING_REPORTER'};

const closedIssueStatuses = {'RESOLVED', 'CLOSED', 'REJECTED', 'CANCELLED', 'TRANSFERRED'};

final issueCategoriesProvider = FutureProvider.autoDispose.family<List<Json>, String>((ref, area) async {
  final session = ref.watch(sessionProvider);
  return asJsonList(await ref.watch(apiProvider).get('/sheq/categories', query: {'area': area, if (session.isDriver) 'driver': 1}));
});

/// Issues I reported.
final myIssuesProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/sheq/reports', query: {'scope': 'mine'}));
});

/// Issues for the responsible team: `assigned` (to me) or `team` (all in scope).
final teamIssuesProvider = FutureProvider.autoDispose.family<List<Json>, String>((ref, scope) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/sheq/reports', query: {'scope': scope}));
});

final issueDetailProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  return asJson(await ref.watch(apiProvider).get('/sheq/reports/$id'));
});

/// Trucks a staff member can link a fleet/workshop issue to.
final reportableTrucksProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  if (!ref.watch(sessionProvider).can('fleet.myfleet.view')) return const [];
  try {
    return asJsonList(await ref.watch(apiProvider).get('/fleet/my-fleet/vehicles-lite'));
  } catch (_) {
    return const [];
  }
});
