import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';

/// HR self-service for office staff: my payslips, my salary advances and my
/// loans, on the in-app HR module's API (/payroll/payslips/me, /advances/...,
/// /loans/...), the same routes the web pages use. Drivers keep their own
/// My pay screen (driver-only /self/* routes). The server enforces every
/// permission and ownership; these getters only decide what to show.
extension HrSelfServiceAccess on Session {
  /// Any signed-in staff member, where HR & Payroll is switched on.
  bool get payslipsOn => moduleOn('hr') && !isDriver && user != null;
  bool get advancesOn => moduleOn('hr') && !isDriver && hrCan('advance.self.view');
  bool get advanceApply => advancesOn && hrCan('advance.self.apply');
  bool get loansOn => moduleOn('hr') && !isDriver && hrCan('loan.self.apply');
  bool get selfPayOn => advancesOn || loansOn;
}

// ── Payslips ───────────────────────────────────────────────────────────────

/// The caller's payslips, newest first (the server returns at most 60).
final myPayslipsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/payroll/payslips/me', cache: false));
});

/// One payslip with its full snapshot (earnings, deductions, year to date).
final payslipProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  return asJson(await ref.watch(apiProvider).get('/payroll/payslips/$id', cache: false));
});

/// The snapshot rendered on the payslip (`data` on the Payslip row).
Json payslipData(Json p) => p.obj('data') ?? const {};

String payslipCurrency(Json p) => payslipData(p).str('currency') ?? 'TZS';

/// "November 2026", else the period code, else the payslip number.
String payslipPeriod(Json p) => payslipData(p).str('period') ?? payslipData(p).str('periodCode') ?? p.str('number') ?? '';

double payslipNet(Json p) => p.number('netPay') ?? payslipData(p).number('net') ?? 0;

// ── Salary privacy ─────────────────────────────────────────────────────────

/// A short-lived token from POST /advances/privacy/reveal; sent back in the
/// X-Salary-Reveal header so the server shows salary-derived figures.
class SalaryReveal {
  const SalaryReveal(this.token, this.expiresAt);
  final String token;
  final DateTime expiresAt;
  bool get live => DateTime.now().isBefore(expiresAt);
}

class SalaryRevealNotifier extends Notifier<SalaryReveal?> {
  Timer? _timer;

  @override
  SalaryReveal? build() {
    ref.onDispose(() => _timer?.cancel());
    return null;
  }

  /// Checks a PIN or the app password; throws the server's message when wrong.
  Future<void> reveal({String? pin, String? password}) async {
    final out = asJson(await ref.read(apiProvider).post('/advances/privacy/reveal', {
      if (pin != null && pin.isNotEmpty) 'pin': pin,
      if (password != null && password.isNotEmpty) 'password': password,
    }));
    final token = out.str('token');
    if (token == null) throw Exception('No reveal token');
    final expires = out.date('expiresAt') ?? DateTime.now().add(const Duration(minutes: 10));
    set(SalaryReveal(token, expires));
  }

  void set(SalaryReveal? value) {
    _timer?.cancel();
    state = value;
    if (value != null) {
      final left = value.expiresAt.difference(DateTime.now());
      _timer = Timer(left.isNegative ? Duration.zero : left, hide);
    }
  }

  void hide() {
    _timer?.cancel();
    state = null;
  }
}

/// Kept for the whole session (not auto-disposed) so a reveal carries across
/// screens until it runs out, as on the web.
final salaryRevealProvider = NotifierProvider<SalaryRevealNotifier, SalaryReveal?>(SalaryRevealNotifier.new);

/// Whether salary figures are currently shown.
final salaryRevealedProvider = Provider<bool>((ref) => ref.watch(salaryRevealProvider)?.live ?? false);

Map<String, String>? revealHeaders(SalaryReveal? r) => r != null && r.live ? {'X-Salary-Reveal': r.token} : null;

