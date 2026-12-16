import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';

/// Procurement on the phone: the same /procurement API as the web's "My Purchase
/// Requests" and Procurement's request queue (backend services/procurement/
/// requests.service.js). Every department asks Procurement to buy something and
/// follows it through approval, sourcing, delivery, payment and handover; buyers
/// and Stores work the queue. The server enforces every rule and scope.

/// Roles that see Procurement's queue (PROCUREMENT_ROLES + STORES_VIEW_ROLES on the server).
const procurementQueueRoles = {
  'SUPER_ADMIN', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'ICT_ADMIN', 'GENERAL_MANAGER', 'GCEO', 'GCFO', 'FINANCE_MANAGER',
  'FINANCE_OFFICER', 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'COMPLIANCE_MANAGER',
  ...procurementTeamRoles,
};

/// The procurement team (the server decides what each may do: services/procurement/procurement.service.js).
const procurementTeamRoles = {'PROCUREMENT_MANAGER', 'PROCUREMENT_OFFICER', 'PROCUREMENT_TRAINEE'};

extension ProcurementAccess on Session {
  /// Stores & Procurement is on for the company (it follows Workshop until set).
  bool get procurementOn => moduleOn('stores');
  bool get procurementQueue => procurementOn && (procurementQueueRoles.contains(role) || user?['storeKeeper'] == true);
}

/// Departments, categories, document types and the caller's own department.
final procurementMetaProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/procurement/meta'));
});

/// The caller's purchase requests (and their department's, for its manager).
final myPurchaseRequestsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/procurement/requests/mine', cache: false));
});

/// Procurement's queue: every department's requests.
final procurementQueueProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/procurement/queue', cache: false));
});

/// One request: its five statuses, lines, orders and shared timeline.
final purchaseRequestProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/procurement/requests/$id', cache: false));
});

/// The five statuses of a request, in order: key and label.
const purchaseLanes = [
  ('approval', 'Approval'),
  ('procurement', 'Procurement'),
  ('delivery', 'Delivery'),
  ('payment', 'Payment'),
  ('issuance', 'Handover'),
];

const purchaseStageLabels = {
  'APPROVAL': 'Approval', 'SOURCING': 'Sourcing', 'DELIVERY': 'Delivery', 'HANDOVER': 'Handover',
  'DONE': 'Done', 'REJECTED': 'Rejected', 'CANCELLED': 'Cancelled',
};
const _openStages = {'APPROVAL', 'SOURCING', 'DELIVERY', 'HANDOVER'};
bool purchaseOpen(Json r) => _openStages.contains(r.obj('tracker')?.str('stage'));
String purchaseDepartmentLabel(Json row) => row.str('departmentLabel') ?? '—';

typedef PurchaseCategory = ({String key, String label});

PurchaseCategory purchaseCategory(Json row) {
  final code = row.str('category');
  final label = row.str('categoryLabel') ?? code ?? 'Uncategorised';
  return (key: code ?? label, label: label);
}

bool purchaseInValueSummary(Json row) => purchaseOpen(row) || row.obj('tracker')?.str('stage') == 'DONE';

class ProcurementValueTotals {
  const ProcurementValueTotals({required this.requestCount, required this.estimated, required this.ordered});

  final int requestCount;
  final Map<String, num> estimated;
  final Map<String, num> ordered;
}

/// Totals cover open and finished requests in the queue, per currency.
ProcurementValueTotals procurementValueTotals(Iterable<Json> rows) {
  final estimateCents = <String, int>{};
  final orderCents = <String, int>{};
  final seenOrders = <String>{};
  var requestCount = 0;

  void addAmount(Map<String, int> total, num? amount, String? currency) {
    if (amount == null || !amount.isFinite || currency == null || currency.trim().isEmpty) return;
    final code = currency.trim().toUpperCase();
    final cents = (amount * 100).round();
    total.update(code, (current) => current + cents, ifAbsent: () => cents);
  }

  for (final row in rows.where(purchaseInValueSummary)) {
    requestCount++;
    addAmount(estimateCents, row.number('estimatedTotal'), row.str('currency'));
    for (final order in row.list('orders')) {
      final id = order.str('id');
      if (id == null || order.str('status') == 'CANCELLED' || !seenOrders.add(id)) continue;
      addAmount(orderCents, order.number('total'), order.str('currency'));
    }
  }

  Map<String, num> amounts(Map<String, int> cents) => {
    for (final code in cents.keys.toList()..sort()) code: cents[code]! / 100,
  };
  return ProcurementValueTotals(requestCount: requestCount, estimated: amounts(estimateCents), ordered: amounts(orderCents));
}

