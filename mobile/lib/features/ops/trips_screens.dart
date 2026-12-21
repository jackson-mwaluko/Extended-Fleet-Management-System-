import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/resource.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/contact_actions.dart';
import '../../widgets/search_picker.dart';
import '../../widgets/ui.dart';
import '../common/sync_status.dart';
import '../compliance/compliance_data.dart';
import '../driver/journey.dart';
import '../driver/journey_actions.dart';
import '../driver/trip_timeline_screen.dart';
import 'ops_data.dart';
import 'trip_plan_screen.dart';
import '../cargo/cargo_allocate_screen.dart';
import 'tc_tools.dart';
import 'mileage_paid.dart';
import 'trip_expenses.dart';
import 'route_charges.dart';
import 'trip_dates.dart';
import 'trip_control.dart';
import 'shipment_panel.dart';

enum TripFilter { active, planning, delayed, done, all, offered, border, completed }

/// Every trip in scope for Transport and Operations Managers: plan, offer,
/// follow and close them from the phone.
class TripsTab extends ConsumerStatefulWidget {
  const TripsTab({super.key, this.initialFilter = TripFilter.active});
  final TripFilter initialFilter;

  @override
  ConsumerState<TripsTab> createState() => _TripsTabState();
}

class _TripsTabState extends ConsumerState<TripsTab> {
  late TripFilter _filter = widget.initialFilter;
  String _query = '';

  bool _match(Json t, TripFilter f) {
    final s = t.str('status') ?? '';
    return switch (f) {
      TripFilter.active =>
        !planningTripStatuses.contains(s) && !doneTripStatuses.contains(s),
      TripFilter.planning => planningTripStatuses.contains(s),
      TripFilter.offered => s == 'OFFERED_TO_DRIVER',
      // The server marks trips past a leg allowance or their route's overstay limit as late.
      TripFilter.delayed => s == 'DELAYED' || s == 'SUSPENDED' || t['late'] == true,
      TripFilter.border => s == 'AT_BORDER',
      TripFilter.completed => s == 'COMPLETED',
      TripFilter.done => doneTripStatuses.contains(s),
      TripFilter.all => true,
    };
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final index = ref.watch(fleetIndexProvider).value;

    return Scaffold(
      appBar: AppBar(title: Text(tr('Trips')), actions: const [AlertsBell()]),
      floatingActionButton: session.can('fleet.trip.create') || canAllocateCargo(session)
          ? Padding(
              padding: const EdgeInsets.only(bottom: 84),
              child: FloatingActionButton.extended(
                onPressed: () => startNewTrip(context, ref),
                icon: const Icon(Iconsax.add),
                label: Text(tr('New trip')),
              ),
            )
          : null,
      body: AsyncBody<List<Json>>(
        value: ref.watch(tripsProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(tripsProvider.future).then((_) {}),
        builder: (all) {
          final q = _query.toLowerCase();
          final searched = q.isEmpty
              ? all
              : all
                    .where(
                      (t) => [
                        t.str('number'),
                        t.str('origin'),
                        t.str('destination'),
                        t.str('clientName'),
                        index?.truck(t.str('vehicleId')),
                        index?.driver(t.str('driverId')),
                      ].any((v) => v?.toLowerCase().contains(q) ?? false),
                    )
                    .toList();
          final counts = {
            for (final f in TripFilter.values)
              f: searched.where((t) => _match(t, f)).length,
          };
          final rows = searched.where((t) => _match(t, _filter)).toList();
          var i = 0;
          return ListView(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 170),
            children: [
              SearchField(
                hint: tr('Search trip, truck, driver or place'),
                onChanged: (v) => setState(() => _query = v.trim()),
              ),
              const SizedBox(height: 12),
              FilterPills<TripFilter>(
                options: TripFilter.values,
                value: _filter,
                counts: counts,
                label: (f) => tr(switch (f) {
                  TripFilter.active => 'Active',
                  TripFilter.planning => 'Planning',
                  TripFilter.offered => 'Offers pending',
                  TripFilter.delayed => 'Delayed',
                  TripFilter.border => 'At border',
                  TripFilter.completed => 'Completed trips',
                  TripFilter.done => 'Finished',
                  TripFilter.all => 'All',
                }),
                onChanged: (f) => setState(() => _filter = f),
              ),
              const SizedBox(height: 12),
              if (rows.isEmpty)
                EmptyView(title: tr('No trips here'), icon: Iconsax.routing),
              for (final t in rows.take(150))
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: TripCard(trip: t, index: index).animateIn(i++),
                ),
            ],
          );
        },
      ),
    );
  }
}