/// { hasPin, revealed, revealMinutes }.
final salaryPrivacyProvider = FutureProvider.autoDispose<Json>((ref) async {
  return asJson(await ref.watch(apiProvider).get('/advances/privacy', cache: false));
});

// ── Salary advances ────────────────────────────────────────────────────────

/// The caller's advance requests, newest first (salary snapshots masked).
final myAdvancesProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/advances/mine', cache: false));
});

/// One request with its approvals, disbursement and recoveries.
final advanceDetailProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  return asJson(await ref.watch(apiProvider).get('/advances/$id', cache: false));
});

/// What the request sheet asks the server to assess.
typedef AdvanceQuery = ({double amount, int months});

/// POST /advances/preview: { context, assessment, masked }. Re-runs when the
/// salary figures are revealed or hidden.
final advancePreviewProvider = FutureProvider.autoDispose.family<Json, AdvanceQuery>((ref, q) async {
  final headers = revealHeaders(ref.watch(salaryRevealProvider));
  return asJson(await ref.watch(apiProvider).post('/advances/preview', advanceBody(q), headers));
});

Map<String, dynamic> advanceBody(AdvanceQuery q, {String? reason}) => {
      'amount': q.amount,
      'recoveryType': q.months <= 1 ? 'ONE_TIME' : 'MULTIPLE',
      'preferredPeriods': q.months,
      'reason': ?reason,
    };

/// Still waiting on someone: the applicant may withdraw it (server's SELF_CANCELLABLE).
const advanceCancellableStatuses = {'DRAFT', 'SUBMITTED', 'RETURNED', 'PENDING_MANAGER', 'PENDING_HR', 'PENDING_FINANCE', 'PENDING_FINAL_APPROVAL'};
bool advanceCancellable(String? status) => advanceCancellableStatuses.contains(status);

/// Not yet sent (or sent back): the applicant can send it for approval.
bool canSubmit(String? status) => status == 'DRAFT' || status == 'RETURNED';

String advanceStatusLabel(String? status) => switch (status) {
      'DRAFT' => 'Draft (not sent)',
      'SUBMITTED' => 'Submitted',
      'PENDING_MANAGER' => 'Waiting for manager',
      'PENDING_HR' => 'Waiting for HR',
      'PENDING_FINANCE' => 'Waiting for Finance',
      'PENDING_FINAL_APPROVAL' => 'Waiting for final approval',
      'APPROVED' => 'Approved',
      'REJECTED' => 'Rejected',
      'RETURNED' => 'Returned for changes',
      'DISBURSED' => 'Paid out',
      'PARTIALLY_RECOVERED' => 'Being repaid',
      'FULLY_RECOVERED' => 'Repaid',
      'CANCELLED' => 'Cancelled',
      'WRITTEN_OFF' => 'Written off',
      _ => status ?? '—',
    };

// ── Loans ──────────────────────────────────────────────────────────────────

final myLoansProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/loans/mine', cache: false));
});

final loanScheduleProvider = FutureProvider.autoDispose.family<List<Json>, String>((ref, id) async {
  return asJsonList(await ref.watch(apiProvider).get('/loans/$id/schedule', cache: false));
});

/// Active loan types the caller can apply for.
final selfLoanTypesProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  final rows = asJsonList(await ref.watch(apiProvider).get('/loans/types'));
  return rows.where((t) => t['isActive'] != false).toList();
});

typedef LoanQuery = ({double principal, int months, String? typeId});

/// The body the server would build for a loan of this type: interest method
/// and rate, and the processing fee, come from the loan type.
Map<String, dynamic> loanBody(LoanQuery q, Json? type) {
  final feeFixed = type?.number('processingFeeFixed') ?? 0;
  final feePercent = type?.number('processingFeePercent') ?? 0;
  return {
    'principal': q.principal,
    'numberOfInstallments': q.months,
    'loanTypeId': ?q.typeId,
    'interestMethod': type?.str('interestMethod') ?? 'INTEREST_FREE',
    'interestRate': type?.number('defaultInterestRate') ?? 0,
    'processingFee': feeFixed + q.principal * feePercent / 100,
  };
}

