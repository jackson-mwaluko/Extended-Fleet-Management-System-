import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:intl/intl.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../cargo/cargo_screen.dart';
import '../common/sync_status.dart';
import '../driver/journey.dart';
import '../driver/journey_actions.dart';
import '../driver/post_trip_inspection_screen.dart';
import 'approvals_tab.dart';
import 'fleet_board_tab.dart';
import 'ops_data.dart';
import 'tc_tools.dart';
import 'truck_detail_screen.dart';
import '../compliance/my_compliance_screen.dart';
import 'tc_extras.dart';

/// Trip in the shape the journey-stage helpers expect (my-fleet rows flatten
/// the milestone timestamps onto the trip).
Json stageTripOf(Json trip) => {
  ...trip,
  'milestones': {
    'borderExitAt': trip['borderExitAt'],
    'offloadingEndAt': trip['offloadEndAt'],
  },
};

bool _needsRefuelPlan(Json trip) {
  final fuel = trip.obj('fuel');
  return (fuel?.number('allocatedLitres') ?? 0) <= 0 ||
      (fuel?.list('points').isEmpty ?? true);
}

const _atLoading = {
  'ACCEPTED',
  'PRE_TRIP_INSPECTION',
  'READY_FOR_LOADING',
  'LOADING',
};
const _atOffloading = {'ARRIVED', 'OFFLOADING'};

/// True when any of [fields] contains [q] (already lower-cased).
bool _hit(String q, Iterable<String?> fields) =>
    fields.any((f) => f != null && f.toLowerCase().contains(q));

/// Search text for a my-fleet row: truck, trailer, driver, trip and route.
List<String?> _rowFields(Json row) {
  final trip = row.obj('trip');
  return [
    row.obj('vehicle')?.str('registrationNumber'),
    row.obj('trailer')?.str('registrationNumber'),
    row.obj('driver')?.str('displayName'),
    trip?.str('number'),
    trip?.str('origin'),
    trip?.str('destination'),
    trip?.str('clientName'),
  ];
}

/// Everything a coordinator should act on today, in one place.
class TcTasksTab extends ConsumerStatefulWidget {
  const TcTasksTab({super.key});

  @override
  ConsumerState<TcTasksTab> createState() => _TcTasksTabState();
}

class _TcTasksTabState extends ConsumerState<TcTasksTab> {
  String _query = '';