Future<void> openTrip(BuildContext context, String id) =>
    Navigator.of(context)
        .push(MaterialPageRoute(builder: (_) => TripDetailScreen(id: id)));

class TripCard extends ConsumerWidget {
  const TripCard({super.key, required this.trip, this.index});
  final Json trip;
  final FleetIndex? index;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final status = trip.str('status');
    final truck = index?.truck(trip.str('vehicleId'));
    final driver = index?.driver(trip.str('driverId'));
    final eta = trip.date('expectedArrival');
    final late =
        eta != null &&
        eta.isBefore(DateTime.now()) &&
        !doneTripStatuses.contains(status);
    // Past the route's overall limit (the server works this out; see the overstay alert).
    final overstay = trip['overstay'] is Map ? Map<String, dynamic>.from(trip['overstay'] as Map) : null;
    final daysOver = overstay?['status'] == 'OVERSTAY' ? (overstay?['daysOver'] as num?)?.toInt() : null;
    return TileCard(
      icon: Iconsax.routing,
      iconColor: statusColor(context, status),
      title: [
        trip.str('number'),
        truck == null ? null : PlateChip.format(truck),
      ].whereType<String>().join(' · '),
      subtitle: [
        trip.str('clientName') == null
            ? null
            : '${tr('Client')}: ${trip.str('clientName')}',
        [
          trip.str('origin'),
          trip.str('destination'),
        ].whereType<String>().join(' → '),
        driver,
      ].whereType<String>().where((s) => s.isNotEmpty).join(' · '),
      trailing: StatusChip(status),
      onTap: trip.str('id') == null
          ? null
          : () => openTrip(context, trip.str('id')!),
      footer: eta == null && trip.str('priority') == null && daysOver == null
          ? null
          : Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                if (daysOver != null)
                  Tag(
                    '${tr('Overstay')}: $daysOver ${tr('days over')}',
                    color: Accents.red,
                    icon: Iconsax.timer_1,
                  ),
                if (eta != null)
                  Tag(
                    'ETA ${fmtDateTime(eta, lang: tr.lang)}',
                    color: late ? Accents.red : Accents.slate,
                    icon: Iconsax.clock,
                  ),
                if (trip.str('priority') != null &&
                    trip.str('priority') != 'NORMAL')
                  Tag(
                    tr.code(trip.str('priority')),
                    color: Accents.amber,
                    icon: Iconsax.flag,
                  ),
              ],
            ),
    );
  }
}

