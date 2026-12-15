import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/resource.dart';
import '../../core/session.dart';
import '../../core/sync.dart';
import '../approvals/approvals_data.dart';
import '../hr/hr_data.dart';
import '../leave/leave_data.dart';
import 'package:image_picker/image_picker.dart';

/// GET /fleet/my-fleet — TCs see their own trucks (plus accepted handovers);
/// managers see every truck in scope.
const myFleetResource = Resource('/fleet/my-fleet');
final myFleetProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await loadResource(ref, myFleetResource)));

/// GET /fleet/dashboard — vehicle/trip/driver/alert counts for managers.
const fleetDashboardResource = Resource('/fleet/dashboard');
final fleetDashboardProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await loadResource(ref, fleetDashboardResource)));

/// GET /fleet/connected/control-tower — readiness holds (TM/OM only).
final controlTowerProvider = FutureProvider.autoDispose<Json?>((ref) async {
  ref.watch(actingCompanyProvider);
  if (!ref.watch(sessionProvider).can('fleet.controltower.view')) return null;
  try {
    return asJson(await loadResource(ref, const Resource('/fleet/connected/control-tower')));
  } on ApiException catch (e) {
    if (e.status == 403) return null;
    rethrow;
  }
});

/// GET /operations/morning-brief — deliveries today, border delays, releases.
final morningBriefProvider = FutureProvider.autoDispose<Json?>((ref) async {
  ref.watch(actingCompanyProvider);
  try {
    return asJson(await loadResource(ref, const Resource('/operations/morning-brief')));
  } on ApiException catch (e) {
    if (e.status == 403) return null;
    rethrow;
  }
});

/// Lookup tables so raw rows (which only carry ids) can show truck numbers
/// and driver names. Empty for roles without fleet-board access.
class FleetIndex {
  FleetIndex(this.rows);
  final List<Json> rows;
  late final Map<String, Json> _byVehicle = {for (final r in rows) if (r.obj('vehicle')?.str('id') != null) r.obj('vehicle')!.str('id')!: r};
  late final Map<String, Json> _byDriver = {for (final r in rows) if (r.obj('driver')?.str('id') != null) r.obj('driver')!.str('id')!: r};
  late final Map<String, Json> _byTrip = {for (final r in rows) if (r.obj('trip')?.str('id') != null) r.obj('trip')!.str('id')!: r};

  String? truck(String? vehicleId) => _byVehicle[vehicleId]?.obj('vehicle')?.str('registrationNumber');
  String? driver(String? driverId) => _byDriver[driverId]?.obj('driver')?.str('displayName');
  Json? rowForTrip(String? tripId) => _byTrip[tripId];
  Json? rowForVehicle(String? vehicleId) => _byVehicle[vehicleId];
}

final fleetIndexProvider = FutureProvider.autoDispose<FleetIndex>((ref) async {
  if (!ref.watch(sessionProvider).can('fleet.myfleet.view')) return FleetIndex(const []);
  try {
    final fleet = await ref.watch(myFleetProvider.future);
    return FleetIndex(fleet.list('rows'));
  } catch (_) {
    return FleetIndex(const []);
  }
});

/// Same rule as myFleetController `operationalAttention` (server only counts it).
bool rowNeedsAttention(Json row) {
  if (row.obj('driver') == null || row.obj('trailer') == null) return true;
  final readiness = row.obj('readiness');
  if (readiness != null && (readiness['eligible'] == false || readiness.str('status') == 'WARNING')) return true;
  final trip = row.obj('trip');
  final eta = trip?.date('expectedArrival');
  if (eta != null && eta.isBefore(DateTime.now())) return true;
  final seen = row.obj('currentLocation')?.date('at');
  if (trip != null && seen != null && DateTime.now().difference(seen).inHours > 8) return true;
  return false;
}

// ── Approvals inbox ─────────────────────────────────────────────────────────

enum ApprovalKind { trip, fuel, expense, payment, mileage, fine, logbook, overstay, handover, leave, advance }

