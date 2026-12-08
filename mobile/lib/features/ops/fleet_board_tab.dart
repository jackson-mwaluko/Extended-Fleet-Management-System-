import 'duty_dashboards.dart';
import '../../widgets/trip_route.dart';
import 'bulk_route_charges.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../../core/session.dart';
import '../admin/drivers_screen.dart';
import '../cargo/cargo_screen.dart';
import 'fleet_status_board.dart';
import 'handover_screen.dart';
import 'ops_data.dart';
import 'truck_detail_screen.dart';
import '../cargo/cargo_allocate_screen.dart';
import 'trips_screens.dart';
import '../common/sync_status.dart';

enum _BoardFilter { all, onTrip, idle, attention, handover, held, noDriver }

/// A truck covered for another coordinator (an accepted handover).
bool isHandoverIn(Json row) =>
    row.obj('responsibility')?.str('type') == 'HANDOVER_IN';

/// Colour that marks handed-over trucks everywhere on the board.
const handoverColor = Accents.violet;

/// Live truck board (GET /fleet/my-fleet). Home tab for coordinators, and the
/// "Fleet" tab for managers.
class FleetBoardTab extends ConsumerStatefulWidget {
  const FleetBoardTab({super.key, this.showGreeting = true});
  final bool showGreeting;

  @override
  ConsumerState<FleetBoardTab> createState() => _FleetBoardTabState();
}

class _FleetBoardTabState extends ConsumerState<FleetBoardTab> {
  _BoardFilter _filter = _BoardFilter.all;
  String _query = '';