/// One trip: who and what is on it, where it is in the journey, and the
/// manager's actions for its current status.
class TripDetailScreen extends ConsumerWidget {
  const TripDetailScreen({super.key, required this.id});
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);

    Future<void> changed() async {
      ref.invalidate(opsTripProvider(id));
      ref.invalidate(tripControlProvider(id));
      ref.invalidate(tripProfitProvider(id));
      ref.invalidate(tripsProvider);
      ref.invalidate(controlCentreProvider);
      unawaited(reloadAfterChange(ref, myFleetResource, myFleetProvider));
    }

    Future<void> run(Future<void> Function() action, String done) async {
      try {
        await action();
        if (context.mounted) showMessage(context, done);
        await changed();
      } catch (e) {
        if (context.mounted) showMessage(context, e.toString(), error: true);
      }
    }

    return Scaffold(
      appBar: AppBar(title: Text(tr('Trip'))),
      body: AsyncBody<Json>(
        value: ref.watch(opsTripProvider(id)),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(opsTripProvider(id).future).then((_) {}),
        builder: (trip) {
          final api = ref.read(apiProvider);
          final status = trip.str('status') ?? '';
          final closed = closedTripStatuses.contains(status);
          final driver = trip.obj('driver');
          final coordinator = trip.obj('coordinator');
          final stageTrip = <String, dynamic>{
            ...trip,
            'milestones': {
              'borderExitAt': trip['borderExitAt'],
              'offloadingEndAt': trip['offloadEndAt'],
            },
          };
          final current = currentStageIndex(stageTrip);
          final canOnBehalf =
              !closed &&
              !planningTripStatuses.contains(status) &&
              session.canAny([
                'fleet.tc.trip.update_on_behalf',
                'fleet.trip.update',
              ]);
          final canOffer =
              const {
                'DRAFT',
                'AWAITING_APPROVAL',
                'DECLINED',
              }.contains(status) &&
              session.can('fleet.trip.offer') &&
              trip.str('driverId') != null;
          var i = 0;
          return ListView(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 40),
            children: [
              HeroHeader(
                subtitle: [
                  trip.str('clientName'),
                  trip.obj('route')?.str('name'),
                ].whereType<String>().where((s) => s.isNotEmpty).join(' · '),
                title: trip.str('number') ?? tr('Trip'),
                trailing: StatusChip(status),
                bottom: Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    HeroStat(
                      icon: Iconsax.routing,
                      text: [
                        trip.str('origin'),
                        trip.str('destination'),
                      ].whereType<String>().join(' → '),
                    ),
                    if (trip.obj('vehicle')?.str('registrationNumber')
                        case final reg?)
                      HeroStat(
                        icon: Iconsax.truck,
                        text: PlateChip.format(reg),
                      ),
                    if (trip.obj('trailer')?.str('registrationNumber')
                        case final reg?)
                      HeroStat(icon: Iconsax.box, text: PlateChip.format(reg)),
                    if (trip.date('expectedArrival') != null)
                      HeroStat(
                        icon: Iconsax.clock,
                        text:
                            'ETA ${fmtDateTime(trip.date('expectedArrival'), lang: tr.lang)}',
                      ),
                  ],
                ),
              ),
              if (trip.obj('responsibility')?.str('type') ==
                  'TEMPORARY_HANDOVER') ...[
                const SizedBox(height: 10),
                AlertStrip(
                  tone: AlertTone.info,
                  message: tr(
                    'This truck is on a temporary handover to another coordinator.',
                  ),
                ),
              ],
              const SizedBox(height: 12),
              // What this trip still owes: fuel, mileage, expenses, rate, POD, invoice.
              TripControlCard(tripId: id),
              // Revenue, costs and profit (Finance's figures); not shown to drivers.
              TripProfitCard(tripId: id),
              if (driver != null)
                TileCard(
                  icon: Iconsax.user,
                  title: driver.str('displayName') ?? tr('Driver'),
                  subtitle: tr('Driver'),
                  trailing: ContactButtons(
                    name: driver.str('displayName') ?? '',
                    phone: driver.str('phone'),
                    role: tr('Driver'),
                  ),
                ).animateIn(i++),
              if (coordinator != null) ...[
                const SizedBox(height: 8),
                TileCard(
                  icon: Iconsax.headphone,
                  title: [
                    coordinator.str('firstName'),
                    coordinator.str('lastName'),
                  ].whereType<String>().join(' '),
                  subtitle: tr('Transport Coordinator'),
                  trailing: ContactButtons(
                    name: [
                      coordinator.str('firstName'),
                      coordinator.str('lastName'),
                    ].whereType<String>().join(' '),
                    phone: coordinator.str('personalPhone'),
                    role: tr('Transport Coordinator'),
                  ),
                ).animateIn(i++),
              ],
              if (canOffer) ...[
                const SizedBox(height: 12),
                GradientButton(
                  label: tr('Offer to driver'),
                  icon: Iconsax.send_2,
                  onPressed: () => run(
                    () => api.post('/fleet/trips/$id/offer', {
                      'driverId': trip.str('driverId'),
                    }),
                    tr('Trip offered to the driver'),
                  ),
                ).animateIn(i++),
              ],
              if (status == 'AWAITING_APPROVAL' &&
                  session.can('fleet.trip.offer')) ...[
                const SizedBox(height: 8),
                OutlinedButton.icon(
                  onPressed: () async {
                    final reason = await askText(
                      context,
                      title: tr('Why return it to draft?'),
                      confirm: tr('Return'),
                    );
                    if (reason != null && reason.trim().isNotEmpty)
                      await run(
                        () => api.post('/fleet/trips/$id/transition', {
                          'toStatus': 'DRAFT',
                          'reason': reason.trim(),
                        }),
                        tr('Returned to draft'),
                      );
                  },
                  icon: const Icon(Iconsax.undo, size: 18),
                  label: Text(tr('Return to draft')),
                ),
              ],
              if (!planningTripStatuses.contains(status) &&
                  status != 'CANCELLED') ...[
                SectionHeader(tr('Journey')),
                SectionCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        children: [
                          if (trip.number('loadedTonnes') != null)
                            Tag(
                              '${fmtNum(trip.number('loadedTonnes'), decimals: 2)} t ${tr('loaded')}',
                              color: Accents.teal,
                              icon: Iconsax.weight,
                            ),
                          if (trip.number('offloadedTonnes') != null)
                            Tag(
                              '${fmtNum(trip.number('offloadedTonnes'), decimals: 2)} t ${tr('offloaded')}',
                              color: Accents.green,
                              icon: Iconsax.box_remove,
                            ),
                          if (trip.number('fuelAllocationLitres') != null)
                            Tag(
                              '${fmtNum(trip.number('fuelAllocationLitres'), decimals: 0)} L',
                              color: Accents.blue,
                              icon: Iconsax.gas_station,
                            ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      for (var s = 0; s < journeyStages.length; s++)
                        ListTile(
                          dense: true,
                          contentPadding: EdgeInsets.zero,
                          leading: Icon(
                            s <= current
                                ? Iconsax.tick_circle
                                : s == current + 1
                                ? Iconsax.arrow_circle_right
                                : Iconsax.record,
                            color: s <= current
                                ? Accents.green
                                : s == current + 1
                                ? Accents.amber
                                : Accents.slate,
                            size: 22,
                          ),
                          title: Text(
                            tr(journeyStages[s].label),
                            style: TextStyle(
                              fontWeight: s == current + 1
                                  ? FontWeight.w900
                                  : FontWeight.w600,
                            ),
                          ),
                          onTap: canOnBehalf && s > current
                              ? () async {
                                  if (await runOnBehalfStage(
                                    context,
                                    ref,
                                    stageTrip,
                                    journeyStages[s],
                                  ))
                                    await changed();
                                }
                              : null,
                        ),
                      if (canOnBehalf)
                        Text(
                          tr(
                            'Tap a step to record it on behalf of the driver.',
                          ),
                          style: TextStyle(
                            fontSize: 12,
                            color: Theme.of(context)
                                .colorScheme
                                .onSurfaceVariant,
                          ),
                        ),
                    ],
                  ),
                ).animateIn(i++),
              ],
              // A cargo shipment: its number, order number, route and activity.
              if (trip.str('tripKind') == 'CARGO_MOVEMENT') ...[
                SectionHeader(tr('Shipment')),
                ShipmentPanel(trip: trip, onChanged: changed),
              ],
              // Loading, departure, border in / out at each post, arrival…
              if (!planningTripStatuses.contains(status) && status != 'CANCELLED') ...[
                const SizedBox(height: 12),
                TripDatesCard(tripId: id, onRecorded: changed),
                // Driver mileage (owed or paid) and the route's planned charges, as on the web.
                TripMileageCard(tripId: id, onChanged: changed),
                if (trip.str('routeId') != null && canPostRouteCharges(session)) RouteChargesCard(trip: trip, onChanged: changed),
              ],
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  OutlinedButton.icon(
                    onPressed: () => Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => TripTimelineScreen(trip: trip),
                      ),
                    ),
                    icon: const Icon(Iconsax.clock, size: 18),
                    label: Text(tr('Timeline')),
                  ),
                  // Weighbridge, tolls, border fees, police… for this shipment, as on the web.
                  if (canAddTripExpenses(session) && !planningTripStatuses.contains(status) && status != 'CANCELLED')
                    FilledButton.tonalIcon(
                      onPressed: () async {
                        if (await openTripExpenses(context, trip)) await changed();
                      },
                      icon: const Icon(Iconsax.receipt_add, size: 18),
                      label: Text(tr('Add expenses')),
                    ),
                  if (session.role != 'DRIVER' && trip.str('id') != null)
                    FilledButton.icon(
                      onPressed: () => openTripPlan(context, trip.str('id')!),
                      icon: const Icon(Iconsax.task_square, size: 18),
                      label: Text(tr('Trip plan & report')),
                    ),
                  if (!closed &&
                      session.canAny([
                        'fleet.fuel.allocate',
                        'fleet.trip.update',
                      ]))
                    OutlinedButton.icon(
                      onPressed: () => Navigator.of(context).push(
                        MaterialPageRoute(
                          builder: (_) => RefuelPlanScreen(trip: trip),
                        ),
                      ),
                      icon: const Icon(Iconsax.gas_station, size: 18),
                      label: Text(tr('Refuel plan')),
                    ),
                  if (canCloseForDriver(session) &&
                      forgottenCloseStatuses.contains(status))
                    FilledButton.icon(
                      onPressed: () async {
                        if (await closeTripForDriver(context, ref, trip))
                          await changed();
                      },
                      icon: const Icon(Iconsax.flag, size: 18),
                      label: Text(tr('Close trip for driver')),
                    )
                  else if (closableTripStatuses.contains(status) &&
                      session.can('fleet.trip.complete'))
                    FilledButton.icon(
                      onPressed: () async {
                        if (await endTrip(context, ref, trip)) await changed();
                      },
                      icon: const Icon(Iconsax.flag, size: 18),
                      label: Text(tr('End trip')),
                    ),
                  if (canCancelTrip(session, trip))
                    TextButton.icon(
                      style: TextButton.styleFrom(
                        foregroundColor: Theme.of(context).colorScheme.error,
                      ),
                      onPressed: () async {
                        if (await cancelTripWithReason(context, ref, trip)) await changed();
                      },
                      icon: const Icon(Iconsax.close_circle, size: 18),
                      label: Text(tr('Cancel trip')),
                    ),
                ],
              ),
              SectionHeader(tr('Plan')),
              InfoGrid(
                children: [
                  InfoTile(
                    label: tr('Cargo'),
                    value: trip.str('cargoDescription') ?? '—',
                    icon: Iconsax.box,
                  ),
                  InfoTile(
                    label: tr('Departure'),
                    value: fmtDateTime(
                      trip.date('actualDeparture') ??
                          trip.date('expectedDeparture'),
                      lang: tr.lang,
                    ),
                    icon: Iconsax.export_1,
                  ),
                  InfoTile(
                    label: tr('Arrival'),
                    value: fmtDateTime(
                      trip.date('actualArrival') ??
                          trip.date('expectedArrival'),
                      lang: tr.lang,
                    ),
                    icon: Iconsax.import_1,
                  ),
                  InfoTile(
                    label: tr('Distance'),
                    value: trip.number('standardDistanceKm') == null
                        ? '—'
                        : '${fmtNum(trip.number('standardDistanceKm'), decimals: 0)} km',
                    icon: Iconsax.routing,
                  ),
                ],
              ),
              if (trip.list('statusHistory').isNotEmpty) ...[
                SectionHeader(tr('Status history')),
                SectionCard(
                  child: Column(
                    children: [
                      for (final h in trip.list('statusHistory').take(12))
                        ListTile(
                          dense: true,
                          contentPadding: EdgeInsets.zero,
                          leading: Icon(
                            Iconsax.arrow_right_3,
                            size: 18,
                            color: statusColor(context, h.str('toStatus')),
                          ),
                          title: Text(
                            '${tr.code(h.str('fromStatus'))} → ${tr.code(h.str('toStatus'))}',
                            style: const TextStyle(fontWeight: FontWeight.w700),
                          ),
                          subtitle: Text(
                            [
                              fmtDateTime(h.date('createdAt'), lang: tr.lang),
                              h.str('reason'),
                            ].whereType<String>().join(' · '),
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ],
          );
        },
      ),
    );
  }
}

