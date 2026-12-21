import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../shell/role_shell.dart';
import '../admin/drivers_screen.dart';
import '../compliance/closeout_screens.dart';
import '../compliance/compliance_data.dart';
import '../compliance/compliance_home_tab.dart';
import '../issues/issues_tab.dart';
import 'fleet_status_board.dart';
import 'approvals_tab.dart';
import 'handover_screen.dart';
import 'logbook_screen.dart';
import 'ops_data.dart';
import 'overstay_screen.dart';
import 'trip_control_centre_screen.dart';
import 'trips_screens.dart';
import 'truck_detail_screen.dart';
import '../common/sync_status.dart';
import 'bookings.dart';
import '../sheq/driver_tests.dart';
import '../fuel/fuel_boards.dart';

/// Transport / Operations Manager home: fleet counts, readiness holds and
/// today's morning brief.
class OpsOverviewTab extends ConsumerWidget {
  const OpsOverviewTab({super.key, this.onOpenApprovals});
  final VoidCallback? onOpenApprovals;

  Future<void> _refresh(WidgetRef ref) async {
    ref.invalidate(controlTowerProvider);
    ref.invalidate(fleetStatusProvider);
    ref.invalidate(morningBriefProvider);
    ref.invalidate(approvalsProvider);
    ref.invalidate(controlCentreProvider);
    ref.invalidate(activeOverstayProvider);
    await ref.refresh(fleetDashboardProvider.future).then((_) {});
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final canSeeTrips = ref.watch(sessionProvider).can('fleet.trip.view');
    void openTrips(TripFilter filter) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => TripsTab(initialFilter: filter)));
    final tower = ref.watch(controlTowerProvider).value;
    final brief = ref.watch(morningBriefProvider).value;
    final pendingApprovals = ref.watch(approvalsCountProvider);
    final centre = ref.watch(controlCentreProvider).value;
    // Truck positions come from live trips (/fleet/status); the stored vehicle
    // and driver status fields that /fleet/dashboard counts are not kept current.
    final fleet = ref.watch(fleetStatusProvider).value;
    final ft = fleet?.obj('totals');
    final driversOnTrip = (fleet?.obj('lists')?.list('onTrip') ?? const <Json>[])
        .map((r) => r.obj('driver')?.str('id')).whereType<String>().toSet().length;
    final overstayCount = (ref.watch(activeOverstayProvider).value ?? const <Json>[])
        .where((r) => const {'OVERSTAY', 'CRITICAL_OVERSTAY'}.contains(r.obj('overstay')?.str('status')))
        .length;
    return Scaffold(
      body: AsyncBody<Json>(
        immersive: true,
        value: ref.watch(fleetDashboardProvider),
        resource: fleetDashboardResource,
        provider: fleetDashboardProvider,
        onRefresh: () => _refresh(ref),
        builder: (dash) {
          final v = dash.obj('vehicles') ?? const {};
          final t = dash.obj('trips') ?? const {};
          final a = dash.obj('alerts') ?? const {};
          final totals = tower?.obj('totals');
          var i = 0;
          return AuroraListView(children: [
            GreetingHero(
              page: tr('Operations'),
              actions: const [FuelHeroAction(), AlertsBell(onHero: true)],
              bottom: Wrap(spacing: 8, runSpacing: 8, children: [
                HeroStat(icon: Iconsax.truck, text: '${fmtNum(ft?.number('fleet') ?? v.number('total'), decimals: 0)} ${tr('trucks')}'),
                if (ft != null) HeroStat(icon: Iconsax.routing, text: '${fmtNum(ft.number('onTrip'), decimals: 0)} ${tr('on trip')}'),
                if (ft != null) HeroStat(icon: Iconsax.tick_circle, text: '${fmtNum(ft.number('ready'), decimals: 0)} ${tr('ready')}'),
                if (totals?.number('compliancePercent') != null) HeroStat(icon: Iconsax.shield_tick, text: '${totals!.number('compliancePercent')!.round()}% ${tr('compliant')}'),
              ]),
            ),
            if (pendingApprovals > 0) ...[
              const SizedBox(height: 14),
              TileCard(
                icon: Iconsax.task_square,
                iconColor: Accents.violet,
                title: '$pendingApprovals ${tr('approvals waiting')}',
                subtitle: tr('Trips, fuel, expenses, fines and delay explanations'),
                trailing: Icon(Iconsax.arrow_right_3, color: Theme.of(context).colorScheme.outline),
                onTap: onOpenApprovals ?? () {
                  if (RoleShell.hasTab(context, (tab) => tab.label == tr('Approvals'))) {
                    RoleShell.goTo(context, tr('Approvals'));
                  } else {
                    Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ApprovalsTab()));
                  }
                },
              ).animateIn(i++),
            ],
            const SizedBox(height: 14),
            _ManagerShortcuts(overstay: overstayCount),
            const FleetStatusBoard(),
            if (centre != null) ...[
              SectionHeader(tr('Control centre')),
              _LaneGrid(cards: centre.list('cards')).animateIn(i++),
              if (centre.list('unassignedTrips').isNotEmpty) ...[
                SectionHeader(tr('Trips waiting for a truck'), count: centre.list('unassignedTrips').length),
                for (final trip in centre.list('unassignedTrips').take(8))
                  Padding(padding: const EdgeInsets.only(bottom: 8), child: TripCard(trip: trip).animateIn(i++)),
              ],
            ],
            SectionHeader(tr('Trips & drivers')),
            KpiGrid(children: [
              KpiTile(label: tr('Delayed trips'), value: t.number('delayed'), icon: Iconsax.timer_1, color: Accents.red, onTap: canSeeTrips ? () => openTrips(TripFilter.delayed) : null),
              KpiTile(label: tr('Offers pending'), value: t.number('offered'), icon: Iconsax.send_2, color: Accents.violet, onTap: canSeeTrips ? () => openTrips(TripFilter.offered) : null),
              KpiTile(
                label: tr('Drivers on trip'),
                value: fleet == null ? null : driversOnTrip,
                icon: Iconsax.user_tick,
                color: Accents.teal,
                caption: tr('On open trips'),
                onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const DriversScreen())),
              ),
              KpiTile(label: tr('Completed trips'), value: t.number('completed'), icon: Iconsax.tick_square, color: Accents.green, onTap: canSeeTrips ? () => openTrips(TripFilter.completed) : null),
            ]),
            if ((a.number('emergenciesNew') ?? 0) > 0 || (a.number('safetyBlocked') ?? 0) > 0 || (a.number('expiringDocs') ?? 0) > 0) ...[
              SectionHeader(tr('Alerts')),
              if ((a.number('emergenciesNew') ?? 0) > 0)
                Padding(padding: const EdgeInsets.only(bottom: 8), child: AlertStrip(tone: AlertTone.error, icon: Iconsax.danger, message: '${a.number('emergenciesNew')!.round()} ${tr('new emergencies')}').animateIn(i++)),
              if ((a.number('safetyBlocked') ?? 0) > 0)
                Padding(padding: const EdgeInsets.only(bottom: 8), child: AlertStrip(tone: AlertTone.warning, icon: Iconsax.shield_cross, message: '${a.number('safetyBlocked')!.round()} ${tr('trucks blocked by safety checks')}').animateIn(i++)),
              if ((a.number('expiringDocs') ?? 0) > 0)
                AlertStrip(tone: AlertTone.warning, icon: Iconsax.document_text, message: '${a.number('expiringDocs')!.round()} ${tr('documents expiring soon')}').animateIn(i++),
            ],
            if (brief != null) ...[
              if (brief.list('deliveriesToday').isNotEmpty) ...[
                SectionHeader(tr('Deliveries today'), count: brief.list('deliveriesToday').length),
                for (final row in brief.list('deliveriesToday').take(10))
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: TileCard(icon: Iconsax.box_tick, iconColor: Accents.green, title: row.str('number') ?? '', subtitle: row.str('route'), trailing: StatusChip(row.str('status'))).animateIn(i++),
                  ),
              ],
              if (brief.list('borderDelays').isNotEmpty) ...[
                SectionHeader(tr('Border delays'), count: brief.list('borderDelays').length),
                for (final row in brief.list('borderDelays').take(10))
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: TileCard(icon: Iconsax.flag, iconColor: Accents.amber, title: row.str('number') ?? '', subtitle: row.str('detail'), trailing: StatusChip(row.str('status'))).animateIn(i++),
                  ),
              ],
              if (brief.list('workshopReleases').isNotEmpty) ...[
                SectionHeader(tr('Awaiting workshop release'), count: brief.list('workshopReleases').length),
                for (final row in brief.list('workshopReleases').take(10))
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: TileCard(
                      icon: Iconsax.setting_2,
                      iconColor: row.flag('safetyCritical') ? Accents.red : Accents.slate,
                      title: row.str('jobNumber') ?? '',
                      subtitle: row.str('detail'),
                      trailing: StatusChip(row.str('status')),
                    ).animateIn(i++),
                  ),
              ],
            ],
          ]);
        },
      ),
    );
  }
}