  bool _matches(Json row) {
    final trip = row.obj('trip');
    final readiness = row.obj('readiness');
    final ok = switch (_filter) {
      _BoardFilter.all => true,
      _BoardFilter.onTrip => trip != null,
      _BoardFilter.idle => trip == null,
      _BoardFilter.attention => rowNeedsAttention(row),
      _BoardFilter.handover => isHandoverIn(row),
      // Parked and blocked — the same "not ready" as the status board.
      _BoardFilter.held => trip == null && readiness != null && readiness['eligible'] == false,
      _BoardFilter.noDriver => row.obj('driver') == null,
    };
    if (!ok) return false;
    if (_query.isEmpty) return true;
    final q = _query.toLowerCase();
    return [
      row.obj('vehicle')?.str('registrationNumber'),
      row.obj('trailer')?.str('registrationNumber'),
      row.obj('driver')?.str('displayName'),
      row.obj('responsibility')?.str('sourceCoordinatorName'),
      trip?.str('number'),
      trip?.str('destination'),
      trip?.str('clientName'),
    ].whereType<String>().any((s) => s.toLowerCase().contains(q));
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    // The coordinator's home gets the full Aurora header; the managers'
    // "Fleet" tab keeps a plain top bar.
    final hero = widget.showGreeting;
    final shortcuts = <(IconData, String, Widget Function())>[
      // Planned route charges for many trucks at once (weighbridges, tolls, borders).
      if (canPostBulkCharges(session))
        (Iconsax.receipt_2, tr('Route charges'), () => const BulkRouteChargesScreen()),
      if (session.can('fleet.handover.view'))
        (Iconsax.convert_card, tr('Handovers'), () => const HandoverScreen()),
      if (session.can('fleet.driver.view') &&
          session.role != 'TRANSPORT_COORDINATOR')
        (Iconsax.driving, tr('Drivers'), () => const DriversScreen()),
      if (canSeeFleetRegister(session))
        (Iconsax.box, tr('Fleet Register'), () => const FleetRegisterScreen()),
      if (canSeeDriverPoolBoard(session))
        (Iconsax.people, tr('Driver Pool'), () => const DriverPoolScreen()),
      if (session.canAny([
        'fleet.cargo.loading.all',
        'fleet.cargo.offloading.all',
      ]))
        (Iconsax.box, tr('Cargo'), () => const CargoScreen()),
    ];
    void open(Widget Function() screen) =>
        Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen()));
    final search = SearchField(
      key: const ValueKey('fleet-search'),
      hint: tr('Search truck, driver, trip…'),
      onChanged: (v) => setState(() => _query = v.trim()),
    );
    final canStart = session.can('fleet.trip.create') || canAllocateCargo(session);
    return Scaffold(
      // A coordinator starts trips on their own trucks from here (they have no Trips tab).
      floatingActionButton: canStart && session.role == 'TRANSPORT_COORDINATOR'
          ? Padding(
              padding: const EdgeInsets.only(bottom: 84),
              child: FloatingActionButton.extended(onPressed: () => startNewTrip(context, ref), icon: const Icon(Iconsax.add), label: Text(tr('New trip'))),
            )
          : null,
      appBar: hero
          ? null
          : AppBar(
              title: Text(tr('My Fleet')),
              actions: [
                for (final (icon, tooltip, screen) in shortcuts)
                  IconButton(
                    tooltip: tooltip,
                    onPressed: () => open(screen),
                    icon: Icon(icon),
                  ),
                const AlertsBell(),
              ],
            ),
      body: AsyncBody<Json>(
        immersive: hero,
        value: ref.watch(myFleetProvider),
        resource: myFleetResource,
        provider: myFleetProvider,
        onRefresh: () {
          ref.invalidate(fleetStatusProvider);
          return ref.refresh(myFleetProvider.future);
        },
        builder: (fleet) {
          final rows = fleet.list('rows');
          final summary = fleet.obj('summary') ?? const {};
          final counts = {
            _BoardFilter.all: rows.length,
            _BoardFilter.onTrip: rows
                .where((r) => r.obj('trip') != null)
                .length,
            _BoardFilter.idle: rows.where((r) => r.obj('trip') == null).length,
            _BoardFilter.attention: rows.where(rowNeedsAttention).length,
            _BoardFilter.handover: rows.where(isHandoverIn).length,
            _BoardFilter.held: rows
                .where((r) => r.obj('trip') == null && r.obj('readiness')?['eligible'] == false)
                .length,
            _BoardFilter.noDriver: rows
                .where((r) => r.obj('driver') == null)
                .length,
          };
          final visible = rows.where(_matches).toList();
          void show(_BoardFilter f) => setState(() => _filter = f);

          final content = <Widget>[
            if (hero) ...[
              // Same on trip / ready / not ready numbers as the web TC dashboard.
              const FleetStatusBoard(showCompanies: false),
              const SizedBox(height: 12),
              KpiGrid(
                children: [
                  KpiTile(
                    label: tr('Fuel used'),
                    value: summary.number('fuelUsedLitres'),
                    suffix: ' L',
                    icon: Iconsax.gas_station,
                    color: Accents.amber,
                    caption: summary.number('fuelAllocatedLitres') == null
                        ? null
                        : '${tr('of')} ${fmtNum(summary.number('fuelAllocatedLitres'), decimals: 0)} L',
                  ),
                  KpiTile(
                    label: tr('Completed trips'),
                    value: summary.number('completedTrips'),
                    icon: Iconsax.flag,
                    color: Accents.blue,
                  ),
                ],
              ),
            ] else ...[
              search,
              // Managers' Fleet tab: one summary line; the full board is on their home.
              const FleetStatusBoard(compact: true),
            ],
            SectionHeader(tr('Trucks'), count: visible.length),
            FilterPills<_BoardFilter>(
              // Show the Handover pill only when this coordinator is covering trucks.
              options: [
                for (final f in _BoardFilter.values)
                  if (f != _BoardFilter.handover ||
                      counts[f]! > 0 ||
                      _filter == f)
                    f,
              ],
              value: _filter,
              counts: counts,
              label: (f) => tr(switch (f) {
                _BoardFilter.all => 'All',
                _BoardFilter.onTrip => 'On trip',
                _BoardFilter.idle => 'Idle',
                _BoardFilter.attention => 'Attention',
                _BoardFilter.handover => 'Handover',
                _BoardFilter.held => 'Not ready',
                _BoardFilter.noDriver => 'No driver',
              }),
              onChanged: show,
            ),
            const SizedBox(height: 14),
            if (visible.isEmpty)
              EmptyView(title: tr('No trucks match'), icon: Iconsax.truck),
            for (var i = 0; i < visible.length; i++)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: TruckCard(row: visible[i]).animateIn(i),
              ),
          ];
          if (!hero)
            return ListView(
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 120),
              children: content,
            );
          return AuroraListView(
            children: [
              GreetingHero(
                page: tr('My Fleet'),
                actions: [
                  for (final (icon, tooltip, screen) in shortcuts)
                    HeroAction(
                      icon: icon,
                      tooltip: tooltip,
                      onPressed: () => open(screen),
                    ),
                  const AlertsBell(onHero: true),
                ],
                stat: rows.length,
                statLabel: tr('trucks in your fleet'),
                bottom: Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    HeroStat(
                      icon: Iconsax.routing,
                      text:
                          '${summary.number('activeTrips')?.round() ?? counts[_BoardFilter.onTrip]} ${tr('on trip')}',
                    ),
                    HeroStat(
                      icon: Iconsax.danger,
                      text:
                          '${counts[_BoardFilter.attention]} ${tr('need attention')}',
                    ),
                    if (counts[_BoardFilter.handover]! > 0)
                      HeroStat(
                        icon: Iconsax.convert_card,
                        text:
                            '${counts[_BoardFilter.handover]} ${tr('from handover')}',
                      ),
                  ],
                ),
                overlap: search,
              ),
              ...content,
            ],
          );
        },
      ),
    );
  }
}

