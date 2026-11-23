import '../../widgets/trip_route.dart';
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../core/resource.dart';
import '../../widgets/common.dart';
import '../../widgets/contact_actions.dart';
import '../../widgets/ui.dart';
import '../chat/chat_data.dart';
import '../chat/chat_screen.dart';
import '../driver/journey.dart';
import '../driver/journey_actions.dart';
import '../driver/trip_timeline_screen.dart';
import '../issues/report_issue_screen.dart';
import 'allocation.dart';
import 'tc_tools.dart';
import 'ops_data.dart';
import 'tc_extras.dart';
import 'fleet_status_board.dart';
import 'trips_screens.dart';
import 'truck_report.dart';
import 'fleet_documents.dart';
import 'bookings.dart';

/// One truck from the fleet board: driver, live trip progress, readiness
/// blockers, fuel and location. Coordinators can record journey stages the
/// driver phoned in.
class TruckDetailScreen extends ConsumerWidget {
  const TruckDetailScreen({super.key, required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final scheme = Theme.of(context).colorScheme;
    final vehicle = row.obj('vehicle') ?? const {};
    final driver = row.obj('driver');
    final trip = row.obj('trip');
    final readiness = row.obj('readiness');
    final location = row.obj('currentLocation');
    final operational = row.obj('responsibility')?['operational'] != false;
    final canOnBehalf = operational && session.canAny(['fleet.tc.trip.update_on_behalf', 'fleet.trip.update']);
    final issues = [...?readiness?.list('blockers'), ...?readiness?.list('warnings')];
    var i = 0;

    // my-fleet rows flatten milestones onto the trip; adapt for the stage logic.
    final stageTrip = trip == null
        ? null
        : <String, dynamic>{...trip, 'milestones': {'borderExitAt': trip['borderExitAt'], 'offloadingEndAt': trip['offloadEndAt']}};
    final current = currentStageIndex(stageTrip);

    return Scaffold(
      appBar: AppBar(title: Text(vehicle.str('registrationNumber') ?? ''), actions: [
        if (canPrintTruckReport(session) && vehicle.str('id') != null)
          TruckReportButton(vehicleId: vehicle.str('id')!, registration: vehicle.str('registrationNumber') ?? 'truck'),
      ]),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
        HeroHeader(
          subtitle: [vehicle.str('make'), vehicle.str('model')].whereType<String>().join(' '),
          title: vehicle.str('registrationNumber') ?? '—',
          trailing: Hero(
            tag: 'truck-${vehicle.str('id')}',
            child: Container(
              width: 52,
              height: 52,
              decoration: BoxDecoration(color: Colors.white.withValues(alpha: .18), borderRadius: BorderRadius.circular(16)),
              child: const Icon(Iconsax.truck, color: Colors.white, size: 26),
            ),
          ),
          bottom: Wrap(spacing: 8, runSpacing: 8, children: [
            HeroStat(icon: Iconsax.speedometer, text: '${fmtNum(vehicle.number('currentOdometer'), decimals: 0)} km'),
            HeroStat(icon: Iconsax.shield_tick, text: '${tr('Readiness')} ${readiness?.number('score')?.round() ?? '—'}'),
            if (row.obj('trailer') != null) HeroStat(icon: Iconsax.box, text: row.obj('trailer')!.str('registrationNumber') ?? ''),
            if (row.obj('responsibility')?.str('type') == 'HANDOVER_IN') HeroStat(icon: Iconsax.convert_card, text: tr('Handover')),
          ]),
        ),
        const SizedBox(height: 14),
        if (driver != null)
          TileCard(
            icon: Iconsax.user,
            title: driver.str('displayName') ?? '—',
            subtitle: [driver.str('phone'), driver.str('licenceNumber')].whereType<String>().join(' · '),
            trailing: Row(mainAxisSize: MainAxisSize.min, children: [
              ContactButtons(
                name: driver.str('displayName') ?? '',
                phone: driver.str('phone'),
                role: tr('Driver'),
                onMessage: driver.str('id') == null || !session.can('fleet.myfleet.view')
                    ? null
                    : () => openChatVia(context, ref, () => openDriverThread(ref.read(apiProvider), driver.str('id')!)),
              ),
              if (session.can('fleet.driver.password.reset') && operational)
                IconButton(tooltip: tr('Reset password'), onPressed: () => resetDriverPassword(context, ref, driver), icon: const Icon(Iconsax.key, size: 20)),
            ]),
          ).animateIn(i++)
        else
          AlertStrip(message: tr('No driver assigned to this truck.'), tone: AlertTone.warning).animateIn(i++),
        const SizedBox(height: 10),
        AllocationPanel(row: row).animateIn(i++),
        // A parked truck can be put on a waiting trip (or start a new one) — same sheet as the dashboard.
        if (trip == null && operational && vehicle.str('id') != null && session.canAny(['fleet.trip.update', 'fleet.trip.create'])) ...[
          const SizedBox(height: 10),
          FilledButton.icon(
            onPressed: () => showAllocateSheet(context, {
              'id': vehicle.str('id'),
              'registrationNumber': vehicle.str('registrationNumber'),
              if (driver?.str('id') != null) 'driver': {'id': driver!.str('id'), 'name': driver.str('displayName')},
              if (row.obj('trailer')?.str('id') != null) 'trailer': {'id': row.obj('trailer')!.str('id'), 'registrationNumber': row.obj('trailer')!.str('registrationNumber')},
            }),
            icon: const Icon(Iconsax.routing_2, size: 18),
            label: Text(tr('Allocate to a trip')),
          ).animateIn(i++),
          if (readiness != null && readiness['eligible'] == false)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(tr('This truck is not ready yet — fix the readiness items below first.'), style: TextStyle(fontSize: 12, color: scheme.error)),
            ),
        ],
        const SizedBox(height: 10),
        OutlinedButton.icon(
          onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ReportIssueScreen(initialArea: 'WORKSHOP', vehicleId: vehicle.str('id')))),
          icon: const Icon(Iconsax.message_add_1, size: 18),
          label: Text(tr('Report issue for this truck')),
        ).animateIn(i++),
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: [
          if (trip?.str('id') != null && session.can('fleet.trip.view'))
            OutlinedButton.icon(onPressed: () => openTrip(context, trip!.str('id')!), icon: const Icon(Iconsax.routing, size: 18), label: Text(tr('Trip details'))),
          if (vehicle.str('id') != null && session.canAny(['fleet.myfleet.view', 'fleet.report.view']))
            OutlinedButton.icon(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => TruckHistoryScreen(vehicleId: vehicle.str('id')!, registration: vehicle.str('registrationNumber') ?? ''))),
              icon: const Icon(Iconsax.clock, size: 18),
              label: Text(tr('Truck history')),
            ),
          if (operational && session.can('fleet.vehicle.odometer.update'))
            OutlinedButton.icon(onPressed: () => updateOdometer(context, ref, vehicle), icon: const Icon(Iconsax.speedometer, size: 18), label: Text(tr('Odometer'))),
          if (operational && session.canAny(['fleet.fine.create', 'fleet.fine.manage']))
            OutlinedButton.icon(onPressed: () => showRecordFine(context, ref, vehicleId: vehicle.str('id')), icon: const Icon(Iconsax.judge, size: 18), label: Text(tr('Record fine'))),
        ]).animateIn(i++),
        // Booked for a client: who, from when, and the shipment it became.
        if (vehicle.str('id') != null) BookedTruckBanner(vehicleId: vehicle.str('id')!),
        if (issues.isNotEmpty) ...[
          SectionHeader(tr('Readiness'), count: issues.length),
          for (final issue in issues)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: AlertStrip(
                tone: issue['blocksTrip'] == true || issue.str('level') == 'BLOCKER' ? AlertTone.error : AlertTone.warning,
                message: '${issue.str('title') ?? tr.code(issue.str('code'))}${issue.str('reason') != null ? ' — ${issue.str('reason')}' : ''}',
              ).animateIn(i++),
            ),
        ],
        if (trip == null) ...[
          const SizedBox(height: 10),
          SectionCard(child: EmptyView(title: tr('No active trip'), icon: Iconsax.pause_circle)).animateIn(i++),
        ] else ...[
          SectionHeader(tr('Current trip'), action: tr('Timeline'), onAction: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => TripTimelineScreen(trip: trip)))),
          SectionCard(
            title: trip.str('number') ?? '',
            icon: Iconsax.routing,
            trailing: StatusChip(trip.str('status')),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              TripRoute(trip: trip),
              const SizedBox(height: 12),
              Wrap(spacing: 8, runSpacing: 8, children: [
                if (trip.str('cargoDescription') != null) Tag(trip.str('cargoDescription')!, color: Accents.violet, icon: Iconsax.box),
                if (trip.number('loadedTonnes') != null) Tag('${fmtNum(trip.number('loadedTonnes'), decimals: 2)} t ${tr('loaded')}', color: Accents.teal, icon: Iconsax.weight),
                if (trip.number('tonnageDifference') != null) Tag('Δ ${fmtNum(trip.number('tonnageDifference'), decimals: 2)} t', color: Accents.amber),
                if (trip.date('expectedArrival') != null) Tag('ETA ${fmtDateTime(trip.date('expectedArrival'), lang: tr.lang)}', color: Accents.slate, icon: Iconsax.clock),
              ]),
              const SizedBox(height: 16),
              for (var s = 0; s < journeyStages.length; s++)
                _StageLine(
                  stage: journeyStages[s],
                  done: s <= current,
                  isNext: s == current + 1,
                  last: s == journeyStages.length - 1,
                  onTap: canOnBehalf && s > current && !closedTripStatuses.contains(trip.str('status'))
                      ? () async {
                          if (await runOnBehalfStage(context, ref, stageTrip!, journeyStages[s])) unawaited(reloadAfterChange(ref, myFleetResource, myFleetProvider));
                          if (context.mounted) Navigator.of(context).pop();
                        }
                      : null,
                ),
              if (canOnBehalf) Text(tr('Tap a step to record it on behalf of the driver.'), style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
            ]),
          ).animateIn(i++),
          if (operational && session.canAny(['fleet.fuel.allocate', 'fleet.trip.update', 'fleet.trip.complete', 'fleet.tc.trip.update_on_behalf', 'fleet.trip.cancel'])) ...[
            const SizedBox(height: 12),
            Wrap(spacing: 8, runSpacing: 8, children: [
              if (session.canAny(['fleet.fuel.allocate', 'fleet.trip.update']))
                OutlinedButton.icon(
                  onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => RefuelPlanScreen(trip: trip))),
                  icon: const Icon(Iconsax.gas_station, size: 18),
                  label: Text(tr('Refuel plan')),
                ),
              if (session.role == 'TRANSPORT_COORDINATOR')
                OutlinedButton.icon(
                  onPressed: () => logOverstay(context, ref, vehicleId: vehicle.str('id')!, tripId: trip.str('id'), truck: vehicle.str('registrationNumber')),
                  icon: const Icon(Iconsax.timer_1, size: 18),
                  label: Text(tr('Log overstay')),
                ),
              if (canCloseForDriver(session) && forgottenCloseStatuses.contains(trip.str('status')))
                FilledButton.icon(
                  style: FilledButton.styleFrom(backgroundColor: Accents.green, minimumSize: const Size(0, 48)),
                  onPressed: () async {
                    if (await closeTripForDriver(context, ref, trip) && context.mounted) Navigator.of(context).pop();
                  },
                  icon: const Icon(Iconsax.flag, size: 18),
                  label: Text(tr('Close trip for driver')),
                )
              else if (session.can('fleet.trip.complete') && closableTripStatuses.contains(trip.str('status')))
                FilledButton.icon(
                  style: FilledButton.styleFrom(backgroundColor: Accents.green, minimumSize: const Size(0, 48)),
                  onPressed: () async {
                    if (await endTrip(context, ref, trip) && context.mounted) Navigator.of(context).pop();
                  },
                  icon: const Icon(Iconsax.flag, size: 18),
                  label: Text(tr('End trip')),
                ),
              // Only before the journey starts (up to Loaded).
              if (canCancelTrip(session, trip))
                OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(foregroundColor: scheme.error, side: BorderSide(color: scheme.error.withValues(alpha: .5))),
                  onPressed: () async {
                    if (await cancelTripWithReason(context, ref, trip) && context.mounted) Navigator.of(context).pop();
                  },
                  icon: const Icon(Iconsax.close_circle, size: 18),
                  label: Text(tr('Cancel trip')),
                ),
            ]).animateIn(i++),
          ],
          if (trip.obj('fuel') != null) ...[
            const SizedBox(height: 12),
            _FuelCard(fuel: trip.obj('fuel')!).animateIn(i++),
          ],
        ],
        if (location != null) ...[
          const SizedBox(height: 12),
          TileCard(
            icon: Iconsax.location,
            iconColor: Accents.teal,
            title: location.str('label') ?? '${location.str('gpsLat')}, ${location.str('gpsLng')}',
            subtitle: '${tr('Updated')} ${fmtDateTime(location.date('at'), lang: tr.lang)}',
            trailing: location['gpsLat'] == null ? null : Icon(Iconsax.map, color: scheme.primary),
            onTap: location['gpsLat'] == null
                ? null
                : () => launchUrl(Uri.parse('https://www.google.com/maps/search/?api=1&query=${location['gpsLat']},${location['gpsLng']}'), mode: LaunchMode.externalApplication),
          ).animateIn(i++),
        ],
        // Registration cards: view, and upload / replace with the camera or a PDF.
        if (vehicle.str('id') != null) AssetCardSection(trailer: false, id: vehicle.str('id')!, registration: vehicle.str('registrationNumber') ?? ''),
        if (row.obj('trailer')?.str('id') != null) AssetCardSection(trailer: true, id: row.obj('trailer')!.str('id')!, registration: row.obj('trailer')!.str('registrationNumber') ?? ''),
      ]),
    );
  }
}