class ApprovalItem {
  ApprovalItem({
    required this.kind,
    required this.id,
    required this.title,
    required this.subtitle,
    required this.approve,
    this.reject,
    this.amount,
    this.currency,
    this.status,
    this.at,
    this.urgent = false,
    this.approveLabel,
    this.rejectLabel,
    this.askLitres,
    this.chain,
  });
  final ApprovalKind kind;
  final String id;
  final String title;
  final String subtitle;
  final num? amount;
  final String? currency;
  final String? status;
  final DateTime? at;
  final bool urgent;
  final String? approveLabel;
  final String? rejectLabel;

  /// Fuel only: requested litres, so the approver can adjust before approving.
  final num? askLitres;

  /// Trip expenses and payment requests: the item from the approval chain (levels, who
  /// approved, who it waits for). Tap the card for the full case.
  final Json? chain;
  final Future<void> Function({num? litres}) approve;
  final Future<void> Function(String reason)? reject;
}

/// Next step on the payables ladder (services/fleet/payables.service.js).
const _payablesNext = {
  'SUBMITTED': 'COORDINATOR_APPROVED',
  'COORDINATOR_APPROVED': 'MANAGER_APPROVED',
  'MANAGER_APPROVED': 'FINANCE_APPROVED',
  'FINANCE_APPROVED': 'APPROVED',
};

/// Which payables steps each role works on in the app.
List<String> payableStagesFor(String role) => switch (role) {
      // Transport Managers do not approve: every Fleet approval rests with the OM.
      'OPERATIONS_MANAGER' => const ['SUBMITTED', 'COORDINATOR_APPROVED'],
      'GCFO' || 'FINANCE_MANAGER' || 'FINANCE_OFFICER' || 'FINANCE_ASSISTANT' => const ['MANAGER_APPROVED', 'FINANCE_APPROVED'],
      'GENERAL_MANAGER' || 'GCEO' || 'SUPER_ADMIN' => const ['MANAGER_APPROVED', 'FINANCE_APPROVED'],
      _ => const [],
    };