/// Who has the next step.
const purchaseWho = {
  'APPROVER': 'Approver', 'PROCUREMENT': 'Procurement', 'OFFICER': 'Procurement officer',
  'STORES': 'Stores', 'REQUESTER': 'Requester', 'FINANCE': 'Finance',
};

/// What each timeline event means.
const purchaseEventLabels = {
  'SUBMIT': 'Sent for approval', 'APPROVE_STEP': 'Approved (one level)', 'APPROVED': 'Approved', 'RETURN': 'Sent back', 'REJECT': 'Rejected',
  'CANCEL': 'Cancelled', 'ORDERED': 'Ordered', 'ASSIGNED': 'Officer assigned', 'SOURCING': 'Out for quotes', 'RECEIVED': 'Goods received',
  'REJECTED_ON_DELIVERY': 'Delivery rejected at inspection', 'RETURNED_TO_SUPPLIER': 'Rejected goods returned to the supplier',
  'RECEIPT_CONFIRMED': 'Receipt confirmed', 'CLOSED': 'Closed', 'ADVANCE_REQUESTED': 'Advance payment requested from Finance',
  'AWARD_RECOMMENDED': 'Supplier recommended', 'AWARD_SUBMIT': 'Supplier recommended, sent for approval',
  'AWARD_APPROVE_STEP': 'Supplier choice approved (one level)', 'AWARD_APPROVED': 'Supplier choice approved',
  'AWARD_RETURN': 'Supplier choice sent back', 'AWARD_REJECT': 'Supplier choice rejected',
};

/// A lane's colour from the server's tone.
Color purchaseToneColor(String? tone) => switch (tone) {
      'success' => Accents.green,
      'warning' => Accents.amber,
      'error' => Accents.red,
      'info' => Accents.blue,
      _ => Accents.slate,
    };

/// The stage's colour: done green, late red, stopped grey, otherwise blue.
Color purchaseStageColor(Json? tracker) {
  final stage = tracker?.str('stage');
  if (stage == 'DONE') return Accents.green;
  if (stage == 'REJECTED' || stage == 'CANCELLED') return Accents.slate;
  if (tracker?['delayed'] == true) return Accents.red;
  return Accents.blue;
}

/// What a request is for, in one line: its first item, and how many more.
String purchaseWhat(Json r) {
  final lines = r.list('lines');
  final first = lines.isEmpty ? (r.str('categoryLabel') ?? '') : (lines.first.str('description') ?? '');
  return lines.length > 1 ? '$first +${lines.length - 1}' : first;
}

/// Counts by stage for the summary pills (pure).
Map<String, int> purchaseCounts(List<Json> rows) {
  final out = <String, int>{'open': 0, 'late': 0, 'needsYou': 0, 'done': 0};
  for (final r in rows) {
    final t = r.obj('tracker');
    if (_openStages.contains(t?.str('stage'))) out['open'] = out['open']! + 1;
    if (t?['delayed'] == true) out['late'] = out['late']! + 1;
    if (t?.obj('next')?.str('who') == 'REQUESTER') out['needsYou'] = out['needsYou']! + 1;
    if (t?.str('stage') == 'DONE') out['done'] = out['done']! + 1;
  }
  return out;
}

/* ── Goods receiving with inspection (store keepers and buyers) ───────── */

/// Who receives goods: a buyer (BUYER_ROLES on the server) or a store keeper,
/// for their own store. ICT orders (serial numbers) are received on the web.
const goodsReceivingRoles = {'SUPER_ADMIN', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'PROCUREMENT_MANAGER', 'PROCUREMENT_OFFICER'};

extension GoodsReceivingAccess on Session {
  bool get goodsReceiving => procurementOn && (goodsReceivingRoles.contains(role) || user?['storeKeeper'] == true);
}

/// Stores' purchasing at a glance: who may receive, and why goods may be rejected.
final storesProcurementProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/stores/procurement/overview', cache: false));
});

/// Orders still waiting for goods (issued or partly received), newest first.
final openOrdersProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/stores/purchase-orders', query: {'status': 'OPEN'}, cache: false));
});

/// The recent order register includes received and cancelled orders as well.
final purchaseOrdersProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/stores/purchase-orders', cache: false));
});

final procurementSuppliersProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/stores/suppliers', cache: false));
});

bool purchaseOrderOpen(Json order) => const {'ISSUED', 'PARTIALLY_RECEIVED'}.contains(order.str('status'));

/// Mirrors the number printed by the server's LPO template.
String purchaseOrderNumber(Json order, {bool local = false}) {
  final number = order.str('number') ?? '';
  return local && number.startsWith('PO-') ? 'LPO-${number.substring(3)}' : number;
}

/// One order: its lines (with what is still due) and the goods received on it.
final purchaseOrderProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/stores/purchase-orders/$id', cache: false));
});

