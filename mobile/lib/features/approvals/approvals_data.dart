import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/resource.dart';
import '../../core/session.dart';

/// Approval chain inbox (GET /approvals/inbox), the same as the web
/// Approvals page: `mine` are the items waiting for this user now; `others`
/// are in progress with someone else (shown to people overseeing them, to
/// whoever raised them and to anyone who already approved a level).
///
/// Each item carries the chain: `levels` [{step, label, done}], `done`,
/// `total`, `approvals` [{step, level, by{name,role}, at, emergency, note}],
/// `waitingFor` {step, label, people[{name, role}]}, `waitingSince`,
/// `canAct`, `actsAsEmergency`.
const chainInboxResource = Resource('/approvals/inbox');

final chainInboxProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJson(await loadResource(ref, chainInboxResource));
});

/// The inbox holds trip expenses, payment requests (Compliance renewals,
/// insurance premiums, other departments' payments) and Workshop & Stores
/// purchase requisitions. Payment requests are decided at
/// /approvals/payment/:id, trip expenses at /approvals/expense/:id; an item
/// that names its own actionPath (purchase requisitions) is decided there.
bool isPaymentItem(Json item) => item.str('kind') == 'PAYMENT_REQUEST';
bool isPurchaseItem(Json item) => item.str('kind') == 'PURCHASE_REQUISITION' || isAwardItem(item);

/// Treasury maker-checker: a prepared payment or a transfer waiting for release (decided at its actionPath).
bool isTreasuryItem(Json item) => item.str('kind') == 'PAYMENT_RELEASE' || item.str('kind') == 'TREASURY_TRANSFER';

/// The second approval: the supplier Procurement recommends after comparing quotes.
bool isAwardItem(Json item) => item.str('kind') == 'PURCHASE_AWARD';
String _base(String id, bool payment, String? actionPath) => actionPath ?? '/approvals/${payment ? 'payment' : 'expense'}/$id';

/// Approve the level waiting on this user (POST …/:id/approve).
Future<void> approveChainItem(ApiClient api, String id, {String? note, bool payment = false, String? actionPath}) => api.post('${_base(id, payment, actionPath)}/approve', {'note': ?note});

/// Send it back to whoever raised it, to fix and resubmit.
Future<void> returnChainItem(ApiClient api, String id, String reason, {bool payment = false, String? actionPath}) => api.post('${_base(id, payment, actionPath)}/return', {'reason': reason});

/// Refuse it outright (needs a reason).
Future<void> rejectChainItem(ApiClient api, String id, String reason, {bool payment = false, String? actionPath}) => api.post('${_base(id, payment, actionPath)}/reject', {'reason': reason});

/// The department that raised a payment request: "Compliance", "Insurance", …
String? paymentDepartmentLabel(Json item) => switch (item.str('department')) {
      'COMPLIANCE' => 'Compliance',
      'INSURANCE' => 'Insurance',
      'WORKSHOP_STORES' => 'Workshop & Stores',
      final String d when d.isNotEmpty => d[0] + d.substring(1).toLowerCase(),
      _ => null,
    };

/// The oldest "waiting since" across a list of chain items.
DateTime? oldestWaiting(Iterable<Json> items) {
  DateTime? oldest;
  for (final x in items) {
    final at = x.date('waitingSince');
    if (at != null && (oldest == null || at.isBefore(oldest))) oldest = at;
  }
  return oldest;
}

/// "Level 2 of 3 · Operations Manager".
String chainLevelText(Json item) {
  final total = item.number('total')?.toInt() ?? 0;
  final done = item.number('done')?.toInt() ?? 0;
  final label = item.obj('waitingFor')?.str('label');
  if (total == 0) return label ?? '';
  return 'Level ${done + 1} of $total${label != null ? ' · $label' : ''}';
}
