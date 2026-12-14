import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../leave/leave_data.dart';

/// The HR Manager's workspace on the phone: the in-app HR module's API
/// (/hr, /payroll, /advances, /leave), the same one the web HR pages use.
/// Shown only when the company has HR & Payroll switched on; the server
/// enforces every permission and scope.

/// Salary advance stages, the HR permission that decides each, and the
/// queue each reads (GET /advances/queue?stage=…).
const advanceStages = <(String, String, String)>[
  ('MANAGER', 'advance.team.review', 'Manager'),
  ('HR', 'advance.hr.review', 'HR'),
  ('FINANCE', 'advance.finance.review', 'Finance'),
  ('FINAL', 'advance.final.approve', 'Final approval'),
];

extension HrAccess on Session {
  /// The HR workspace's directory and dashboard (GET /hr/dashboard, /hr/employees).
  bool get hrPeople => moduleOn('hr') && hrCan('hr.employee.view');

  /// Any salary advance stage this person may decide.
  bool get advanceReview => moduleOn('hr') && advanceStages.any((s) => hrCan(s.$2));

  /// The advance stages this person decides, in order.
  List<String> get advanceReviewStages => [for (final s in advanceStages) if (hrCan(s.$2)) s.$1];
}

/// GET /hr/dashboard: headcount, today, leave this month, departments,
/// events and (for payroll people) the latest payroll's stage.
final hrDashboardProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/hr/dashboard', cache: false));
});

/// Documents expiring within 30 days (only for people who may see documents).
final hrExpiringDocumentsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  if (!ref.watch(sessionProvider).hrCan('hr.employee.documents.view')) return const [];
  try {
    return asJsonList(await ref.watch(apiProvider).get('/hr/documents/expiring', cache: false));
  } on ApiException catch (e) {
    if (e.status == 403) return const [];
    rethrow;
  }
});

/// Payroll uses its own grants (GET /payroll/permissions/me), not HR roles.
/// Any of these opens the payroll dashboard (backend routes/payroll.js).
const payrollDashboardKeys = {'payroll.run.review', 'payroll.run.create', 'payroll.salary.view', 'payroll.configure'};

/// GET /payroll/dashboard when the caller has payroll access; null when they
/// don't (no grant, or the server answers 403), so the card stays hidden.
final hrPayrollProvider = FutureProvider.autoDispose<Json?>((ref) async {
  ref.watch(actingCompanyProvider);
  final api = ref.watch(apiProvider);
  try {
    final me = asJson(await api.get('/payroll/permissions/me', cache: false));
    final keys = (me['permissions'] as List?)?.map((e) => '$e').toSet() ?? const <String>{};
    if (keys.intersection(payrollDashboardKeys).isEmpty) return null;
    final data = asJson(await api.get('/payroll/dashboard', cache: false));
    return data.isEmpty ? null : data;
  } on ApiException catch (e) {
    if (e.status == 403 || e.status == 404) return null;
    rethrow;
  }
});

/// The directory's filters (backend validators HV.employeeQuerySchema).
typedef HrEmployeeQuery = ({String search, String? status, String? staffType, int page});

const hrEmployeePageSize = 25;
const hrEmployeeStatuses = ['ACTIVE', 'PROBATION', 'ON_LEAVE', 'SUSPENDED', 'ONBOARDING', 'RESIGNED', 'TERMINATED'];
const hrStaffTypes = ['DRIVER', 'STAFF', 'CONTRACTOR', 'INTERN', 'CASUAL'];

/// One page of GET /hr/employees, with the total from `meta`.
final hrEmployeesPageProvider = FutureProvider.autoDispose.family<({List<Json> items, int total}), HrEmployeeQuery>((ref, q) async {
  ref.watch(actingCompanyProvider);
  final body = await ref.watch(apiProvider).getRaw('/hr/employees', cache: false, query: {
    if (q.search.trim().isNotEmpty) 'search': q.search.trim(),
    if (q.status != null) 'status': q.status,
    if (q.staffType != null) 'staffType': q.staffType,
    'page': '${q.page}',
    'limit': '$hrEmployeePageSize',
  });
  final items = asJsonList(body['data']);
  final total = (asJson(body['meta'])['total'] as num?)?.toInt() ?? items.length;
  return (items: items, total: total);
});

/// GET /hr/employees/:id — the full record (contact, job, dates, manager).
final hrEmployeeProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/hr/employees/$id', cache: false));
});

