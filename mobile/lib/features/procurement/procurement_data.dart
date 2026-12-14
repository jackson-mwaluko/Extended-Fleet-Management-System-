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