/// The standard reasons, used until the server's list arrives.
const fallbackRejectReasons = [
  ('DAMAGED', 'Damaged'), ('WRONG_ITEM', 'Wrong item or specification'), ('POOR_QUALITY', 'Poor quality'),
  ('EXPIRED', 'Expired or near expiry'), ('COUNTERFEIT', 'Not genuine'), ('SHORT_LIFE', 'Used or refurbished'), ('OTHER', 'Other'),
];

/// One line of a delivery as entered on the phone.
class DeliveryLine {
  DeliveryLine({required this.orderLineId, required this.due, this.delivered = 0, this.rejected = 0, this.reason, this.note = ''});
  final String orderLineId;
  final double due;
  double delivered;
  double rejected;
  String? reason;
  String note;

  double get accepted => (delivered - rejected) < 0 ? 0 : delivered - rejected;

  /// What is wrong with the line, or null (the server checks the same).
  String? get problem {
    if (delivered < 0 || rejected < 0) return 'Quantities cannot be negative';
    if (rejected > delivered + 1e-9) return 'Rejected cannot be more than delivered';
    if (accepted > due + 1e-9) return 'Only ${due % 1 == 0 ? due.toInt() : due} more is due: reject the extra or deliver less';
    if (rejected > 0 && reason == null) return 'Say why it was rejected';
    return null;
  }

  Json? toBody() => delivered <= 0
      ? null
      : {
          'orderLineId': orderLineId,
          'quantity': delivered,
          if (rejected > 0) ...{'rejectedQty': rejected, 'rejectReason': reason, if (note.trim().isNotEmpty) 'rejectNote': note.trim()},
        };
}

/// The inspection result of a delivery (pure): accepted, part rejected or rejected.
String inspectionOf(List<DeliveryLine> lines) {
  final taken = lines.where((l) => l.delivered > 0).toList();
  final anyRejected = taken.any((l) => l.rejected > 0);
  final anyAccepted = taken.any((l) => l.accepted > 0);
  return !anyRejected ? 'ACCEPTED' : anyAccepted ? 'PARTIAL' : 'REJECTED';
}

const inspectionLabels = {'ACCEPTED': 'Accepted', 'PARTIAL': 'Part rejected', 'REJECTED': 'Rejected'};
Color inspectionColor(String? s) => switch (s) { 'ACCEPTED' => Accents.green, 'PARTIAL' => Accents.amber, 'REJECTED' => Accents.red, _ => Accents.slate };

/* ── The procurement dashboard (computed from the queue) ──────────────── */

class ProcurementSummary {
  const ProcurementSummary({required this.byStage, required this.open, required this.late, required this.unassigned, required this.done, required this.byDepartment, required this.openValue, required this.currency});

  /// Open requests at each stage: APPROVAL, SOURCING, DELIVERY, HANDOVER.
  final Map<String, int> byStage;
  final int open;
  final int late;
  final int unassigned;
  final int done;

  /// Open requests per department, most first.
  final List<(String, int)> byDepartment;

  /// Estimated value of the open requests in [currency], the currency most of them use.
  final double openValue;
  final String? currency;
}

/// The figures behind the procurement dashboard (pure).
ProcurementSummary procurementSummary(List<Json> rows) {
  final byStage = {for (final s in const ['APPROVAL', 'SOURCING', 'DELIVERY', 'HANDOVER']) s: 0};
  final departments = <String, int>{};
  final values = <String, double>{};
  final perCurrency = <String, int>{};
  var late = 0, unassigned = 0, done = 0;
  for (final r in rows) {
    final t = r.obj('tracker');
    final stage = t?.str('stage');
    if (stage == 'DONE') done++;
    if (!purchaseOpen(r)) continue;
    byStage[stage!] = byStage[stage]! + 1;
    if (t?['delayed'] == true) late++;
    if (r.str('officerId') == null) unassigned++;
    final dept = purchaseDepartmentLabel(r);
    departments[dept] = (departments[dept] ?? 0) + 1;
    final cur = r.str('currency') ?? 'TZS';
    values[cur] = (values[cur] ?? 0) + (r.number('estimatedTotal') ?? 0).toDouble();
    perCurrency[cur] = (perCurrency[cur] ?? 0) + 1;
  }
  final currency = perCurrency.isEmpty ? null : (perCurrency.entries.toList()..sort((a, b) => b.value.compareTo(a.value))).first.key;
  return ProcurementSummary(
    byStage: byStage,
    open: byStage.values.fold(0, (a, b) => a + b),
    late: late,
    unassigned: unassigned,
    done: done,
    byDepartment: (departments.entries.map((e) => (e.key, e.value)).toList()..sort((a, b) => b.$2.compareTo(a.$2))),
    openValue: currency == null ? 0 : values[currency]!,
    currency: currency,
  );
}