/// New trip: pick a ready truck (its driver, trailer and TC come with it),
/// a client and a route; the compliance gate is checked before saving.
/// New trip: a cargo shipment (with a route that sets up the trip) or a dispatch trip.
/// Asks only when the person may do both.
Future<void> startNewTrip(BuildContext context, WidgetRef ref, {String? presetVehicleId}) async {
  final tr = ref.read(trProvider);
  final session = ref.read(sessionProvider);
  final cargo = canAllocateCargo(session);
  final dispatch = session.can('fleet.trip.create');
  void go(Widget screen) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
  if (!cargo) return go(NewTripScreen(presetVehicleId: presetVehicleId));
  if (!dispatch) return go(const CargoAllocateScreen());
  final choice = await showModalBottomSheet<String>(
    context: context,
    showDragHandle: true,
    builder: (sheet) => SafeArea(
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        ListTile(leading: const Icon(Iconsax.box), title: Text(tr('Cargo shipment')), subtitle: Text(tr("A client's cargo, loaded and offloaded; pick a route and the trip takes its setup")), onTap: () => Navigator.pop(sheet, 'cargo')),
        ListTile(leading: const Icon(Iconsax.routing), title: Text(tr('Dispatch trip')), subtitle: Text(tr('A journey offered to a driver')), onTap: () => Navigator.pop(sheet, 'dispatch')),
        const SizedBox(height: 8),
      ]),
    ),
  );
  if (!context.mounted || choice == null) return;
  go(choice == 'cargo' ? const CargoAllocateScreen() : NewTripScreen(presetVehicleId: presetVehicleId));
}

