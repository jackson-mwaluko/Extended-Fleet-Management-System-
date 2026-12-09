import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';

/// Leave on the phone: the in-app HR module's leave API (/leave/...), the same
/// one the web Leave pages use. Shown only when the company has HR & Payroll
/// switched on; the server enforces every permission and scope.

extension LeaveAccess on Session {
  bool get leaveOn => moduleOn('hr') && hrCan('leave.self.view');
  bool get leaveApply => leaveOn && hrCan('leave.self.apply');
  bool get leaveApprove => moduleOn('hr') && (hrCan('leave.team.approve') || hrCan('leave.hr.manage'));
}

/// The caller's balances for this year.
final myLeaveBalancesProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/leave/balances/me', cache: false));
});

/// The caller's own requests, newest first (a manager's scope also covers the team).
final myLeaveRequestsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/leave/requests', query: {'mine': '1', 'limit': '50'}, cache: false));
});

/// Active leave types the caller can apply for.
final leaveTypesProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  final rows = asJsonList(await ref.watch(apiProvider).get('/leave/types'));
  return rows.where((t) => t['isActive'] != false).toList();
});

/// Requests waiting for the caller's decision.
final leaveApprovalsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/leave/approvals', cache: false));
});

const leavePendingStatuses = {'SUBMITTED', 'PENDING_MANAGER', 'PENDING_HR', 'PENDING_FINAL_APPROVAL'};

/// A request the owner can still cancel (the server has the final word).
bool leaveCancellable(String? status) => status != null && !{'CANCELLED', 'REJECTED', 'RECALLED', 'COMPLETED'}.contains(status);

Color leaveStatusColor(String? status) => switch (status) {
      'APPROVED' || 'COMPLETED' => Accents.green,
      'REJECTED' || 'CANCELLED' => Accents.red,
      'RETURNED' || 'RECALLED' => Accents.amber,
      'DRAFT' => Accents.slate,
      _ => Accents.blue,
    };

String leaveStatusLabel(String? status) => switch (status) {
      'PENDING_MANAGER' => 'Waiting for manager',
      'PENDING_HR' => 'Waiting for HR',
      'PENDING_FINAL_APPROVAL' => 'Waiting for final approval',
      'SUBMITTED' => 'Submitted',
      'APPROVED' => 'Approved',
      'COMPLETED' => 'Taken',
      'REJECTED' => 'Rejected',
      'CANCELLED' => 'Cancelled',
      'RETURNED' => 'Returned for changes',
      'RECALLED' => 'Recalled',
      'DRAFT' => 'Draft',
      _ => status ?? '—',
    };

String leaveEmployeeName(Json r) {
  final e = r.obj('employee') ?? const {};
  return [e.str('firstName'), e.str('lastName')].whereType<String>().join(' ');
}

/// The date only (yyyy-mm-dd), as the leave API expects whole days.
String leaveDay(DateTime d) => '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