  /// "Plan refuels" narrows the screen to the trips without a refuel plan.
  bool _refuelOnly = false;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final overstay = ref.watch(overstayRecordsProvider).value;
    final approvals = ref.watch(approvalsCountProvider);
    final checklists = ref.watch(pendingChecklistsProvider).value ?? const <Json>[];
    final cargo = session.canAny([
      'fleet.cargo.loading.all',
      'fleet.cargo.offloading.all',
    ]);
    return Scaffold(
      body: AsyncBody<Json>(
        immersive: true,
        value: ref.watch(myFleetProvider),
        resource: myFleetResource,
        provider: myFleetProvider,
        onRefresh: () {
          ref.invalidate(pendingChecklistsProvider);
          return ref.refresh(myFleetProvider.future).then((_) {});
        },
        builder: (fleet) {
          final q = _query.toLowerCase();
          final searching = q.isNotEmpty;
          final shownChecklists = !searching
              ? checklists
              : checklists.where((c) => [
                    c.obj('vehicle')?.str('registrationNumber'),
                    c.obj('driver')?.str('name'),
                    c.obj('trip')?.str('number'),
                  ].whereType<String>().join(' ').toLowerCase().contains(q)).toList();
          final rows = fleet
              .list('rows')
              .where((r) => r.obj('responsibility')?['operational'] != false)
              .toList();
          final withTrip = rows
              .where(
                (r) =>
                    r.obj('trip') != null &&
                    !closedTripStatuses.contains(r.obj('trip')!.str('status')),
              )
              .toList();
          final allRefuel = withTrip
              .where((r) => _needsRefuelPlan(r.obj('trip')!))
              .toList();
          // Delivered or at the site, or a day past ETA while still "on the road":
          // the driver may have forgotten to close it.
          final staleBefore = DateTime.now().subtract(const Duration(days: 1));
          bool forgotten(Json t) {
            final status = t.str('status');
            if (closableTripStatuses.contains(status) || status == 'ARRIVED')
              return true;
            final eta = t.date('expectedArrival');
            return forgottenCloseStatuses.contains(status) &&
                eta != null &&
                eta.isBefore(staleBefore);
          }

          final allToClose = withTrip
              .where((r) => forgotten(r.obj('trip')!))
              .toList();
          final detected = overstay?.list('detected') ?? const <Json>[];
          final allRecords = overstay?.list('records') ?? const <Json>[];
          final loggedTrips = allRecords
              .map((r) => r.obj('trip')?.str('id'))
              .whereType<String>()
              .toSet();
          final allUnlogged = detected
              .where((d) => !loggedTrips.contains(d.str('tripId')))
              .toList();

          // The search narrows every list; the KPI counts stay unfiltered.
          bool rowHit(Json r) => !searching || _hit(q, _rowFields(r));
          final refuel = allRefuel.where(rowHit).toList();
          final toClose = allToClose.where(rowHit).toList();
          final loading = withTrip
              .where(
                (r) =>
                    _atLoading.contains(r.obj('trip')!.str('status')) &&
                    rowHit(r),
              )
              .toList();
          final offloading = withTrip
              .where(
                (r) =>
                    _atOffloading.contains(r.obj('trip')!.str('status')) &&
                    rowHit(r),
              )
              .toList();
          final unlogged = allUnlogged
              .where(
                (d) =>
                    !searching ||
                    _hit(q, [
                      d.str('truck'),
                      d.str('tripNumber'),
                      d.str('route'),
                    ]),
              )
              .toList();
          final records = allRecords
              .where(
                (r) =>
                    !searching ||
                    _hit(q, [
                      r.str('truck'),
                      r.obj('trip')?.str('number'),
                      r.str('location'),
                      r.str('reason'),
                    ]),
              )
              .toList();
          // Matching trucks with nothing to do, so a search always finds the truck.
          final inTasks = {
            ...refuel,
            ...toClose,
            ...loading,
            ...offloading,
          }.map((r) => r.obj('vehicle')?.str('id')).toSet();
          final otherTrucks = searching
              ? rows
                    .where(
                      (r) =>
                          rowHit(r) &&
                          !inTasks.contains(r.obj('vehicle')?.str('id')),
                    )
                    .toList()
              : const <Json>[];
          var i = 0;

          Widget rowCard(
            Json row, {
            required Color color,
            required String action,
            required VoidCallback onAction,
            String? extra,
          }) {
            return Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: _TripTaskCard(
                row: row,
                color: color,
                action: action,
                onAction: onAction,
                tag: extra,
              ).animateIn(i++),
            );
          }

          final overstays = allUnlogged.length + allRecords.length;
          final attention =
              approvals +
              overstays +
              allRefuel.length +
              allToClose.length +
              withTrip
                  .where(
                    (r) =>
                        _atLoading.contains(r.obj('trip')!.str('status')) ||
                        _atOffloading.contains(r.obj('trip')!.str('status')),
                  )
                  .length;
          // "Plan refuels" shows only the refuel list until "Show all tasks".
          final focus = _refuelOnly && !searching && allRefuel.isNotEmpty;
          final content = <Widget>[
            const SizedBox(height: 12),
            if (!searching && !focus)
              KpiGrid(
                columns: 3,
                height: 96,
                children: [
                  KpiTile(
                    label: tr('Approvals'),
                    value: approvals,
                    icon: Iconsax.task_square,
                    color: Accents.violet,
                    highlight: approvals > 0,
                    onTap: () => Navigator.of(context).push(
                      MaterialPageRoute(builder: (_) => const ApprovalsTab()),
                    ),
                  ),
                  KpiTile(
                    label: tr('Overstays'),
                    value: overstays,
                    icon: Iconsax.timer_1,
                    color: Accents.red,
                    highlight: overstays > 0,
                  ),
                  KpiTile(
                    label: tr('To close'),
                    value: allToClose.length,
                    icon: Iconsax.flag,
                    color: Accents.green,
                    highlight: allToClose.isNotEmpty,
                  ),
                ],
              ),
            if (approvals > 0 && !searching && !focus) ...[
              const SizedBox(height: 12),
              TileCard(
                icon: Iconsax.task_square,
                iconColor: Accents.violet,
                title: '$approvals ${tr('approvals waiting')}',
                subtitle: tr(
                  'Fuel requests, delay explanations and handover invites',
                ),
                trailing: const Icon(Iconsax.arrow_right_3, size: 18),
                onTap: () => Navigator.of(
                  context,
                ).push(MaterialPageRoute(builder: (_) => const ApprovalsTab())),
              ).animateIn(i++),
            ],
            if (!searching && !focus) ...[
              const SizedBox(height: 12),
              TileCard(
                icon: Iconsax.chart_2,
                iconColor: Accents.blue,
                title: tr('My fleet insights'),
                subtitle: tr(
                  'Mileage, fuel, cost, fines and driver scorecards',
                ),
                trailing: const Icon(Iconsax.arrow_right_3, size: 18),
                onTap: () => Navigator.of(context).push(
                  MaterialPageRoute(builder: (_) => const TcInsightsScreen()),
                ),
              ).animateIn(i++),
              const SizedBox(height: 12),
              TileCard(
                icon: Iconsax.shield_tick,
                iconColor: Accents.violet,
                title: tr('Fleet compliance'),
                subtitle: tr(
                  'Documents on your trucks, trip closeouts and dispatch checks',
                ),
                trailing: const Icon(Iconsax.arrow_right_3, size: 18),
                onTap: () => openMyCompliance(context),
              ).animateIn(i++),
            ],
            if (cargo && !searching && !focus) ...[
              const SizedBox(height: 12),
              TileCard(
                icon: Iconsax.box,
                iconColor: Accents.teal,
                title: tr('Cargo loading & offloading'),
                subtitle: tr(
                  'Shipments waiting at loading and offloading sites',
                ),
                trailing: const Icon(Iconsax.arrow_right_3, size: 18),
                onTap: () => Navigator.of(
                  context,
                ).push(MaterialPageRoute(builder: (_) => const CargoScreen())),
              ).animateIn(i++),
            ],
            if (!focus && (unlogged.isNotEmpty || records.isNotEmpty)) ...[
              SectionHeader(
                tr('Overstays'),
                count: unlogged.length + records.length,
              ),
              for (final d in unlogged)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: TileCard(
                    icon: Iconsax.timer_1,
                    iconColor: d.obj('overstay')?.str('status') == 'OVERSTAY'
                        ? Accents.red
                        : Accents.amber,
                    title:
                        '${d.str('truck') ?? ''} · ${d.str('tripNumber') ?? ''}',
                    subtitle:
                        '${tr.code(d.obj('overstay')?.str('status'))} · ${d.str('route') ?? ''}'
                        '${d.obj('overstay')?.number('daysOverstay') != null ? ' · ${fmtNum(d.obj('overstay')!.number('daysOverstay'))} ${tr('days over')}' : ''}',
                    footer: Align(
                      alignment: Alignment.centerRight,
                      child: FilledButton.tonal(
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(0, 40),
                        ),
                        onPressed: () => logOverstay(
                          context,
                          ref,
                          vehicleId: d.str('vehicleId')!,
                          tripId: d.str('tripId'),
                          truck: d.str('truck'),
                        ),
                        child: Text(tr('Log reason')),
                      ),
                    ),
                  ).animateIn(i++),
                ),
              for (final r in records)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: TileCard(
                    icon: Iconsax.clock,
                    iconColor: Accents.slate,
                    title:
                        '${r.str('truck') ?? ''} · ${tr.code(r.str('category'))}',
                    subtitle: [
                      r.str('reason'),
                      r.str('location'),
                      '${tr('since')} ${fmtAgo(r.date('startedAt'))}',
                    ].whereType<String>().join(' · '),
                    footer: Align(
                      alignment: Alignment.centerRight,
                      child: FilledButton.tonal(
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(0, 40),
                        ),
                        onPressed: () => resolveOverstay(context, ref, r),
                        child: Text(tr('Resolve')),
                      ),
                    ),
                  ).animateIn(i++),
                ),
            ],
            if (!focus && loading.isNotEmpty) ...[
              SectionHeader(tr('At loading'), count: loading.length),
              for (final row in loading)
                rowCard(
                  row,
                  color: Accents.blue,
                  action: tr('Record loaded tonnes'),
                  extra: tr.code(row.obj('trip')!.str('status')),
                  onAction: () async {
                    if (await runOnBehalfStage(
                      context,
                      ref,
                      stageTripOf(row.obj('trip')!),
                      journeyStages[stageIndexOf('LOADED')],
                    ))
                      ref.invalidate(myFleetProvider);
                  },
                ),
            ],
            if (!focus && offloading.isNotEmpty) ...[
              SectionHeader(tr('At offloading'), count: offloading.length),
              for (final row in offloading)
                rowCard(
                  row,
                  color: Accents.teal,
                  action: tr('Record offloading'),
                  extra: tr.code(row.obj('trip')!.str('status')),
                  onAction: () async {
                    final stage = row.obj('trip')!.str('status') == 'OFFLOADING'
                        ? 'DELIVERY_COMPLETED'
                        : 'OFFLOADING';
                    if (await runOnBehalfStage(
                      context,
                      ref,
                      stageTripOf(row.obj('trip')!),
                      journeyStages[stageIndexOf(stage)],
                    ))
                      ref.invalidate(myFleetProvider);
                  },
                ),
            ],
            if (!focus && toClose.isNotEmpty) ...[
              SectionHeader(tr('Ready to close'), count: toClose.length),
              for (final row in toClose)
                rowCard(
                  row,
                  color: Accents.green,
                  action: tr('Close trip'),
                  extra: tr.code(row.obj('trip')!.str('status')),
                  onAction: () => canCloseForDriver(session)
                      ? closeTripForDriver(context, ref, row.obj('trip')!)
                      : endTrip(context, ref, row.obj('trip')!),
                ),
            ],
            // Trip closed, truck held until its condition check is done.
            if (!focus && shownChecklists.isNotEmpty) ...[
              SectionHeader(tr('Post-trip checklist'), count: shownChecklists.length),
              for (final c in shownChecklists) PendingChecklistTile(inspection: c),
            ],
            if (refuel.isNotEmpty) ...[
              SectionHeader(tr('Needs a refuel plan'), count: refuel.length),
              for (final row in refuel)
                rowCard(
                  row,
                  color: Accents.amber,
                  action: tr('Plan'),
                  extra:
                      (row
                                  .obj('trip')!
                                  .obj('fuel')
                                  ?.number('allocatedLitres') ??
                              0) >
                          0
                      ? '${fmtNum(row.obj('trip')!.obj('fuel')!.number('allocatedLitres'), decimals: 0)} L'
                      : tr('no fuel allocated'),
                  onAction: () => Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) => RefuelPlanScreen(trip: row.obj('trip')!),
                    ),
                  ),
                ),
            ],
            if (otherTrucks.isNotEmpty) ...[
              SectionHeader(tr('Other trucks'), count: otherTrucks.length),
              for (final row in otherTrucks)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: TruckCard(row: row).animateIn(i++),
                ),
            ],
            if (searching &&
                shownChecklists.isEmpty &&
                unlogged.isEmpty &&
                records.isEmpty &&
                refuel.isEmpty &&
                toClose.isEmpty &&
                loading.isEmpty &&
                offloading.isEmpty &&
                otherTrucks.isEmpty)
              EmptyView(title: tr('No trucks match'), icon: Iconsax.truck),
            if (!searching &&
                approvals == 0 &&
                checklists.isEmpty &&
                unlogged.isEmpty &&
                records.isEmpty &&
                refuel.isEmpty &&
                toClose.isEmpty &&
                loading.isEmpty &&
                offloading.isEmpty)
              EmptyView(
                title: tr('All clear'),
                subtitle: tr('Nothing needs you right now.'),
                icon: Iconsax.like_1,
              ),
          ];

          return ListView(
            padding: const EdgeInsets.only(bottom: 120),
            children: [
              AuroraHero(
                caption: DateFormat(
                  'EEEE d MMMM',
                  tr.lang == 'sw' ? 'sw' : 'en',
                ).format(DateTime.now()),
                title: tr('Tasks'),
                trailing: const AlertsBell(onHero: true),
                overlap: SearchField(
                  key: const ValueKey('tasks-search'),
                  hint: tr('Truck, route, trip, driver'),
                  onChanged: (v) => setState(() => _query = v.trim()),
                ),
                // Spotlight: the refuel backlog when there is one, otherwise
                // everything waiting on the coordinator.
                kicker: allRefuel.isNotEmpty ? tr('Needs a refuel plan') : null,
                stat: allRefuel.isNotEmpty ? allRefuel.length : attention,
                statLabel: allRefuel.isNotEmpty
                    ? tr('trucks have no fuel allocated')
                    : attention == 0
                    ? tr('All clear for now')
                    : tr('tasks need your attention'),
                progress: allRefuel.isNotEmpty && withTrip.isNotEmpty
                    ? allRefuel.length / withTrip.length
                    : null,
                actionLabel: allRefuel.isEmpty
                    ? null
                    : (focus ? tr('Show all tasks') : tr('Plan refuels')),
                onAction: allRefuel.isEmpty
                    ? null
                    : () => setState(() => _refuelOnly = !_refuelOnly),
              ),
              for (final w in content)
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  child: w,
                ),
            ],
          );
        },
      ),
    );
  }
}