final approvalsProvider = FutureProvider.autoDispose<List<ApprovalItem>>((ref) async {
  ref.watch(actingCompanyProvider);
  final session = ref.watch(sessionProvider);
  final api = ref.watch(apiProvider);
  final index = await ref.watch(fleetIndexProvider.future);
  final role = session.role;
  final items = <ApprovalItem>[];

  // Each source is optional: a 403 for one list must not hide the others.
  Future<void> source(bool enabled, Future<void> Function() load) async {
    if (!enabled) return;
    try {
      await load();
    } on ApiException catch (e) {
      if (e.status != 403 && e.status != 404) rethrow;
    }
  }

  String truckOf(Json r) => index.truck(r.str('vehicleId')) ?? index.rowForTrip(r.str('tripId'))?.obj('vehicle')?.str('registrationNumber') ?? '';
  String driverOf(Json r) => index.driver(r.str('driverId')) ?? '';
  String join(List<String?> parts) => parts.where((p) => p != null && p.isNotEmpty).join(' · ');

  await Future.wait([
    // Trips waiting for a manager: approving offers the trip to its driver.
    source(session.can('fleet.trip.offer') && role != 'TRANSPORT_COORDINATOR', () async {
      for (final t in asJsonList(await api.get('/fleet/trips', query: {'status': 'AWAITING_APPROVAL'}))) {
        items.add(ApprovalItem(
          kind: ApprovalKind.trip,
          id: 'trip:${t.str('id')}',
          title: '${t.str('number') ?? ''} · ${t.str('origin') ?? '—'} → ${t.str('destination') ?? '—'}',
          subtitle: join([truckOf(t), driverOf(t), t.str('cargoDescription')]),
          status: t.str('status'),
          at: t.date('createdAt'),
          approveLabel: 'Offer to driver',
          rejectLabel: 'Return',
          approve: ({litres}) => api.post('/fleet/trips/${t.str('id')}/offer', {'driverId': ?t.str('driverId')}),
          reject: (reason) => api.post('/fleet/trips/${t.str('id')}/transition', {'toStatus': 'DRAFT', 'reason': reason}),
        ));
      }
    }),
    // Fuel requests: TC allocates, TM/OM approve.
    source(session.canAny(['fleet.fuel.allocate', 'fleet.fuel.approve']), () async {
      for (final f in asJsonList(await api.get('/fleet/fuel/requests', query: {'status': 'REQUESTED'}))) {
        final litres = f.number('requestedLitres');
        items.add(ApprovalItem(
          kind: ApprovalKind.fuel,
          id: 'fuel:${f.str('id')}',
          title: '${truckOf(f).isEmpty ? 'Fuel request' : truckOf(f)} · ${litres?.round() ?? '—'} L',
          subtitle: join([driverOf(f), f.str('stationName'), f.number('expectedLitres') != null ? 'expected ${f.number('expectedLitres')!.round()} L' : null, f.str('reason')]),
          amount: litres,
          status: f.str('status'),
          at: f.date('createdAt'),
          urgent: f.flag('isEmergency'),
          askLitres: litres,
          approve: ({litres}) => api.post('/fleet/fuel/requests/${f.str('id')}/decide', {'action': 'APPROVE', 'approvedLitres': ?litres}),
          reject: (reason) => api.post('/fleet/fuel/requests/${f.str('id')}/decide', {'action': 'REJECT', 'note': reason}),
        ));
      }
    }),
    // Trip expenses: the configurable approval chain (Settings → Approval
    // Chains). Only the ones whose level is waiting on this user are here;
    // anyone on a chain (named people included) gets them, whatever their role.
    source(true, () async {
      final inbox = asJson(await api.get('/approvals/inbox', cache: false));
      for (final r in inbox.list('mine')) {
        final id = r.str('id') ?? '';
        // Payment requests (Compliance, Insurance, other departments) and Workshop & Stores
        // purchase requisitions share the chain inbox.
        if (isPaymentItem(r) || isPurchaseItem(r)) {
          final purchase = isPurchaseItem(r);
          final actionPath = r.str('actionPath');
          items.add(ApprovalItem(
            kind: ApprovalKind.payment,
            id: purchase ? 'purchases:$id' : 'payments:$id',
            title: r.str('description') ?? r.str('number') ?? (purchase ? 'Purchase requisition' : 'Payment request'),
            subtitle: join([r.str('number'), paymentDepartmentLabel(r), r.str('categoryLabel'), r.str('payee') ?? r.str('supplierName'), r.obj('source')?.str('label'), chainLevelText(r), r.obj('createdBy')?.str('name')]),
            amount: r.number('amount'),
            currency: r.str('currency'),
            at: r.date('waitingSince') ?? r.date('createdAt'),
            urgent: r['actsAsEmergency'] == true || r['isEmergency'] == true,
            rejectLabel: 'Return',
            chain: r,
            approve: ({litres}) => approveChainItem(api, id, payment: true, actionPath: actionPath),
            reject: (reason) => returnChainItem(api, id, reason, payment: true, actionPath: actionPath),
          ));
          continue;
        }
        items.add(ApprovalItem(
          kind: ApprovalKind.expense,
          id: 'expenses:$id',
          title: r.str('description') ?? (r.str('category') ?? 'Trip expense').replaceAll('_', ' '),
          subtitle: join([r.str('tripNumber') ?? index.rowForTrip(r.str('tripId'))?.obj('trip')?.str('number'), truckOf(r), chainLevelText(r), r.obj('createdBy')?.str('name')]),
          amount: r.number('amount'),
          currency: r.str('currency'),
          at: r.date('waitingSince') ?? r.date('createdAt'),
          urgent: r['actsAsEmergency'] == true,
          rejectLabel: 'Return',
          chain: r,
          approve: ({litres}) => approveChainItem(api, id),
          reject: (reason) => returnChainItem(api, id, reason),
        ));
      }
    }),
    // Driver mileage on the payables ladder.
    for (final (kind, path, perms) in [
      (ApprovalKind.mileage, 'earnings', ['fleet.mileage.review', 'fleet.mileage.approve']),
    ])
      for (final stage in payableStagesFor(role))
        source(session.canAny(perms), () async {
          for (final r in asJsonList(await api.get('/fleet/$path', query: {'status': stage}))) {
            items.add(ApprovalItem(
              kind: kind,
              id: '$path:${r.str('id')}',
              title: kind == ApprovalKind.expense ? (r.str('description') ?? r.str('category') ?? 'Trip expense') : 'Mileage · ${r.str('kind') ?? ''}',
              subtitle: join([truckOf(r), driverOf(r), r.str('category'), index.rowForTrip(r.str('tripId'))?.obj('trip')?.str('number')]),
              amount: r.number('amount'),
              currency: r.str('currency'),
              status: r.str('status'),
              at: r.date('createdAt'),
              rejectLabel: 'Return',
              approve: ({litres}) => api.post('/fleet/$path/${r.str('id')}/transition', {'to': _payablesNext[stage]}),
              reject: (reason) => api.post('/fleet/$path/${r.str('id')}/transition', {'to': 'RETURNED', if (reason.trim().isNotEmpty) 'reason': reason.trim()}),
            ));
          }
        }),
    // Fines: managers do the first approval, finance/GM the final one.
    source(session.canAny(['fleet.fine.review', 'fleet.fine.manage', 'fleet.fine.approve']) || role == 'OPERATIONS_MANAGER', () async {
      final stage = session.can('fleet.fine.approve') && role != 'OPERATIONS_MANAGER' ? 'MANAGER_APPROVED' : 'SUBMITTED';
      for (final f in asJsonList(await api.get('/fleet/fines'))) {
        if ((f.str('approvalStatus') ?? f.str('status')) != stage) continue;
        items.add(ApprovalItem(
          kind: ApprovalKind.fine,
          id: 'fine:${f.str('id')}',
          title: '${f.str('category') ?? 'Fine'}${f.str('controlNumber') != null ? ' · ${f.str('controlNumber')}' : ''}',
          subtitle: join([truckOf(f), f.str('location'), f.str('responsibleParty'), f.str('driverExplanation')]),
          amount: f.number('amount'),
          currency: f.str('currency'),
          status: stage,
          at: f.date('createdAt'),
          approve: ({litres}) => api.post('/fleet/fines/${f.str('id')}/transition', {'action': 'APPROVE'}),
          reject: (reason) => api.post('/fleet/fines/${f.str('id')}/transition', {'action': 'REJECT', 'reason': reason}),
        ));
      }
    }),
    // Logbook fuel / oil / repair entries: verify, then authorize repairs.
    source(session.canAny(['fleet.logbook.verify', 'fleet.logbook.authorize']), () async {
      final authorize = session.can('fleet.logbook.authorize');
      final rows = asJson(await api.get('/fleet/logbook')).list('rows');
      for (final e in rows) {
        final status = e.str('status');
        // Verifiers act on new entries; authorizers also clear verified ones.
        if (!(status == 'SUBMITTED' || (authorize && status == 'VERIFIED'))) continue;
        final type = e.str('type');
        final action = authorize ? 'AUTHORIZE' : 'VERIFY';
        items.add(ApprovalItem(
          kind: ApprovalKind.logbook,
          id: 'logbook:${e.str('id')}',
          title: join([truckOf(e), switch (type) {
            'FUEL' => '${e.number('fuelLitres')?.round() ?? '—'} L fuel',
            'OIL' => '${e.number('oilLitres') ?? '—'} L oil',
            _ => e.str('repairDescription') ?? 'Repair',
          }]),
          subtitle: join([e.str('fuelStation'), e.str('workshopJobNumber'), e.str('partsUsed'), e.str('notes')]),
          amount: e.number('repairCost') ?? e.number('fuelCost'),
          status: status,
          at: e.date('entryDate'),
          approveLabel: authorize ? 'Authorize' : 'Verify',
          approve: ({litres}) => api.patch('/fleet/logbook/${e.str('id')}', {'action': action}),
          reject: (reason) => api.patch('/fleet/logbook/${e.str('id')}', {'action': 'REJECT', 'notes': reason}),
        ));
      }
    }),
    // Driver delay explanations waiting for the TC / manager.
    source(session.canAny(['fleet.trip.manage', 'fleet.route.overstay.manage']), () async {
      for (final t in asJsonList(await api.get('/fleet/trips'))) {
        if (t.str('overstayReviewStatus') != 'PENDING_REVIEW') continue;
        items.add(ApprovalItem(
          kind: ApprovalKind.overstay,
          id: 'overstay:${t.str('id')}',
          title: '${t.str('number') ?? ''} · ${t.str('overstayReason') ?? t.str('delayReason') ?? 'Delay explanation'}',
          subtitle: join([truckOf(t), driverOf(t), t.str('overstayExplanation')]),
          status: 'PENDING_REVIEW',
          at: t.date('overstayExplainedAt') ?? t.date('updatedAt'),
          approveLabel: 'Accept',
          rejectLabel: 'Return',
          approve: ({litres}) => api.post('/fleet/trips/${t.str('id')}/overstay-review', {'action': 'ACCEPT', 'note': 'Accepted'}),
          reject: (reason) => api.post('/fleet/trips/${t.str('id')}/overstay-review', {'action': 'RETURN', 'note': reason}),
        ));
      }
    }),
    // Truck handover invites addressed to this coordinator.
    source(session.can('fleet.handover.respond'), () async {
      final raw = await api.getRaw('/fleet/handovers');
      final me = asJson(raw['meta']).str('myEmployeeId');
      for (final h in asJsonList(raw['data'])) {
        for (final invite in h.list('invites')) {
          if (invite.str('recipientCoordinatorId') != me || invite.str('status') != 'PENDING') continue;
          final trucks = invite.list('vehicles').map((v) => v.obj('vehicle')?.str('registrationNumber')).whereType<String>().join(', ');
          items.add(ApprovalItem(
            kind: ApprovalKind.handover,
            id: 'handover:${invite.str('id')}',
            title: 'Handover from ${h.obj('sourceCoordinator')?.str('name') ?? 'coordinator'}',
            subtitle: join([trucks, h.str('reason'), h.str('endDate')?.substring(0, 10)]),
            status: 'PENDING',
            at: invite.date('createdAt'),
            approveLabel: 'Accept',
            rejectLabel: 'Decline',
            approve: ({litres}) => api.post('/fleet/handovers/invites/${invite.str('id')}/respond', {'decision': 'ACCEPT'}),
            reject: (reason) => api.post('/fleet/handovers/invites/${invite.str('id')}/respond', {'decision': 'DECLINE', 'responseNote': reason}),
          ));
        }
      }
    }),
    // Leave from the people who report to this manager (any role can be a line manager).
    source(session.leaveApprove, () async {
      for (final r in asJsonList(await api.get('/leave/approvals', cache: false))) {
        items.add(ApprovalItem(
          kind: ApprovalKind.leave,
          id: 'leave:${r.str('id')}',
          title: '${leaveEmployeeName(r)} · ${r.number('totalDays')?.toString().replaceFirst(RegExp(r'\.0$'), '') ?? '—'} days',
          subtitle: join([r.obj('leaveType')?.str('name'), '${r.str('startDate')?.substring(0, 10) ?? ''} → ${r.str('endDate')?.substring(0, 10) ?? ''}', r.str('reason')]),
          status: r.str('status'),
          at: r.date('submittedAt'),
          approve: ({litres}) => api.post('/leave/requests/${r.str('id')}/approve', const {}),
          reject: (reason) => api.post('/leave/requests/${r.str('id')}/reject', {'comment': reason}),
        ));
      }
    }),
    // Salary advances at a step this person decides (the Manager step for line managers).
    source(session.advanceReview, () async {
      for (final stage in session.advanceReviewStages) {
        for (final r in asJsonList(await api.get('/advances/queue', query: {'stage': stage}, cache: false))) {
          final row = {...r, '_stage': stage};
          items.add(ApprovalItem(
            kind: ApprovalKind.advance,
            id: 'advance:${r.str('id')}:$stage',
            title: 'Salary advance · ${employeeName(r.obj('employee'))}',
            subtitle: join([r.str('reason'), r.number('numberOfInstallments') == null ? null : '${r.number('numberOfInstallments')!.round()} instalments']),
            amount: r.number('approvedAmount') ?? r.number('requestedAmount'),
            status: r.str('status'),
            at: r.date('submittedAt'),
            approve: ({litres}) => decideAdvance(api, row, 'APPROVED', null),
            reject: (reason) => decideAdvance(api, row, 'REJECTED', reason),
          ));
        }
      }
    }),
  ]);

  items.sort((a, b) {
    if (a.urgent != b.urgent) return a.urgent ? -1 : 1;
    return (b.at ?? DateTime(2000)).compareTo(a.at ?? DateTime(2000));
  });
  return items;
});