/// Salary advances waiting at every stage the caller decides, oldest first.
/// Each row carries `_stage`, the stage it is decided at.
final advanceApprovalsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  final session = ref.watch(sessionProvider);
  if (!session.advanceReview) return const [];
  final api = ref.watch(apiProvider);
  final out = <Json>[];
  for (final stage in session.advanceReviewStages) {
    final rows = asJsonList(await api.get('/advances/queue', query: {'stage': stage}, cache: false));
    out.addAll(rows.map((r) => {...r, '_stage': stage}));
  }
  return out;
});

/// GET /advances/:id — the request with its approval chain.
final advanceDetailProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/advances/$id', cache: false));
});

/// POST /advances/:id/decide — decision is APPROVED, REJECTED or RETURNED.
Future<Object?> decideAdvance(ApiClient api, Json request, String decision, String? comment) => api.post('/advances/${request.str('id')}/decide', {
      'stage': request.str('_stage') ?? stageForStatus(request.str('status')),
      'decision': decision,
      if (comment != null && comment.trim().isNotEmpty) 'comment': comment.trim(),
    });

/// The stage a pending status is decided at (backend STAGE_STATUS).
String? stageForStatus(String? status) => switch (status) {
      'PENDING_MANAGER' => 'MANAGER',
      'PENDING_HR' => 'HR',
      'PENDING_FINANCE' => 'FINANCE',
      'PENDING_FINAL_APPROVAL' => 'FINAL',
      _ => null,
    };

String advanceStageLabel(String? stage) => advanceStages.firstWhere((s) => s.$1 == stage, orElse: () => (stage ?? '', '', stage ?? '—')).$3;

/// Leave and advances waiting for the HR Manager: the Approvals tab badge.
final hrPendingCountProvider = Provider.autoDispose<int>((ref) {
  final s = ref.watch(sessionProvider);
  final leave = s.leaveApprove ? ref.watch(leaveApprovalsProvider).value?.length ?? 0 : 0;
  final advances = s.advanceReview ? ref.watch(advanceApprovalsProvider).value?.length ?? 0 : 0;
  return leave + advances;
});

String employeeName(Json? e) {
  if (e == null) return '';
  return [e.str('preferredName') ?? e.str('firstName'), e.str('lastName')].whereType<String>().join(' ');
}

/// An employee's photo: their HR photo, else their login avatar.
String? employeePhoto(Json e) => e.str('profilePhotoUrl') ?? e.obj('user')?.str('avatarUrl');

Color employeeStatusColor(String? status) => switch (status) {
      'ACTIVE' => Accents.green,
      'PROBATION' || 'ONBOARDING' => Accents.blue,
      'ON_LEAVE' => Accents.amber,
      'SUSPENDED' => Accents.red,
      'RESIGNED' || 'TERMINATED' || 'RETIRED' || 'DECEASED' => Accents.slate,
      _ => Accents.slate,
    };

Color advanceStatusColor(String? status) {
  if (const {'APPROVED', 'DISBURSED', 'FULLY_RECOVERED', 'PARTIALLY_RECOVERED'}.contains(status)) return Accents.green;
  if (const {'REJECTED', 'CANCELLED'}.contains(status)) return Accents.red;
  if (status == 'RETURNED') return Accents.amber;
  return Accents.blue;
}

const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const _longMonths = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/// A payroll period's label: "Nov 2026" for a yyyy-mm code, otherwise the
/// period's name ([fallback]) or the code itself — never "Invalid Date"
/// (the web's periodLabel / monthName).
String periodLabel(String? code, {bool long = false, String? fallback}) {
  final m = RegExp(r'^(\d{4})-(\d{2})$').firstMatch(code ?? '');
  final month = m == null ? 0 : int.parse(m.group(2)!);
  if (m == null || month < 1 || month > 12) return fallback ?? ((code ?? '').isEmpty ? '—' : code!);
  return '${(long ? _longMonths : _months)[month - 1]} ${m.group(1)}';
}

/// A calendar day stored at UTC midnight (@db.Date), read as that day so a
/// phone west of UTC does not show the day before.
DateTime? hrDay(String? iso) {
  final d = iso == null ? null : DateTime.tryParse(iso)?.toUtc();
  return d == null ? null : DateTime(d.year, d.month, d.day);
}