class TruckCard extends ConsumerWidget {
  const TruckCard({super.key, required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final vehicle = row.obj('vehicle') ?? const {};
    final trip = row.obj('trip');
    final driver = row.obj('driver');
    final readiness = row.obj('readiness');
    final attention = rowNeedsAttention(row);
    final score = readiness?.number('score');
    final scoreColor = score == null
        ? scheme.outline
        : (score >= 80
              ? Accents.green
              : (score >= 50 ? Accents.amber : Accents.red));
    final seen = row.obj('currentLocation');
    final fuel = trip?.obj('fuel');

    final brand = BrandColors.of(context);
    final dark = scheme.brightness == Brightness.dark;
    final handover = isHandoverIn(row);
    final responsibility = row.obj('responsibility');
    final handoverEnd = responsibility?.date('endDate');
    // Rail colour: violet for a handed-over truck, amber when something needs
    // attention, brand when on a trip, grey when idle.
    final rail = handover
        ? handoverColor
        : attention
        ? Accents.amber
        : (trip != null ? brand.primary : scheme.outlineVariant);
    final badge = handover
        ? LinearGradient(
            colors: [handoverColor, deepen(handoverColor, .16)],
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
          )
        : LinearGradient(colors: [brand.card, brand.card]);

    return Pressable(
      onTap: () => Navigator.of(context)
          .push(MaterialPageRoute(builder: (_) => TruckDetailScreen(row: row))),
      child: Container(
        decoration:
            cardDecoration(
              context,
              tint: handover
                  ? handoverColor
                  : attention
                  ? Accents.amber
                  : null,
              borderColor: handover
                  ? handoverColor.withValues(alpha: .35)
                  : attention
                  ? Accents.amber.withValues(alpha: .28)
                  : null,
            ).copyWith(
              color: handover
                  ? Color.alphaBlend(
                      handoverColor.withValues(alpha: dark ? .08 : .03),
                      dark ? scheme.surfaceContainer : scheme.surface,
                    )
                  : null,
            ),
        clipBehavior: Clip.antiAlias,
        child: Stack(
          children: [
            Positioned(
              left: 0,
              top: 0,
              bottom: 0,
              width: 4,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    colors: [rail, rail.withValues(alpha: .35)],
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                  ),
                ),
              ),
            ),
            if (attention)
              Positioned(
                right: -40,
                top: -40,
                child: Container(
                  width: 140,
                  height: 140,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    gradient: RadialGradient(
                      colors: [
                        Accents.amber.withValues(alpha: dark ? .14 : .10),
                        Accents.amber.withValues(alpha: 0),
                      ],
                    ),
                  ),
                ),
              ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 14, 14, 14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (handover) ...[
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 7,
                      ),
                      decoration: BoxDecoration(
                        gradient: LinearGradient(
                          colors: [
                            handoverColor.withValues(alpha: dark ? .28 : .14),
                            handoverColor.withValues(alpha: dark ? .10 : .04),
                          ],
                        ),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Row(
                        children: [
                          const Icon(
                            Iconsax.convert_card,
                            size: 15,
                            color: handoverColor,
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text.rich(
                              TextSpan(
                                children: [
                                  TextSpan(text: '${tr('Covering for')} '),
                                  TextSpan(
                                    text:
                                        responsibility?.str(
                                          'sourceCoordinatorName',
                                        ) ??
                                        tr('another coordinator'),
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w800,
                                    ),
                                  ),
                                ],
                              ),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: dark
                                    ? const Color(0xFFC4B5FD)
                                    : deepen(handoverColor, .1),
                              ),
                            ),
                          ),
                          if (handoverEnd != null) ...[
                            const SizedBox(width: 8),
                            Text(
                              '${tr('until')} ${DateFormat('d MMM').format(handoverEnd.toLocal())}',
                              style: TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w800,
                                color: dark
                                    ? const Color(0xFFC4B5FD)
                                    : deepen(handoverColor, .1),
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                    const SizedBox(height: 12),
                  ],
                  Row(
                    children: [
                      Hero(
                        tag: 'truck-${vehicle.str('id')}',
                        child: Container(
                          width: 48,
                          height: 48,
                          decoration: BoxDecoration(
                            gradient: badge,
                            borderRadius: BorderRadius.circular(16),
                            boxShadow: dark || !handover
                                ? null
                                : [
                                    BoxShadow(
                                      color: handoverColor.withValues(
                                        alpha: .30,
                                      ),
                                      blurRadius: 12,
                                      offset: const Offset(0, 5),
                                    ),
                                  ],
                          ),
                          child: Icon(
                            handover ? Iconsax.truck_fast : Iconsax.truck,
                            color: handover ? Colors.white : brand.onCard,
                          ),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            PlateChip(vehicle.str('registrationNumber') ?? '—'),
                            const SizedBox(height: 5),
                            Text(
                              [
                                driver?.str('displayName') ?? tr('No driver'),
                                row.obj('trailer')?.str('registrationNumber'),
                              ].whereType<String>().join(' · '),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                color: scheme.onSurfaceVariant,
                                fontSize: 12.5,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      SizedBox(
                        width: 46,
                        height: 46,
                        child: Stack(
                          alignment: Alignment.center,
                          children: [
                            TweenAnimationBuilder<double>(
                              tween: Tween(begin: 0, end: (score ?? 0) / 100),
                              duration: const Duration(milliseconds: 1100),
                              curve: Curves.easeOutCubic,
                              builder: (_, v, _) => SizedBox.expand(
                                child: CircularProgressIndicator(
                                  value: v,
                                  strokeWidth: 4.5,
                                  strokeCap: StrokeCap.round,
                                  color: scoreColor,
                                  backgroundColor: scoreColor.withValues(
                                    alpha: .13,
                                  ),
                                ),
                              ),
                            ),
                            Text(
                              score == null ? '—' : '${score.round()}',
                              style: TextStyle(
                                fontWeight: FontWeight.w800,
                                fontSize: 12.5,
                                color: scoreColor,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Container(
                    padding: const EdgeInsets.fromLTRB(10, 8, 8, 8),
                    decoration: BoxDecoration(
                      color: trip != null
                          ? brand.primary.withValues(alpha: dark ? .12 : .05)
                          : scheme.surfaceContainerHighest.withValues(
                              alpha: dark ? .35 : .45,
                            ),
                      borderRadius: BorderRadius.circular(14),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (trip != null) ...[
                          Row(
                            children: [
                              Icon(
                                Iconsax.routing_2,
                                size: 16,
                                color: scheme.primary,
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      trip.str('number') ?? '',
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                        fontWeight: FontWeight.w800,
                                        fontSize: 13,
                                      ),
                                    ),
                                    Text(
                                      '${tripFrom(trip) ?? '—'} → ${tripTo(trip) ?? '—'}${tripDistanceKm(trip) != null ? ' · ${fmtNum(tripDistanceKm(trip), decimals: 0)} km' : ''}',
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: TextStyle(
                                        fontSize: 12,
                                        color: scheme.onSurfaceVariant,
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              StatusChip(trip.str('status')),
                            ],
                          ),
                          if (trip.str('clientName') != null) ...[
                            const SizedBox(height: 7),
                            Row(
                              children: [
                                const Icon(
                                  Iconsax.briefcase,
                                  size: 14,
                                  color: Accents.blue,
                                ),
                                const SizedBox(width: 6),
                                Expanded(
                                  child: Text(
                                    '${tr('Client')}: ${trip.str('clientName')}',
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w700,
                                      color: scheme.onSurfaceVariant,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ],
                          if (fuel?.number('allocatedLitres') != null &&
                              fuel!.number('allocatedLitres')! > 0) ...[
                            const SizedBox(height: 10),
                            Row(
                              children: [
                                const Icon(
                                  Iconsax.gas_station,
                                  size: 14,
                                  color: Accents.amber,
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: ClipRRect(
                                    borderRadius: BorderRadius.circular(6),
                                    child: TweenAnimationBuilder<double>(
                                      tween: Tween(
                                        begin: 0,
                                        end:
                                            ((fuel.number('percentage') ?? 0) /
                                                    100)
                                                .clamp(0, 1)
                                                .toDouble(),
                                      ),
                                      duration: const Duration(
                                        milliseconds: 1100,
                                      ),
                                      curve: Curves.easeOutCubic,
                                      builder: (_, v, _) =>
                                          LinearProgressIndicator(
                                            value: v,
                                            minHeight: 6,
                                            color: Accents.amber,
                                            backgroundColor: Accents.amber
                                                .withValues(alpha: .14),
                                          ),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ] else
                          Row(
                            children: [
                              Icon(
                                Iconsax.pause_circle,
                                size: 16,
                                color: scheme.outline,
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  tr('No active trip'),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    color: scheme.onSurfaceVariant,
                                    fontWeight: FontWeight.w600,
                                    fontSize: 13,
                                  ),
                                ),
                              ),
                              StatusChip(vehicle.str('status')),
                            ],
                          ),
                      ],
                    ),
                  ),
                  if (seen != null || attention) ...[
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        if (seen != null) ...[
                          Icon(
                            Iconsax.location,
                            size: 14,
                            color: scheme.outline,
                          ),
                          const SizedBox(width: 4),
                          Expanded(
                            child: Text(
                              '${seen.str('label') ?? tr('GPS')} · ${fmtAgo(seen.date('at'))}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 12,
                                color: scheme.onSurfaceVariant,
                              ),
                            ),
                          ),
                        ] else
                          const Spacer(),
                        if (attention)
                          Tag(
                            tr('Attention'),
                            color: Accents.amber,
                            icon: Iconsax.danger,
                          ),
                      ],
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