/// Badge for the Tasks tab: approvals plus overstays not yet logged.
final tcTasksCountProvider = Provider.autoDispose<int>((ref) {
  final overstay = ref.watch(overstayRecordsProvider).value;
  final detected = overstay?.list('detected').length ?? 0;
  return ref.watch(approvalsCountProvider) + detected;
});

/// A trip waiting on the coordinator: black plate, trip and driver, the
/// route when known, and the one action that moves it forward (a small
/// accent pill when the label is short, a full-width one otherwise).
class _TripTaskCard extends ConsumerWidget {
  const _TripTaskCard({
    required this.row,
    required this.color,
    required this.action,
    required this.onAction,
    this.tag,
  });
  final Json row;
  final Color color;
  final String action;
  final VoidCallback onAction;
  final String? tag;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final trip = row.obj('trip')!;
    final muted = TextStyle(
      fontSize: 12.5,
      fontWeight: FontWeight.w600,
      color: scheme.onSurfaceVariant,
    );
    final short = action.length <= 12;
    final origin = trip.str('origin');
    final destination = trip.str('destination');
    final pill = Semantics(
      button: true,
      child: Pressable(
        onTap: onAction,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 11),
          decoration: BoxDecoration(
            color: BrandColors.of(context).accent,
            borderRadius: BorderRadius.circular(999),
          ),
          child: Text(
            action,
            style: const TextStyle(
              color: AppTheme.ink,
              fontWeight: FontWeight.w800,
              fontSize: 13.5,
            ),
          ),
        ),
      ),
    );
    return Pressable(
      onTap: () => Navigator.of(context)
          .push(MaterialPageRoute(builder: (_) => TruckDetailScreen(row: row))),
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: cardDecoration(context),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                PlateChip(row.obj('vehicle')?.str('registrationNumber') ?? '—'),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        trip.str('number') ?? '',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w800,
                          color: scheme.onSurface,
                        ),
                      ),
                      if (trip.str('clientName') != null)
                        Text(
                          '${tr('Client')}: ${trip.str('clientName')}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: muted,
                        ),
                      if (row.obj('driver')?.str('displayName') != null)
                        Text(
                          row.obj('driver')!.str('displayName')!,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: muted,
                        ),
                      if (tag != null)
                        Text(
                          tag!,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w800,
                            color: deepen(color, .06),
                          ),
                        ),
                    ],
                  ),
                ),
                if (short) ...[const SizedBox(width: 8), pill],
              ],
            ),
            if (origin != null || destination != null) ...[
              const SizedBox(height: 10),
              Row(
                children: [
                  const SizedBox(width: 4),
                  Container(
                    width: 8,
                    height: 8,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      border: Border.all(color: scheme.onSurface, width: 2),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      origin ?? '—',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: muted,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: CustomPaint(
                      size: const Size.fromHeight(2),
                      painter: _DashPainter(
                        scheme.onSurface.withValues(alpha: .25),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      destination ?? '—',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      textAlign: TextAlign.end,
                      style: muted,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Container(
                    width: 8,
                    height: 8,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: scheme.onSurface,
                    ),
                  ),
                  const SizedBox(width: 4),
                ],
              ),
            ],
            if (!short) ...[
              const SizedBox(height: 10),
              GradientButton(label: action, onPressed: onAction, height: 46),
            ],
          ],
        ),
      ),
    );
  }
}

class _DashPainter extends CustomPainter {
  const _DashPainter(this.color);
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..strokeWidth = 2
      ..strokeCap = StrokeCap.round;
    for (double x = 0; x < size.width; x += 10) {
      canvas.drawLine(
        Offset(x, size.height / 2),
        Offset((x + 5).clamp(0, size.width), size.height / 2),
        paint,
      );
    }
  }

  @override
  bool shouldRepaint(_DashPainter old) => old.color != color;
}
