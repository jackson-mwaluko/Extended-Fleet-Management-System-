import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/json.dart';
import '../../core/resource.dart';
import '../../core/session.dart';
import '../../core/theme.dart';

/// Data for the Fuel module on the phone: the same endpoints as the web
/// Fuel Management page (GET /fleet/fuel-module/...). The server enforces
/// every permission; these helpers only decide what to show.

const _base = '/fleet/fuel-module';

/// Fleet permission keys that open the operational boards (mirrors OPS_KEYS on the server).
const fuelOpsKeys = [
  'fleet.fuel.view', 'fleet.fuel.allocate', 'fleet.fuel.approve', 'fleet.fuel.issue', 'fleet.fuel.reconcile', 'fleet.fuel.prep',
  'fleet.fuel.station.manage', 'fleet.fuel.price.manage', 'fleet.fuel.loss.open', 'fleet.fuel.loss.decide', 'fleet.fuel.loss.approve', 'fleet.fuel.settings',
];

/// Keys that open the fuel loss cases (mirrors LOSS_KEYS).
const fuelLossKeys = ['fleet.fuel.view', 'fleet.fuel.loss.open', 'fleet.fuel.loss.decide', 'fleet.fuel.loss.approve', 'fleet.fuel.recovery.manage', 'fleet.fuel.loss.explain'];

/// Finance roles that see fuel figures (COSTING_VIEW_ROLES on the server).
const _financeRoles = {'SUPER_ADMIN', 'GCFO', 'GCEO', 'GENERAL_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY', 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER'};

extension FuelAccess on Session {
  bool get fuelOps => canAny(fuelOpsKeys);
  bool get fuelFinance => _financeRoles.contains(role);
  bool get fuelLoss => canAny(fuelLossKeys);
  bool get fuelHr => can('fleet.fuel.recovery.manage');

  /// Whether this user has any part of the Fuel module on the phone.
  bool get fuelAny => fuelOps || fuelFinance || fuelLoss;

  /// Fuel Manager / Fuel Officer: fuel is their daily work, so they get the
  /// fuel tabs as their home.
  bool get fuelDesk => role == 'FUEL_MANAGER' || role == 'FUEL_OFFICER' || role == 'FUEL_ASSISTANT' || can('fleet.fuel.prep') || can('fleet.fuel.loss.decide');

  /// May change a route's total fuel and refuel points (fuel team or route managers).
  bool get fuelRoutesEdit => can('fleet.fuel.route.manage') || can('fleet.route.manage');
}

const fuelOverviewResource = Resource('$_base/overview');
final fuelOverviewProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await loadResource(ref, fuelOverviewResource)));

/// Currency the Fuel dashboard shows money in: null = the company's reporting
/// currency (as on the web, where the Currency box starts empty).
class FuelCurrencyNotifier extends Notifier<String?> {
  @override
  String? build() => null;
  void set(String? currency) => state = currency;
}

final fuelCurrencyProvider = NotifierProvider<FuelCurrencyNotifier, String?>(FuelCurrencyNotifier.new);

/// The Fuel dashboard: this month against the same days of last month, the
/// daily trend over [days] (7, 30 or 90), fuel by route and the latest
/// requests, with money in [currency] (null = company currency).
Resource fuelDashboardResource(int days, [String? currency]) => Resource('$_base/dashboard', query: {'days': days, 'currency': ?currency});
final fuelDashboardProvider = FutureProvider.autoDispose.family<Json, (int, String?)>(
  (ref, key) async => asJson(await loadResource(ref, fuelDashboardResource(key.$1, key.$2))),
);

/// Change against last month in percent, or null when there is nothing to compare.
double? pctChange(num? now, num? before) => now == null || before == null || before == 0 ? null : (now - before) / before.abs() * 100;

const requestStatusLabel = {'REQUESTED': 'Pending', 'APPROVED': 'Approved', 'ISSUED': 'Issued', 'REJECTED': 'Rejected', 'RECONCILED': 'Reconciled'};