/// Expense approvals in progress with someone else (read-only, for oversight).
final chainOthersProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  try {
    return asJson(await ref.watch(apiProvider).get('/approvals/inbox')).list('others');
  } on ApiException {
    return const [];
  }
});

final approvalsCountProvider = Provider.autoDispose<int>((ref) => ref.watch(approvalsProvider).value?.length ?? 0);

/// TC on-behalf journey update (driver phoned it in). Queued when offline.
Future<SubmitResult> postOnBehalf(SyncService sync, String tripId, String status,
        {required String reason, Map<String, dynamic> extra = const {}, XFile? proofOfDelivery, XFile? document, String? label}) =>
    sync.submit(
      path: '/fleet/trips/$tripId/updates/on-behalf',
      body: {'status': status, 'onBehalfReason': reason, 'source': 'PHONE_CALL', 'recordedAt': DateTime.now().toUtc().toIso8601String(), ...extra},
      label: label ?? status,
      kind: 'journey',
      refId: tripId,
      code: status,
      photo: proofOfDelivery ?? document,
      photoField: proofOfDelivery != null ? 'proofOfDeliveryKey' : document != null ? 'documentKey' : null,
    );

// ── Operations manager: control centre, trips and overstay ──────────────────

/// GET /fleet/operations/control-centre — one card per truck (trip, driver,
/// TC, last update, alerts) plus trips that have no truck yet.
const controlCentreResource = Resource('/fleet/operations/control-centre');
final controlCentreProvider = FutureProvider.autoDispose<Json?>((ref) async {
  if (!ref.watch(sessionProvider).can('fleet.dashboard.view')) return null;
  return asJson(await loadResource(ref, controlCentreResource));
});