/// POST /loans/quote: { rows, totalInterest, totalPayable, installment, netDisbursed }.
final loanQuoteProvider = FutureProvider.autoDispose.family<Json, LoanQuery>((ref, q) async {
  final types = await ref.watch(selfLoanTypesProvider.future);
  final type = types.where((t) => t.str('id') == q.typeId).firstOrNull;
  return asJson(await ref.watch(apiProvider).post('/loans/quote', loanBody(q, type)));
});

String loanStatusLabel(String? status) => switch (status) {
      'DRAFT' => 'Draft (not sent)',
      'SUBMITTED' => 'Submitted',
      'PENDING_APPROVAL' => 'Waiting for approval',
      'APPROVED' => 'Approved',
      'REJECTED' => 'Rejected',
      'RETURNED' => 'Returned for changes',
      'DISBURSED' => 'Paid out',
      'ACTIVE' || 'PARTIALLY_REPAID' => 'Being repaid',
      'SETTLED' => 'Repaid',
      'WRITTEN_OFF' => 'Written off',
      'RESCHEDULED' => 'Rescheduled',
      'CANCELLED' => 'Cancelled',
      _ => status ?? '—',
    };

String loanMethodLabel(String? method) => switch (method) {
      'FLAT_RATE' => 'Flat rate',
      'REDUCING_BALANCE' => 'Reducing balance',
      _ => 'Interest free',
    };

String scheduleStatusLabel(String? status) => switch (status) {
      'PAID' => 'Paid',
      'PARTIAL' => 'Part paid',
      'WAIVED' => 'Waived',
      _ => 'Due',
    };

// ── Shared ─────────────────────────────────────────────────────────────────

/// Colour for any advance, loan, approval or schedule status.
Color selfPayStatusColor(String? status) => switch (status) {
      'APPROVED' || 'DISBURSED' || 'FULLY_RECOVERED' || 'SETTLED' || 'PAID' => Accents.green,
      'REJECTED' || 'CANCELLED' || 'WRITTEN_OFF' => Accents.red,
      'RETURNED' || 'RESCHEDULED' || 'PARTIAL' => Accents.amber,
      'ACTIVE' || 'PARTIALLY_RECOVERED' || 'PARTIALLY_REPAID' => Accents.teal,
      'DRAFT' || 'WAIVED' => Accents.slate,
      _ => Accents.blue,
    };

String stageLabel(String? stage) => switch (stage) {
      'MANAGER' => 'Manager',
      'HR' => 'HR',
      'FINANCE' => 'Finance',
      'FINAL' => 'Final approval',
      _ => stage ?? '—',
    };

String decisionLabel(String? decision) => switch (decision) {
      'APPROVED' => 'Approved',
      'REJECTED' => 'Rejected',
      'RETURNED' => 'Returned for changes',
      _ => 'Waiting',
    };

/// Repayment terms (months): next payroll, 3, 6, 9 months, 1–5 years — the
/// server's REPAYMENT_TERMS, cut at a policy or loan-type ceiling.
const selfRepaymentTerms = [1, 3, 6, 9, 12, 24, 36, 48, 60];

List<int> termsUpTo(num? max) {
  final cap = (max ?? 0) > 0 ? max! : 60;
  final terms = selfRepaymentTerms.where((t) => t <= cap).toList();
  return terms.isEmpty ? const [1] : terms;
}

String termText(int months) {
  if (months == 1) return 'Next payroll';
  if (months % 12 == 0) return months == 12 ? '1 year' : '${months ~/ 12} years';
  return '$months months';
}

/// "2027-01" → "Jan 2027".
String fmtPeriod(String? period) {
  if (period == null || period.length < 7) return period ?? '—';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  final m = int.tryParse(period.substring(5, 7));
  if (m == null || m < 1 || m > 12) return period;
  return '${months[m - 1]} ${period.substring(0, 4)}';
}