/// Overstay, issues, handovers, compliance and closeout — work a manager
/// reaches from home now that Trips has taken the Issues tab's place.
class _ManagerShortcuts extends ConsumerWidget {
  const _ManagerShortcuts({required this.overstay});
  final int overstay;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final scheme = Theme.of(context).colorScheme;
    void push(Widget screen) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
    final items = <(String, IconData, Color, VoidCallback, int)>[
      (tr('Overstay'), Iconsax.timer_1, Accents.red, () => push(const OverstayScreen()), overstay),
      if (canSeeTripControlCentre(session.role) && session.canAny(tripControlCentrePermissions)) (tr('Trip control'), Iconsax.shield_search, Accents.amber, () => push(const TripControlCentreScreen()), 0),
      (tr('Issues'), Iconsax.message_question, Accents.blue, () => push(const IssuesTab()), 0),
      if (canSeeBookings(session)) (tr('Bookings'), Iconsax.calendar_tick, Accents.teal, () => push(const BookingsScreen()), 0),
      if (canRunDriverTests(session)) (tr('Driver tests'), Iconsax.clipboard_tick, Accents.violet, () => push(const DriverTestsScreen()), 0),
      if (session.can('fleet.handover.view')) (tr('Handovers'), Iconsax.convert_card, Accents.violet, () => push(const HandoverScreen()), 0),
      // Transport and Operations Managers work Fleet and Workshop; Compliance is another team's module.
      if (canViewCompliance(session) && !const {'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'}.contains(session.role)) (tr('Compliance'), Iconsax.shield_tick, Accents.teal, () => openComplianceHome(context), 0),
      if (canSeeCloseouts(session)) (tr('Closeout'), Iconsax.flag, Accents.green, () => push(const CloseoutListScreen()), 0),
      if (session.canAny(['fleet.logbook.view', 'fleet.logbook.verify', 'fleet.logbook.authorize'])) (tr('Logbook'), Iconsax.book, Accents.amber, () => push(const LogbookScreen()), 0),
    ];
    return Row(children: [
      for (var i = 0; i < items.length; i++)
        Expanded(
          child: Pressable(
            onTap: items[i].$4,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 3),
              child: Column(children: [
                Badge(
                  isLabelVisible: items[i].$5 > 0,
                  label: Text('${items[i].$5}'),
                  child: Container(
                    height: 52,
                    width: double.infinity,
                    decoration: cardDecoration(context, tint: items[i].$3, radius: 18),
                    child: Icon(items[i].$2, color: items[i].$3),
                  ),
                ),
                const SizedBox(height: 6),
                Text(items[i].$1, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: scheme.onSurface)),
              ]),
            ),
          ).animateIn(i),
        ),
    ]);
  }
}