/// Control-centre lanes, as on the web board (FleetControlCentre.jsx).
const laneStatuses = <String, Set<String>>{
  'PREPARING': {'DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED'},
  'ON_ROAD': {'DEPARTED', 'IN_TRANSIT', 'AT_BORDER'},
  'DELIVERY': {'ARRIVED', 'OFFLOADING', 'DELIVERED', 'RETURN_JOURNEY'},
};

String laneOf(Json card) {
  final vehicleStatus = card.obj('vehicle')?.str('status');
  final tripStatus = card.obj('trip')?.str('status');
  if (const {'BREAKDOWN', 'UNDER_MAINTENANCE', 'ACCIDENT', 'SUSPENDED', 'OUT_OF_SERVICE'}.contains(vehicleStatus) ||
      tripStatus == 'DELAYED' ||
      tripStatus == 'SUSPENDED' ||
      card.obj('lastUpdate')?['breakdown'] == true ||
      (card.obj('alerts')?.number('criticalIssues') ?? 0) > 0) {
    return 'EXCEPTION';
  }
  if (tripStatus == null) return 'AVAILABLE';
  for (final e in laneStatuses.entries) {
    if (e.value.contains(tripStatus)) return e.key;
  }
  return 'PREPARING';
}

/// The latest 300 trips in scope; screens filter by status client-side.
final tripsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/fleet/trips'));
});

final opsTripProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async => asJson(await ref.watch(apiProvider).get('/fleet/trips/$id', cache: true)));

/// Trucks that can take a new trip, with their hooked trailer, driver, TC
/// and why any are not ready.
final tripAssignmentOptionsProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/fleet/trips/assignment-options', cache: false));
});

final clientsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/fleet/clients'));
});

/// GET /fleet/overstay/active — live trips against their route's day limit.
final activeOverstayProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/fleet/overstay/active'));
});

const planningTripStatuses = {'DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'DECLINED'};
const doneTripStatuses = {'COMPLETED', 'CANCELLED', 'CLOSED'};