Color requestStatusColor(String? s) => switch (s) {
      'REQUESTED' => Accents.blue,
      'APPROVED' => Accents.green,
      'ISSUED' => Accents.violet,
      'REJECTED' => Accents.red,
      _ => Accents.slate,
    };

const fuelPrepResource = Resource('$_base/prep');
final fuelPrepProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await loadResource(ref, fuelPrepResource)));

const loadedNoFuelResource = Resource('$_base/loaded-no-fuel');
final loadedNoFuelProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await loadResource(ref, loadedNoFuelResource)));

const onRouteResource = Resource('$_base/on-route');
final onRouteProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await loadResource(ref, onRouteResource)));

const fuelStationsResource = Resource('$_base/stations');
final fuelStationsProvider = FutureProvider.autoDispose<List<Json>>((ref) async => asJsonList(await loadResource(ref, fuelStationsResource)));

/// Route fuel plans: total litres per route and its refuel points.
const fuelRoutesResource = Resource('$_base/routes');
final fuelRoutesProvider = FutureProvider.autoDispose<List<Json>>((ref) async => asJsonList(await loadResource(ref, fuelRoutesResource)));

/// Loss cases by status filter ('OPEN', a status, or '' for all).
Resource lossResource(String status) => Resource('$_base/loss', query: {if (status.isNotEmpty) 'status': status});
final lossCasesProvider = FutureProvider.autoDispose.family<Json, String>((ref, status) async => asJson(await loadResource(ref, lossResource(status))));

/// One case with its fills, recoveries and history; always from the server.
final lossCaseProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('$_base/loss/$id', cache: false));
});

/// HR's monthly deductions (YYYY-MM).
final hrScheduleProvider = FutureProvider.autoDispose.family<List<Json>, String>((ref, period) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('$_base/hr/schedule', query: {'period': period}, cache: false));
});

/// Active company depots, for preparing fuel from a depot.
final fuelDepotsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  final data = await ref.watch(apiProvider).get('/finance/fuel/depots');
  return asJsonList(data).where((d) => d['isActive'] != false).toList();
});

String thisPeriod() => DateTime.now().toIso8601String().substring(0, 7);

/// Server endpoints the screens post to.
class FuelApi {
  static String prep() => '$_base/prep';
  static String cancelPrep(String id) => '$_base/prep/$id/cancel';
  static String issuePrep(String id) => '$_base/prep/$id/issue';
  static String prices() => '$_base/prices';
  static String lossAction(String id) => '$_base/loss/$id/action';
  static String recoveries(String id) => '$_base/loss/$id/recoveries';
  static String detect() => '$_base/loss/detect';
  static String routePlan(String id) => '$_base/routes/$id';
}

/* ── Labels and colours ─────────────────────────────────────────────────── */

const lossStatusLabel = {
  'DETECTED': 'Detected',
  'UNDER_REVIEW': 'Under review',
  'DRIVER_NOTIFIED': 'Driver asked',
  'CONFIRMED': 'Confirmed',
  'READY_FOR_HR': 'Ready for HR',
  'RECOVERING': 'Recovering',
  'RECOVERED': 'Recovered',
  'WAIVED': 'Waived',
  'WRITTEN_OFF': 'Written off',
  'SENT_TO_WORKSHOP': 'Workshop',
};

Color lossStatusColor(String? s) => switch (s) {
      'DETECTED' || 'SENT_TO_WORKSHOP' => Accents.amber,
      'UNDER_REVIEW' || 'DRIVER_NOTIFIED' => Accents.blue,
      'CONFIRMED' || 'WRITTEN_OFF' => Accents.red,
      'READY_FOR_HR' => Accents.violet,
      'RECOVERING' => Accents.teal,
      'RECOVERED' || 'WAIVED' => Accents.green,
      _ => Accents.slate,
    };