class NewTripScreen extends ConsumerStatefulWidget {
  const NewTripScreen({super.key, this.presetVehicleId});

  /// Opened from "New trip with this truck": pre-picks the truck, and with it
  /// the driver, trailer and TC from the assignment options.
  final String? presetVehicleId;

  @override
  ConsumerState<NewTripScreen> createState() => _NewTripScreenState();
}

class _NewTripScreenState extends ConsumerState<NewTripScreen> {
  late String? _vehicleId = widget.presetVehicleId;
  bool _presetHandled = false;
  String? _clientId;
  String? _routeId;
  final _origin = TextEditingController();
  final _destination = TextEditingController();
  final _cargo = TextEditingController();
  final _fuel = TextEditingController();
  DateTime? _departure;
  DateTime? _arrival;
  Json? _gate;
  bool _checking = false;
  bool _saving = false;

  List<String> _assignmentBlockers(Json? truck) {
    if (truck == null) return const [];
    final blockers = <String>[
      ...(truck['blockers'] is List
          ? (truck['blockers'] as List).whereType<String>()
          : const <String>[]),
    ];
    if (truck.obj('driver')?.str('id') == null) {
      blockers.add('No driver is assigned to this truck.');
    }
    if (truck.obj('trailer')?.str('id') == null) {
      blockers.add('No trailer is hooked to this truck.');
    }
    final activeTrip = truck.obj('activeTrip') ??
        truck.obj('activeTripSummary') ??
        truck.obj('trip');
    final tripStatus = activeTrip?.str('status')?.toUpperCase();
    if (activeTrip != null &&
        (tripStatus == null || !doneTripStatuses.contains(tripStatus))) {
      blockers.add(
        'This truck already has an unfinished trip. Record offloading and complete the trip before assigning it again.',
      );
    }
    return blockers.toSet().toList();
  }