class _FuelCard extends ConsumerWidget {
  const _FuelCard({required this.fuel});
  final Json fuel;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final pct = ((fuel.number('percentage') ?? 0) / 100).clamp(0, 1).toDouble();
    return SectionCard(
      title: tr('Fuel'),
      icon: Iconsax.gas_station,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('${fmtNum(fuel.number('usedLitres'), decimals: 0)} / ${fmtNum(fuel.number('allocatedLitres'), decimals: 0)} L', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
        const SizedBox(height: 8),
        ClipRRect(
          borderRadius: BorderRadius.circular(6),
          child: TweenAnimationBuilder<double>(
            tween: Tween(begin: 0, end: pct),
            duration: const Duration(milliseconds: 900),
            builder: (_, v, _) => LinearProgressIndicator(value: v, minHeight: 10, color: Accents.amber, backgroundColor: Accents.amber.withValues(alpha: .12)),
          ),
        ),
        const SizedBox(height: 6),
        Text('${fmtNum(fuel.number('remainingLitres'), decimals: 0)} L ${tr('remaining')}'),
      ]),
    );
  }
}

class _StageLine extends ConsumerWidget {
  const _StageLine({required this.stage, required this.done, required this.isNext, required this.last, this.onTap});
  final JourneyStage stage;
  final bool done;
  final bool isNext;
  final bool last;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final color = done ? Accents.green : (isNext ? scheme.primary : scheme.outline);
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(10),
      child: IntrinsicHeight(
        child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          SizedBox(
            width: 30,
            child: Column(children: [
              AnimatedContainer(
                duration: const Duration(milliseconds: 300),
                width: 24,
                height: 24,
                decoration: BoxDecoration(shape: BoxShape.circle, color: done ? color : Colors.transparent, border: Border.all(color: color, width: 2)),
                child: done ? const Icon(Icons.check, size: 14, color: Colors.white) : null,
              ),
              if (!last) Expanded(child: Container(width: 2, color: done ? color : scheme.outlineVariant)),
            ]),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.only(top: 2, bottom: 14),
              child: Text(tr(stage.label), style: TextStyle(fontWeight: isNext ? FontWeight.w800 : FontWeight.w500, color: done || isNext ? scheme.onSurface : scheme.onSurfaceVariant)),
            ),
          ),
          if (onTap != null) Icon(Iconsax.edit_2, size: 16, color: scheme.outline),
        ]),
      ),
    );
  }
}