const lossCauses = [
  ('OVER_CONSUMPTION', 'Over-consumption'),
  ('SIPHONING', 'Siphoning / theft'),
  ('UNAUTHORISED_FILL', 'Unauthorised fill'),
  ('ROUTE_DEVIATION', 'Route deviation'),
  ('EXCESS_IDLING', 'Excess idling'),
  ('MECHANICAL', 'Mechanical fault'),
  ('DATA_ERROR', 'Data error'),
  ('OTHER', 'Other'),
];

String causeLabel(String? c) => lossCauses.firstWhere((x) => x.$1 == c, orElse: () => (c ?? '', c ?? '—')).$2;

const prepMethods = [('DEPOT', 'Company depot'), ('CREDIT_STATION', 'Station on credit'), ('CASH', 'Cash at station'), ('VOUCHER', 'Voucher'), ('CARD', 'Fuel card')];

String prepMethodLabel(String? m) => prepMethods.firstWhere((x) => x.$1 == m, orElse: () => (m ?? '', m ?? '—')).$2;

const termLabel = {'CREDIT': 'Credit', 'CASH': 'Cash', 'CARD': 'Card', 'VOUCHER': 'Voucher'};

Color termColor(String? t) => switch (t) {
      'CREDIT' => Accents.violet,
      'CASH' => Accents.green,
      'CARD' => Accents.blue,
      _ => Accents.slate,
    };

/// Over-ratio colour: 1.00 is exactly as expected.
Color ratioColor(double? r) => r == null ? Accents.slate : r > 1.1 ? Accents.red : r > 1.03 ? Accents.amber : Accents.green;

/// The steps on a loss case this user may take now; mirrors LOSS_ACTIONS on
/// the server (which checks again). Each is (action, label, primary).
List<(String, String, bool)> lossSteps(Json c, Session s, {required bool isTripDriver}) {
  final st = c.str('status');
  final out = <(String, String, bool)>[];
  bool inS(List<String> l) => l.contains(st);
  if (isTripDriver && s.can('fleet.fuel.loss.explain') && inS(['DETECTED', 'UNDER_REVIEW', 'DRIVER_NOTIFIED'])) out.add(('EXPLAIN', 'Give my explanation', true));
  if (s.can('fleet.fuel.loss.open')) {
    if (st == 'DETECTED') out.add(('REVIEW', 'Start review', false));
    if (inS(['DETECTED', 'UNDER_REVIEW'])) out.add(('NOTIFY_DRIVER', 'Ask driver to explain', false));
  }
  if (s.can('fleet.fuel.loss.decide')) {
    if (inS(['DETECTED', 'UNDER_REVIEW', 'DRIVER_NOTIFIED'])) out.add(('CONFIRM', 'Confirm loss', true));
    if (st == 'CONFIRMED') out.add(('SEND_TO_HR', 'Send for recovery', true));
    if (inS(['DETECTED', 'UNDER_REVIEW', 'DRIVER_NOTIFIED', 'CONFIRMED'])) {
      out.add(('TO_WORKSHOP', 'Mechanical: to workshop', false));
      out.add(('WAIVE', 'Waive', false));
    }
    if (st == 'WAIVED') out.add(('REOPEN', 'Reopen', false));
  }
  if (s.can('fleet.fuel.loss.approve') && st == 'CONFIRMED' && c['approvedAt'] == null) out.add(('APPROVE', 'Approve', true));
  if (s.can('fleet.fuel.recovery.manage')) {
    if (st == 'READY_FOR_HR') {
      out.add(('HR_ACCEPT', 'Accept and set recovery', true));
      out.add(('HR_RETURN', 'Return to fuel team', false));
    }
    if (st == 'RECOVERING') out.add(('RECOVERY', 'Record recovery', true));
    if (inS(['RECOVERING', 'READY_FOR_HR'])) out.add(('WRITE_OFF', 'Write off', false));
  }
  return out;
}