  @override
  void dispose() {
    for (final c in [_origin, _destination, _cargo, _fuel]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _check(List<Json> options) async {
    final truck = options.where((o) => o.str('id') == _vehicleId).firstOrNull;
    if (truck == null) return;
    setState(() => _checking = true);
    try {
      final gate = await previewDispatch(
        ref.read(apiProvider),
        routeId: _routeId,
        vehicleId: _vehicleId,
        driverId: truck.obj('driver')?.str('id'),
        expectedArrival: _arrival,
      );
      if (mounted) setState(() => _gate = gate);
    } catch (_) {
      if (mounted) setState(() => _gate = null);
    } finally {
      if (mounted) setState(() => _checking = false);
    }
  }

  Future<DateTime?> _pickDateTime(DateTime? initial) async {
    final now = DateTime.now();
    final day = await showDatePicker(
      context: context,
      initialDate: initial ?? now,
      firstDate: now.subtract(const Duration(days: 7)),
      lastDate: now.add(const Duration(days: 365)),
    );
    if (day == null || !mounted) return null;
    final time = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(initial ?? now),
    );
    return DateTime(
      day.year,
      day.month,
      day.day,
      time?.hour ?? 8,
      time?.minute ?? 0,
    );
  }

  Future<void> _save(Json truck, {required bool offer}) async {
    final tr = ref.read(trProvider);
    final api = ref.read(apiProvider);
    if (_clientId == null || _clientId!.isEmpty) {
      showMessage(
        context,
        tr('Select a client before creating a trip'),
        error: true,
      );
      return;
    }
    final assignmentBlockers = _assignmentBlockers(truck);
    if (assignmentBlockers.isNotEmpty || !truck.flag('ready')) {
      showMessage(
        context,
        assignmentBlockers.isNotEmpty
            ? assignmentBlockers.join('\n')
            : tr('This truck is not ready for a new trip.'),
        error: true,
      );
      return;
    }
    setState(() => _saving = true);
    try {
      String? text(TextEditingController c) =>
          c.text.trim().isEmpty ? null : c.text.trim();
      final created = asJson(
        await api.post('/fleet/trips', {
          'vehicleId': _vehicleId,
          'driverId': truck.obj('driver')?.str('id'),
          'trailerId': truck.obj('trailer')?.str('id'),
          'coordinatorId': truck.obj('coordinator')?.str('id'),
          'clientId': _clientId,
          'routeId': _routeId,
          'origin': text(_origin),
          'destination': text(_destination),
          'cargoDescription': text(_cargo),
          'fuelAllocationLitres': double.tryParse(_fuel.text.trim()),
          'expectedDeparture': _departure?.toUtc().toIso8601String(),
          'expectedArrival': _arrival?.toUtc().toIso8601String(),
        }),
      );
      final id = created.str('id');
      if (offer && id != null && truck.obj('driver')?.str('id') != null) {
        await api.post('/fleet/trips/$id/offer', {
          'driverId': truck.obj('driver')!.str('id'),
        });
      }
      ref.invalidate(tripsProvider);
      ref.invalidate(controlCentreProvider);
      ref.invalidate(tripAssignmentOptionsProvider);
      if (!mounted) return;
      showMessage(
        context,
        offer
            ? tr('Trip created and offered to the driver')
            : tr('Trip created'),
      );
      Navigator.of(context).pop();
      if (id != null) unawaited(openTrip(context, id));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final routes = ref.watch(fleetRoutesProvider).value ?? const <Json>[];
    final clients = ref.watch(clientsProvider).value ?? const <Json>[];

    return Scaffold(
      appBar: AppBar(title: Text(tr('New trip'))),
      body: AsyncBody<Json>(
        value: ref.watch(tripAssignmentOptionsProvider),
        skeletonHeader: false,
        onRefresh: () =>
            ref.refresh(tripAssignmentOptionsProvider.future).then((_) {}),
        builder: (data) {
          final options = data.list('options')
            ..sort(
              (a, b) => (a.str('registrationNumber') ?? '').compareTo(
                b.str('registrationNumber') ?? '',
              ),
            );
          final truck = options
              .where((o) => o.str('id') == _vehicleId)
              .firstOrNull;
          if (!_presetHandled && widget.presetVehicleId != null) {
            _presetHandled = true;
            WidgetsBinding.instance.addPostFrameCallback((_) {
              if (!mounted) return;
              if (truck == null) {
                // Taken by another trip since the dashboard loaded.
                setState(() => _vehicleId = null);
                showMessage(context, tr('That truck is not available for a new trip right now'), error: true);
              } else {
                _check(options);
              }
            });
          }
          final blockers = _assignmentBlockers(truck);
          final gateOk = _gate == null || _gate!.flag('eligible');
          final ready = truck != null && truck.flag('ready') && blockers.isEmpty && gateOk;
          final usingRoute = _routeId != null;
          String show(DateTime? d, String empty) =>
              d == null ? empty : fmtDateTime(d, lang: tr.lang);
          return ListView(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 40),
            children: [
              SearchPickerField<String>(
                label: tr('Truck'),
                icon: Iconsax.truck,
                searchHint: tr('Search truck, driver or trailer'),
                value: truck == null ? null : _vehicleId,
                options: [
                  for (final o in options)
                    if (o.str('id') != null)
                      PickerOption(
                        o.str('id')!,
                        '${PlateChip.format(o.str('registrationNumber') ?? '—')}${o.flag('ready') ? '' : ' · ${tr('not ready')}'}',
                        subtitle: [o.obj('driver')?.str('name') ?? o.obj('driver')?.str('displayName'), o.obj('trailer')?.str('registrationNumber')].whereType<String>().join(' · '),
                        keywords: [o.str('registrationNumber'), PlateChip.format(o.str('registrationNumber') ?? ''), o.obj('driver')?.str('name'), o.obj('driver')?.str('displayName'), o.obj('trailer')?.str('registrationNumber')].whereType<String>().join(' '),
                      ),
                ],
                onChanged: (v) {
                  setState(() {
                    _vehicleId = v;
                    _gate = null;
                  });
                  _check(options);
                },
              ),
              if ((data.number('excludedActiveCount') ?? 0) > 0)
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: Text(
                    '${data.number('excludedActiveCount')!.round()} ${tr('trucks are already on a trip and not listed.')}',
                    style: TextStyle(
                      fontSize: 12,
                      color: Theme.of(context).colorScheme.onSurfaceVariant,
                    ),
                  ),
                ),
              if (truck != null) ...[
                const SizedBox(height: 12),
                SectionCard(
                  child: Column(
                    children: [
                      _crewRow(
                        Iconsax.user,
                        tr('Driver'),
                        truck.obj('driver')?.str('displayName'),
                      ),
                      _crewRow(
                        Iconsax.box,
                        tr('Trailer'),
                        truck.obj('trailer')?.str('registrationNumber'),
                      ),
                      _crewRow(
                        Iconsax.headphone,
                        tr('Coordinator'),
                        truck.obj('coordinator')?.str('displayName'),
                      ),
                    ],
                  ),
                ),
                for (final b in blockers)
                  Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: AlertStrip(tone: AlertTone.error, message: tr(b)),
                  ),
              ],
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                initialValue: _clientId,
                isExpanded: true,
                decoration: InputDecoration(
                  labelText: '${tr('Client')} *',
                  prefixIcon: const Icon(Iconsax.building, size: 20),
                ),
                items: [
                  for (final c in clients)
                    DropdownMenuItem(
                      value: c.str('id'),
                      child: Text(
                        c.str('name') ?? '—',
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                ],
                onChanged: (v) => setState(() => _clientId = v),
              ),
              if (clients.isEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: Text(
                    tr(
                      'No clients are registered yet. Add a client in Fleet > Clients.',
                    ),
                    style: TextStyle(
                      color: Theme.of(context).colorScheme.error,
                      fontSize: 12,
                    ),
                  ),
                ),
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                initialValue: _routeId,
                isExpanded: true,
                decoration: InputDecoration(
                  labelText: tr('Route'),
                  prefixIcon: const Icon(Iconsax.routing, size: 20),
                ),
                items: [
                  DropdownMenuItem<String>(
                    value: null,
                    child: Text(tr('No saved route — type the places')),
                  ),
                  for (final r in routes)
                    DropdownMenuItem(
                      value: r.str('id'),
                      child: Text(
                        r.str('name') ?? '—',
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                ],
                onChanged: (v) {
                  setState(() {
                    _routeId = v;
                    _gate = null;
                  });
                  _check(options);
                },
              ),
              if (!usingRoute) ...[
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _origin,
                        decoration: InputDecoration(labelText: tr('From')),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextField(
                        controller: _destination,
                        decoration: InputDecoration(labelText: tr('To')),
                      ),
                    ),
                  ],
                ),
              ],
              const SizedBox(height: 12),
              TextField(
                controller: _cargo,
                decoration: InputDecoration(
                  labelText: tr('Cargo'),
                  prefixIcon: const Icon(Iconsax.box, size: 20),
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _fuel,
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                decoration: InputDecoration(
                  labelText: tr('Fuel allocation (litres, optional)'),
                  helperText: usingRoute
                      ? tr('Leave empty to use the route refuel plan')
                      : null,
                ),
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () async {
                        final d = await _pickDateTime(_departure);
                        if (d != null) setState(() => _departure = d);
                      },
                      icon: const Icon(Iconsax.export_1, size: 18),
                      label: Text(
                        show(_departure, tr('Departure')),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () async {
                        final d = await _pickDateTime(_arrival);
                        if (d == null) return;
                        setState(() => _arrival = d);
                        _check(options);
                      },
                      icon: const Icon(Iconsax.import_1, size: 18),
                      label: Text(
                        show(_arrival, tr('Arrival')),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ),
                ],
              ),
              if (_checking)
                const Padding(
                  padding: EdgeInsets.only(top: 12),
                  child: LinearProgressIndicator(),
                ),
              if (_gate != null && _gate!.list('checked').any((c) => c.str('status') != 'OK' && isExpiryWarningOnly(c))) ...[
                const SizedBox(height: 12),
                AlertStrip(
                  tone: AlertTone.warning,
                  message: [
                    tr('Driver document warnings (the safari is not blocked):'),
                    for (final c in _gate!.list('checked').where((c) => c.str('status') != 'OK' && isExpiryWarningOnly(c)))
                      '• ${tr.code(c.str('typeCode'))} — ${expiryWarningText(c, tr.call) ?? ''}',
                  ].join('\n'),
                ),
              ],
              if (_gate != null) ...[
                const SizedBox(height: 12),
                AlertStrip(
                  tone: _gate!.flag('eligible')
                      ? AlertTone.success
                      : AlertTone.error,
                  message: _gate!.flag('eligible')
                      ? '${tr('Compliance check passed')} · ${_gate!.str('operationLabel') ?? ''}'
                      : [
                          tr('Compliance would block this trip:'),
                          ..._gate!
                              .list('blockers')
                              .map((b) => '• ${b.str('message') ?? ''}'),
                        ].join('\n'),
                ),
              ],
              const SizedBox(height: 18),
              if (session.can('fleet.trip.offer') &&
                  truck?.obj('driver') != null) ...[
                GradientButton(
                  label: _saving
                      ? tr('Saving…')
                      : tr('Create & offer to driver'),
                  icon: Iconsax.send_2,
                  onPressed: !ready || _saving || _clientId == null
                      ? null
                      : () => _save(truck, offer: true),
                ),
                const SizedBox(height: 8),
              ],
              OutlinedButton(
                onPressed: !ready || _saving || _clientId == null
                    ? null
                    : () => _save(truck, offer: false),
                child: Text(tr('Create as draft')),
              ),
            ],
          );
        },
      ),
    );
  }

  Widget _crewRow(IconData icon, String label, String? value) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 4),
    child: Row(
      children: [
        Icon(icon, size: 18),
        const SizedBox(width: 10),
        SizedBox(
          width: 100,
          child: Text(
            label,
            style: const TextStyle(fontWeight: FontWeight.w600),
          ),
        ),
        Expanded(
          child: Text(
            value ?? '—',
            style: TextStyle(
              fontWeight: FontWeight.w800,
              color: value == null ? Theme.of(context).colorScheme.error : null,
            ),
          ),
        ),
      ],
    ),
  );
}