const _lanes = [
  ('AVAILABLE', 'Available', Iconsax.tick_circle, Accents.green),
  ('PREPARING', 'Preparing / loading', Iconsax.box, Accents.blue),
  ('ON_ROAD', 'On the road', Iconsax.routing, Accents.violet),
  ('DELIVERY', 'Delivery', Iconsax.box_tick, Accents.teal),
  ('EXCEPTION', 'Exceptions', Iconsax.danger, Accents.red),
];

/// The web control-centre lanes as tappable counts.
class _LaneGrid extends ConsumerWidget {
  const _LaneGrid({required this.cards});
  final List<Json> cards;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final byLane = <String, List<Json>>{};
    for (final c in cards) {
      byLane.putIfAbsent(laneOf(c), () => []).add(c);
    }
    return KpiGrid(columns: 3, height: 100, children: [
      for (final (key, label, icon, color) in _lanes)
        KpiTile(
          label: tr(label),
          value: byLane[key]?.length ?? 0,
          icon: icon,
          color: color,
          compact: true,
          highlight: key == 'EXCEPTION' && (byLane[key]?.isNotEmpty ?? false),
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => _LaneScreen(title: tr(label), color: color, cards: byLane[key] ?? const []))),
        ),
    ]);
  }
}

class _LaneScreen extends ConsumerWidget {
  const _LaneScreen({required this.title, required this.color, required this.cards});
  final String title;
  final Color color;
  final List<Json> cards;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final index = ref.watch(fleetIndexProvider).value;
    var i = 0;
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
        if (cards.isEmpty) EmptyView(title: tr('No trucks here'), icon: Iconsax.truck),
        for (final c in cards)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: TileCard(
              icon: Iconsax.truck,
              iconColor: color,
              title: PlateChip.format(c.obj('vehicle')?.str('registrationNumber') ?? '—'),
              subtitle: [
                c.obj('driver')?.str('name'),
                c.obj('trip') == null ? null : '${c.obj('trip')!.str('number') ?? ''} · ${[c.obj('trip')!.str('origin'), c.obj('trip')!.str('destination')].whereType<String>().join(' → ')}',
                c.obj('lastUpdate')?.str('location'),
              ].whereType<String>().join('\n'),
              trailing: StatusChip(c.obj('trip')?.str('status') ?? c.obj('vehicle')?.str('status')),
              onTap: () {
                final row = index?.rowForVehicle(c.obj('vehicle')?.str('id'));
                if (row != null) {
                  Navigator.of(context).push(MaterialPageRoute(builder: (_) => TruckDetailScreen(row: row)));
                } else if (c.obj('trip')?.str('id') != null) {
                  openTrip(context, c.obj('trip')!.str('id')!);
                }
              },
              footer: _alerts(c, tr),
            ).animateIn(i++),
          ),
      ]),
    );
  }

  Widget? _alerts(Json c, Tr tr) {
    final a = c.obj('alerts') ?? const {};
    final tags = <Widget>[
      if ((a['expiredDocuments'] as List?)?.isNotEmpty == true) Tag(tr('Expired documents'), color: Accents.red, icon: Iconsax.document_text),
      if ((a.number('criticalIssues') ?? 0) > 0) Tag('${a.number('criticalIssues')!.round()} ${tr('critical issues')}', color: Accents.red, icon: Iconsax.danger),
      if (a.flag('safetyCriticalWorkshop')) Tag(tr('Safety-critical workshop job'), color: Accents.amber, icon: Iconsax.setting_2),
      if (c.obj('responsibility')?.str('type') == 'TEMPORARY_HANDOVER') Tag(tr('Handover'), color: Accents.violet, icon: Iconsax.convert_card),
    ];
    return tags.isEmpty ? null : Wrap(spacing: 6, runSpacing: 6, children: tags);
  }
}

/// Horizontal bars for readiness holds (compliance, workshop, SHEQ…).
class HoldBars extends ConsumerWidget {
  const HoldBars({super.key, required this.holds, required this.total});
  final Json holds;
  final num total;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final entries = [
      ('compliance', tr('Compliance'), Accents.violet, Iconsax.document_text),
      ('workshop', tr('Workshop'), Accents.amber, Iconsax.setting_2),
      ('sheq', 'SHEQ', Accents.red, Iconsax.shield_tick),
      ('driver', tr('Driver'), Accents.teal, Iconsax.user),
      ('ict', 'ICT', Accents.blue, Iconsax.cpu_setting),
      ('multiple', tr('Multiple'), Accents.slate, Iconsax.layer),
    ].where((e) => holds.number(e.$1) != null).toList();
    final max = entries.fold<num>(1, (m, e) => (holds.number(e.$1) ?? 0) > m ? holds.number(e.$1)! : m);
    return SectionCard(
      child: Column(children: [
        for (final (key, label, color, icon) in entries)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Row(children: [
              Icon(icon, size: 18, color: color),
              const SizedBox(width: 10),
              SizedBox(width: 90, child: Text(label, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13))),
              Expanded(
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(6),
                  child: TweenAnimationBuilder<double>(
                    tween: Tween(begin: 0, end: (holds.number(key) ?? 0) / max),
                    duration: const Duration(milliseconds: 900),
                    curve: Curves.easeOutCubic,
                    builder: (_, v, _) => LinearProgressIndicator(value: v, minHeight: 10, color: color, backgroundColor: color.withValues(alpha: .1)),
                  ),
                ),
              ),
              const SizedBox(width: 10),
              SizedBox(width: 28, child: Text('${holds.number(key)!.round()}', textAlign: TextAlign.end, style: const TextStyle(fontWeight: FontWeight.w800))),
            ]),
          ),
      ]),
    );
  }
}
