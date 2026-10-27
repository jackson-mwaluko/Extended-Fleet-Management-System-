import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/resource.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import 'ops_data.dart';
import 'trips_screens.dart';
import 'truck_detail_screen.dart';

/// GET /fleet/status — the same numbers the web dashboards show:
/// every truck is on a trip, ready for a new trip, or not ready (with reasons).
/// A Transport Coordinator gets only their own and handed-over trucks.
const fleetStatusResource = Resource('/fleet/status');
/// Which trip type readiness is shown for: compliance documents can apply to
/// Local trips, Transit trips or both (C28 is Transit only).
class ReadinessTripType extends Notifier<String> {
  @override
  String build() => 'LOCAL';
  void set(String value) => state = value;
}

final readinessTripTypeProvider = NotifierProvider<ReadinessTripType, String>(ReadinessTripType.new);

final fleetStatusProvider = FutureProvider.autoDispose<Json?>((ref) async {
  ref.watch(actingCompanyProvider);
  final s = ref.watch(sessionProvider);
  if (!s.canAny(const ['fleet.dashboard.view', 'fleet.myfleet.view', 'fleet.controltower.view'])) return null;
  try {
    return asJson(await loadResource(ref, fleetStatusResource));
  } on ApiException catch (e) {
    if (e.status == 403 || e.status == 404) return null;
    rethrow;
  }
});

// Short labels and colours for the server's reason buckets.
const _reasonLabel = {
  'truckDown': 'Truck down', 'workshop': 'Workshop', 'sheq': 'SHEQ hold', 'noDriver': 'No driver',
  'driverRestricted': 'Driver not cleared', 'noTrailer': 'No trailer', 'trailerDown': 'Trailer down',
  'truckCompliance': 'Truck documents', 'trailerCompliance': 'Trailer documents', 'driverDocuments': 'Driver documents',
  'otherHold': 'Other hold',
};
Color _reasonColor(String? key) => switch (key) {
  'truckDown' || 'sheq' || 'truckCompliance' || 'trailerCompliance' => Accents.red,
  'workshop' || 'driverRestricted' || 'trailerDown' || 'driverDocuments' => Accents.amber,
  'noDriver' || 'noTrailer' => Accents.blue,
  _ => Accents.slate,
};
IconData _reasonIcon(String? key) => switch (key) {
  'truckDown' => Iconsax.truck_remove,
  'workshop' => Iconsax.setting_2,
  'sheq' => Iconsax.shield_cross,
  'noDriver' || 'driverRestricted' => Iconsax.user_remove,
  'noTrailer' || 'trailerDown' => Iconsax.box_remove,
  'truckCompliance' || 'trailerCompliance' || 'driverDocuments' => Iconsax.document_text,
  _ => Iconsax.lock,
};

/// Hero + tiles + "why not ready" + "on trip by stage" + ready list.
/// Drop it into any home list; it hides itself when the user has no access.
class FleetStatusBoard extends ConsumerWidget {
  const FleetStatusBoard({super.key, this.showCompanies = true, this.compact = false});
  final bool showCompanies;

  /// One summary card (headline + mix bar) for screens that already list the
  /// trucks, e.g. the managers' Fleet tab — the full board lives on the home.
  final bool compact;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final status = ref.watch(fleetStatusProvider);
    final data = status.value;
    if (data == null) {
      if (!status.isLoading) return const SizedBox.shrink();
      if (compact) return const SizedBox.shrink();
      // Plain blocks, not SkeletonList: that is a ListView and the board sits inside the home list.
      final shade = Theme.of(context).colorScheme.onSurface.withValues(alpha: .06);
      return Padding(
        padding: const EdgeInsets.only(top: 14),
        child: Column(children: [
          for (final h in const [150.0, 120.0])
            Container(height: h, margin: const EdgeInsets.only(bottom: 12), decoration: BoxDecoration(color: shade, borderRadius: BorderRadius.circular(22))),
        ]),
      );
    }
    if (compact) return _CompactBoard(data: data);
    return _Board(data: data, showCompanies: showCompanies);
  }
}

class _Board extends ConsumerWidget {
  const _Board({required this.data, required this.showCompanies});
  final Json data;
  final bool showCompanies;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    // Ready / not ready (and why) for the chosen trip type; on-trip is shared.
    final tripType = ref.watch(readinessTripTypeProvider);
    final op = data.obj('operations')?.obj(tripType);
    final Json t = {...?data.obj('totals'), ...?op?.obj('totals')};
    final Json lists = {...?data.obj('lists'), ...?op?.obj('lists')};
    final readyFor = op == null ? tr('trucks ready for a new trip') : tripType == 'TRANSIT' ? tr('trucks ready for transit trips') : tr('trucks ready for local trips');
    final mine = data.str('scope') == 'MY_TRUCKS';
    final ready = lists.list('ready');
    final notReady = lists.list('notReady');
    final onTrip = lists.list('onTrip');
    final reasons = (op?.list('reasons') ?? data.list('reasons')).where((r) => (r.number('value') ?? 0) > 0).toList()
      ..sort((a, b) => (b.number('value') ?? 0).compareTo(a.number('value') ?? 0));
    final stages = data.list('stages');
    final companies = data.list('companies');
    final readyPct = (t.number('readyPercent') ?? 0).toDouble();
    final canAllocate = ref.watch(sessionProvider).can('fleet.trip.update');
    void list(String title, List<Json> rows, String kind, {String? hint}) =>
        Navigator.of(context).push(MaterialPageRoute(builder: (_) => FleetTruckListScreen(title: title, rows: rows, kind: kind, hint: hint)));
    var i = 0;

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SectionHeader(mine ? tr('My trucks right now') : tr('Fleet right now')),
      if (data.obj('operations') != null) const Padding(padding: EdgeInsets.only(bottom: 10), child: TripTypeSwitch()),
      SectionCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            _Ring(percent: readyPct, color: readyPct >= 50 ? Accents.green : readyPct >= 25 ? Accents.amber : Accents.red),
            const SizedBox(width: 16),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${fmtNum(t.number('ready'), decimals: 0)} $readyFor',
                    style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 17, height: 1.2)),
                const SizedBox(height: 4),
                Text(
                  '${fmtNum(t.number('onTrip'), decimals: 0)} ${tr('on a trip')} · ${fmtNum(t.number('notReady'), decimals: 0)} ${tr('parked but blocked')}',
                  style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 13),
                ),
              ]),
            ),
          ]),
          const SizedBox(height: 14),
          MixBar(
            title: '${fmtNum(t.number('fleet'), decimals: 0)} ${mine ? tr('my trucks') : tr('trucks')}',
            parts: [
              MixPart(tr('On trip'), t.number('onTrip') ?? 0, Accents.blue, onTap: () => list(tr('On a trip'), onTrip, 'onTrip')),
              MixPart(tr('Ready'), t.number('ready') ?? 0, Accents.green, onTap: () => list(tr('Ready for a new trip'), ready, 'ready')),
              MixPart(tr('Not ready'), t.number('notReady') ?? 0, Accents.amber, onTap: () => list(tr('Not ready'), notReady, 'notReady')),
            ],
          ),
          const SizedBox(height: 8),
          Text(
            tr('Ready = not on any trip, driver assigned, trailer hooked, documents valid and no workshop or SHEQ hold.'),
            style: TextStyle(fontSize: 11.5, color: scheme.onSurfaceVariant),
          ),
        ]),
      ).animateIn(i++),
      // A TC sees their own trucks plus trucks handed over to them.
      SectionHeader(mine ? tr('My trucks and drivers (incl. handovers)') : tr('Trucks and drivers right now')),
      _TrucksAndDrivers(onTrip: onTrip, ready: ready, notReady: notReady, local: tripType != 'TRANSIT', open: list).animateIn(i++),
      const SizedBox(height: 12),
      KpiGrid(children: [
        KpiTile(
          label: tr('On trip'), value: t.number('onTrip'), icon: Iconsax.routing, color: Accents.blue,
          caption: '${fmtNum(t.number('onTripPercent'), decimals: 0)}% ${tr('of fleet')}${(t.number('delayed') ?? 0) > 0 ? ' · ${fmtNum(t.number('delayed'), decimals: 0)} ${tr('delayed')}' : ''}',
          onTap: () => list(tr('On a trip'), onTrip, 'onTrip'),
        ),
        KpiTile(
          label: tr('Ready for allocation'), value: t.number('ready'), icon: Iconsax.tick_circle, color: Accents.green,
          caption: tr('Driver + trailer + documents OK'),
          onTap: () => list(tr('Ready for a new trip'), ready, 'ready'),
        ),
        KpiTile(
          label: tr('Not ready'), value: t.number('notReady'), icon: Iconsax.danger, color: Accents.amber,
          caption: reasons.isEmpty ? tr('Nothing blocking') : '${tr('Most')}: ${tr(_reasonLabel[reasons.first.str('key')] ?? '')}',
          onTap: () => list(tr('Not ready'), notReady, 'notReady'),
        ),
        KpiTile(
          label: tr('Trips waiting for a truck'), value: t.number('tripsWaiting'), icon: Iconsax.clipboard_text, color: Accents.violet,
          caption: tr('Open trips with no truck yet'),
        ),
      ]),
      if (reasons.isNotEmpty) ...[
        SectionHeader(tr('Why trucks are not ready'), count: (t.number('notReady') ?? 0).round()),
        SectionCard(
          child: _Bars(rows: [
            for (final r in reasons)
              _BarRow(
                label: tr(_reasonLabel[r.str('key')] ?? r.str('label') ?? ''),
                value: r.number('value') ?? 0,
                color: _reasonColor(r.str('key')),
                icon: _reasonIcon(r.str('key')),
                onTap: () => list(tr(_reasonLabel[r.str('key')] ?? ''),
                    notReady.where((x) => (x['reasons'] as List? ?? const []).contains(r.str('key'))).toList(), 'notReady', hint: r.str('label')),
              ),
          ]),
        ).animateIn(i++),
        Padding(
          padding: const EdgeInsets.only(top: 6, left: 4),
          child: Text(tr('A truck can have more than one reason.'), style: TextStyle(fontSize: 11.5, color: scheme.onSurfaceVariant)),
        ),
      ],
      if ((t.number('onTrip') ?? 0) > 0) ...[
        SectionHeader(tr('On trip by stage')),
        SectionCard(
          child: _Bars(rows: [
            for (final s in stages)
              _BarRow(
                label: tr(s.str('label') ?? ''),
                value: s.number('value') ?? 0,
                color: s.str('key') == 'suspended' ? Accents.red : Accents.blue,
                onTap: () => list(tr(s.str('label') ?? ''), onTrip.where((x) => x.str('stage') == s.str('key')).toList(), 'onTrip'),
              ),
          ]),
        ).animateIn(i++),
      ],
      SectionHeader(tr('Ready for allocation'), count: ready.length,
          action: ready.length > 5 ? tr('See all') : null,
          onAction: () => list(tr('Ready for a new trip'), ready, 'ready')),
      if (ready.isEmpty)
        EmptyView(title: tr('No truck is free and ready right now'), icon: Iconsax.truck)
      else
        for (final row in ready.take(5))
          Padding(padding: const EdgeInsets.only(bottom: 8), child: FleetTruckCard(row: row, kind: 'ready', canAllocate: canAllocate).animateIn(i++)),
      if (showCompanies && companies.length > 1) ...[
        SectionHeader(tr('By company'), count: companies.length),
        for (final c in companies)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: MixBar(
              title: c.str('name') ?? '—',
              trailing: '${fmtNum(c.number('fleet'), decimals: 0)} ${tr('trucks')}',
              parts: [
                MixPart(tr('On trip'), c.number('onTrip') ?? 0, Accents.blue),
                MixPart(tr('Ready'), c.number('ready') ?? 0, Accents.green),
                MixPart(tr('Not ready'), c.number('notReady') ?? 0, Accents.amber),
              ],
            ).animateIn(i++),
          ),
      ],
    ]);
  }
}

class _CompactBoard extends ConsumerWidget {
  const _CompactBoard({required this.data});
  final Json data;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final op = data.obj('operations')?.obj(ref.watch(readinessTripTypeProvider));
    final Json t = {...?data.obj('totals'), ...?op?.obj('totals')};
    final Json lists = {...?data.obj('lists'), ...?op?.obj('lists')};
    void list(String title, String key, String kind) => Navigator.of(context).push(MaterialPageRoute(
        builder: (_) => FleetTruckListScreen(title: title, rows: lists.list(key), kind: kind)));
    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (op != null) const Padding(padding: EdgeInsets.only(bottom: 10), child: TripTypeSwitch()),
        MixBar(
        title: '${fmtNum(t.number('ready'), decimals: 0)} ${tr('ready')} · ${fmtNum(t.number('onTrip'), decimals: 0)} ${tr('on trip')} · ${fmtNum(t.number('notReady'), decimals: 0)} ${tr('not ready')}',
        trailing: '${fmtNum(t.number('readyPercent'), decimals: 0)}% ${tr('ready')}',
        parts: [
          MixPart(tr('On trip'), t.number('onTrip') ?? 0, Accents.blue, onTap: () => list(tr('On a trip'), 'onTrip', 'onTrip')),
          MixPart(tr('Ready'), t.number('ready') ?? 0, Accents.green, onTap: () => list(tr('Ready for a new trip'), 'ready', 'ready')),
          MixPart(tr('Not ready'), t.number('notReady') ?? 0, Accents.amber, onTap: () => list(tr('Not ready'), 'notReady', 'notReady')),
        ],
      ).animateIn(0),
      ]),
    );
  }
}

/// Every truck in one plain line each: on a trip (and any with no driver),
/// parked and ready, parked and blocked with a driver waiting, parked with
/// no driver. Counted from the truck lists so the numbers always add up.
class _TrucksAndDrivers extends ConsumerWidget {
  const _TrucksAndDrivers({required this.onTrip, required this.ready, required this.notReady, required this.local, required this.open});
  final List<Json> onTrip;
  final List<Json> ready;
  final List<Json> notReady;
  final bool local;
  final void Function(String title, List<Json> rows, String kind, {String? hint}) open;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    bool hasDriver(Json r) => r.obj('driver')?.str('id') != null;
    final driving = onTrip.map((r) => r.obj('driver')?.str('id')).whereType<String>().toSet().length;
    final noDriverOnTrip = onTrip.where((r) => !hasDriver(r)).toList();
    final blockedWithDriver = notReady.where(hasDriver).toList();
    final blockedNoDriver = notReady.where((r) => !hasDriver(r)).toList();
    final readyTitle = local ? tr('Parked and ready for local trips') : tr('Parked and ready for transit trips');
    return SectionCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        _ExplainLine(count: onTrip.length, color: Accents.blue, title: tr('On a trip'), text: '$driving ${tr('drivers are driving them.')}',
            onTap: () => open(tr('On a trip'), onTrip, 'onTrip')),
        if (noDriverOnTrip.isNotEmpty)
          _ExplainLine(count: noDriverOnTrip.length, color: Accents.red, indent: true, title: tr('On a trip with no driver recorded'),
              text: tr('Add the driver on the trip or the truck so you know who is driving.'),
              onTap: () => open(tr('On a trip with no driver recorded'), noDriverOnTrip, 'onTrip')),
        _ExplainLine(count: ready.length, color: Accents.green, title: readyTitle,
            text: tr('Driver, trailer and documents are in order. These drivers can be sent out today.'),
            onTap: () => open(readyTitle, ready, 'ready')),
        _ExplainLine(count: blockedWithDriver.length, color: Accents.amber, title: tr('Parked and blocked, driver waiting'),
            text: tr('The driver is there but the truck cannot go yet. Fix the truck to put the driver to work.'),
            onTap: () => open(tr('Parked and blocked, driver waiting'), blockedWithDriver, 'notReady')),
        _ExplainLine(count: blockedNoDriver.length, color: Accents.amber, title: tr('Parked with no driver'),
            text: tr('Assign a driver to use these trucks.'),
            onTap: () => open(tr('Parked with no driver'), blockedNoDriver, 'notReady')),
      ]),
    );
  }
}

class _ExplainLine extends StatelessWidget {
  const _ExplainLine({required this.count, required this.color, required this.title, required this.text, required this.onTap, this.indent = false});
  final int count;
  final Color color;
  final String title;
  final String text;
  final VoidCallback onTap;
  final bool indent;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: EdgeInsets.only(bottom: 8, left: indent ? 20 : 0),
      child: Material(
        color: color.withValues(alpha: .08),
        borderRadius: BorderRadius.circular(14),
        child: InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            child: Row(children: [
              SizedBox(width: 48, child: Text('$count', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w900, color: color))),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(title, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
                  const SizedBox(height: 2),
                  Text(text, style: TextStyle(fontSize: 12.5, color: scheme.onSurfaceVariant, height: 1.3)),
                ]),
              ),
              Icon(Iconsax.arrow_right_3, size: 16, color: scheme.onSurfaceVariant),
            ]),
          ),
        ),
      ),
    );
  }
}

/// Local | Transit switch shared by every fleet board on the phone.
class TripTypeSwitch extends ConsumerWidget {
  const TripTypeSwitch({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return SegmentedButton<String>(
      segments: [
        ButtonSegment(value: 'LOCAL', label: Text(tr('Local trips'))),
        ButtonSegment(value: 'TRANSIT', label: Text(tr('Transit trips'))),
      ],
      selected: {ref.watch(readinessTripTypeProvider)},
      showSelectedIcon: false,
      onSelectionChanged: (v) => ref.read(readinessTripTypeProvider.notifier).set(v.first),
    );
  }
}

class _Ring extends StatelessWidget {
  const _Ring({required this.percent, required this.color});
  final double percent;
  final Color color;

  @override
  Widget build(BuildContext context) => SizedBox(
        width: 84,
        height: 84,
        child: TweenAnimationBuilder<double>(
          tween: Tween(begin: 0, end: percent / 100),
          duration: const Duration(milliseconds: 1100),
          curve: Curves.easeOutCubic,
          builder: (_, v, _) => Stack(alignment: Alignment.center, children: [
            SizedBox.expand(
              child: CircularProgressIndicator(value: v, strokeWidth: 9, strokeCap: StrokeCap.round, color: color, backgroundColor: color.withValues(alpha: .12)),
            ),
            Column(mainAxisSize: MainAxisSize.min, children: [
              Text('${(v * 100).round()}%', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 19)),
              Text('ready', style: TextStyle(fontSize: 10, color: Theme.of(context).colorScheme.onSurfaceVariant)),
            ]),
          ]),
        ),
      );
}

class _BarRow {
  const _BarRow({required this.label, required this.value, required this.color, this.icon, this.onTap});
  final String label;
  final num value;
  final Color color;
  final IconData? icon;
  final VoidCallback? onTap;
}

class _Bars extends StatelessWidget {
  const _Bars({required this.rows});
  final List<_BarRow> rows;

  @override
  Widget build(BuildContext context) {
    final max = rows.fold<num>(1, (m, r) => r.value > m ? r.value : m);
    return Column(children: [
      for (final r in rows)
        InkWell(
          borderRadius: BorderRadius.circular(10),
          onTap: r.value > 0 ? r.onTap : null,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 7, horizontal: 2),
            child: Row(children: [
              if (r.icon != null) ...[Icon(r.icon, size: 18, color: r.color), const SizedBox(width: 10)],
              SizedBox(width: 118, child: Text(r.label, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13), maxLines: 2)),
              Expanded(
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(6),
                  child: TweenAnimationBuilder<double>(
                    tween: Tween(begin: 0, end: r.value / max),
                    duration: const Duration(milliseconds: 900),
                    curve: Curves.easeOutCubic,
                    builder: (_, v, _) => LinearProgressIndicator(value: v, minHeight: 10, color: r.color, backgroundColor: r.color.withValues(alpha: .1)),
                  ),
                ),
              ),
              const SizedBox(width: 10),
              SizedBox(width: 34, child: Text('${r.value.round()}', textAlign: TextAlign.end, style: TextStyle(fontWeight: FontWeight.w800, color: r.value > 0 ? r.color : null))),
            ]),
          ),
        ),
    ]);
  }
}

/// One truck from /fleet/status lists. `kind` is ready / notReady / onTrip.
class FleetTruckCard extends ConsumerWidget {
  const FleetTruckCard({super.key, required this.row, required this.kind, this.canAllocate = false});
  final Json row;
  final String kind;
  final bool canAllocate;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final trip = row.obj('trip');
    final driver = row.obj('driver')?.str('name');
    final trailer = row.obj('trailer')?.str('registrationNumber');
    final reasons = (row['reasons'] as List? ?? const []).whereType<String>().toList();
    // The exact blockers ("Driver licence number not recorded") when the server sends them.
    final blockers = (row['blockers'] as List? ?? const []).whereType<Map>().toList();
    final subtitle = kind == 'onTrip' && trip != null
        ? '${trip.str('number') ?? ''} · ${tr.code(trip.str('status'))}\n${trip.str('from') ?? '—'} → ${trip.str('to') ?? '—'}'
        : [driver ?? tr('No driver'), trailer != null ? '${tr('Trailer')} $trailer' : tr('No trailer')].join(' · ');
    return TileCard(
      icon: kind == 'onTrip' ? Iconsax.routing : kind == 'ready' ? Iconsax.tick_circle : Iconsax.danger,
      iconColor: kind == 'onTrip' ? Accents.blue : kind == 'ready' ? Accents.green : Accents.amber,
      title: PlateChip.format(row.str('registrationNumber') ?? '—'),
      subtitle: [subtitle, if (row.str('company') != null) row.str('company')!].join('\n'),
      trailing: kind == 'ready' && canAllocate
          ? FilledButton.tonal(onPressed: () => showAllocateSheet(context, row), child: Text(tr('Allocate')))
          : kind == 'onTrip' && trip?.str('status') == 'DELAYED'
              ? Tag(tr('Delayed'), color: Accents.red)
              : const Icon(Iconsax.arrow_right_3, size: 18),
      footer: kind == 'notReady' && reasons.isNotEmpty
          ? Wrap(spacing: 6, runSpacing: 6, children: [
              if (blockers.isNotEmpty)
                for (final b in blockers)
                  Tag(tr('${b['title'] ?? _reasonLabel[b['key']] ?? ''}'), color: _reasonColor('${b['key']}'), icon: _reasonIcon('${b['key']}'))
              else
                for (final r in reasons) Tag(tr(_reasonLabel[r] ?? r), color: _reasonColor(r), icon: _reasonIcon(r)),
            ])
          : null,
      onTap: () => _openTruck(context, ref, row),
    );
  }
}

void _openTruck(BuildContext context, WidgetRef ref, Json row) {
  final full = ref.read(fleetIndexProvider).value?.rowForVehicle(row.str('id'));
  if (full != null) {
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => TruckDetailScreen(row: full)));
  } else if (row.obj('trip')?.str('id') != null) {
    openTrip(context, row.obj('trip')!.str('id')!);
  }
}

/// Searchable list behind every number on the board.
class FleetTruckListScreen extends ConsumerStatefulWidget {
  const FleetTruckListScreen({super.key, required this.title, required this.rows, required this.kind, this.hint});
  final String title;
  final List<Json> rows;
  final String kind;
  final String? hint;

  @override
  ConsumerState<FleetTruckListScreen> createState() => _FleetTruckListScreenState();
}

class _FleetTruckListScreenState extends ConsumerState<FleetTruckListScreen> {
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final canAllocate = ref.watch(sessionProvider).can('fleet.trip.update');
    final q = _q.trim().toLowerCase();
    final rows = q.isEmpty
        ? widget.rows
        : widget.rows.where((r) => [
              r.str('registrationNumber'), r.obj('driver')?.str('name'), r.obj('trailer')?.str('registrationNumber'),
              r.str('company'), r.obj('trip')?.str('number'), r.obj('trip')?.str('from'), r.obj('trip')?.str('to'),
            ].whereType<String>().join(' ').toLowerCase().contains(q)).toList();
    return Scaffold(
      appBar: AppBar(title: Text(widget.title)),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
        Text('${widget.rows.length} ${tr('trucks')}${widget.hint != null ? ' · ${widget.hint}' : ''}',
            style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
        const SizedBox(height: 10),
        SearchField(hint: tr('Search truck, driver, trailer or trip'), onChanged: (v) => setState(() => _q = v)),
        const SizedBox(height: 12),
        if (rows.isEmpty) EmptyView(title: tr('No trucks match'), icon: Iconsax.truck),
        for (var i = 0; i < rows.length && i < 300; i++)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: FleetTruckCard(row: rows[i], kind: widget.kind, canAllocate: canAllocate).animateIn(i < 12 ? i : 12),
          ),
      ]),
    );
  }
}

/// Put a ready truck (with its driver and trailer) on an open trip that has
/// no truck yet — or start a new trip with it when none is waiting.
Future<void> showAllocateSheet(BuildContext context, Json row) => showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => _AllocateSheet(row: row),
    );

class _AllocateSheet extends ConsumerStatefulWidget {
  const _AllocateSheet({required this.row});
  final Json row;

  @override
  ConsumerState<_AllocateSheet> createState() => _AllocateSheetState();
}

class _AllocateSheetState extends ConsumerState<_AllocateSheet> {
  List<Json>? _trips;
  String? _picked;
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    // Without allocate rights the only option is starting a new trip with this truck.
    if (!ref.read(sessionProvider).can('fleet.trip.update')) {
      setState(() => _trips = const []);
      return;
    }
    try {
      final r = await ref.read(apiProvider).get('/fleet/vehicles/${widget.row.str('id')}/allocatable-trips', cache: false);
      if (mounted) setState(() => _trips = (r is List ? r : const []).whereType<Map>().map((m) => Json.from(m)).toList());
    } catch (e) {
      if (mounted) setState(() { _trips = const []; _error = '$e'; });
    }
  }

  Future<void> _allocate() async {
    final tr = ref.read(trProvider);
    final trip = _trips!.firstWhere((t) => t.str('id') == _picked);
    setState(() => _saving = true);
    try {
      await ref.read(apiProvider).patch('/fleet/trips/${trip.str('id')}', {
        'vehicleId': widget.row.str('id'),
        if (widget.row.obj('trailer')?.str('id') != null) 'trailerId': widget.row.obj('trailer')!.str('id'),
        if (widget.row.obj('driver')?.str('id') != null) 'driverId': widget.row.obj('driver')!.str('id'),
      });
      ref.invalidate(fleetStatusProvider);
      if (!mounted) return;
      Navigator.of(context).pop();
      showMessage(context, '${PlateChip.format(widget.row.str('registrationNumber') ?? '')} → ${trip.str('number') ?? ''} · ${tr('driver, TC and managers notified')}');
    } catch (e) {
      if (mounted) setState(() { _saving = false; _error = '$e'; });
    }
  }

  void _newTrip() {
    final id = widget.row.str('id');
    Navigator.of(context).pop();
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => NewTripScreen(presetVehicleId: id)));
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final canCreate = ref.watch(sessionProvider).can('fleet.trip.create');
    final trips = _trips;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(16, 0, 16, 16 + MediaQuery.viewInsetsOf(context).bottom),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text('${tr('Allocate')} ${PlateChip.format(widget.row.str('registrationNumber') ?? '')}',
              style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 18)),
          const SizedBox(height: 8),
          Wrap(spacing: 6, runSpacing: 6, children: [
            Tag(widget.row.obj('trailer')?.str('registrationNumber') ?? tr('No trailer hooked'), color: Accents.violet, icon: Iconsax.box),
            Tag(widget.row.obj('driver')?.str('name') ?? tr('No driver assigned'), color: Accents.teal, icon: Iconsax.user),
          ]),
          const SizedBox(height: 14),
          if (trips == null)
            const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()))
          else if (trips.isEmpty) ...[
            EmptyView(title: tr('No open trips are waiting for a truck'), icon: Iconsax.clipboard_text),
            if (canCreate)
              FilledButton.icon(onPressed: _newTrip, icon: const Icon(Iconsax.add), label: Text(tr('Create a new trip with this truck'))),
          ] else ...[
            ConstrainedBox(
              constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * .45),
              child: RadioGroup<String>(
                groupValue: _picked,
                onChanged: (v) { if (!_saving) setState(() => _picked = v); },
                child: ListView(shrinkWrap: true, children: [
                for (final t in trips)
                  RadioListTile<String>(
                    value: t.str('id')!,
                    contentPadding: EdgeInsets.zero,
                    title: Text('${t.str('number') ?? ''} · ${t.str('origin') ?? '—'} → ${t.str('destination') ?? '—'}',
                        style: const TextStyle(fontWeight: FontWeight.w700)),
                    subtitle: Text([
                      t.str('clientName'),
                      if (t.number('distanceKm') != null) '${fmtNum(t.number('distanceKm'), decimals: 0)} km',
                      t.str('cargo'),
                      tr.code(t.str('status')),
                    ].whereType<String>().join(' · ')),
                  ),
                ]),
              ),
            ),
            const SizedBox(height: 10),
            FilledButton(onPressed: _picked == null || _saving ? null : _allocate, child: Text(_saving ? tr('Saving…') : tr('Allocate truck'))),
            if (canCreate) TextButton.icon(onPressed: _saving ? null : _newTrip, icon: const Icon(Iconsax.add), label: Text(tr('New trip instead'))),
          ],
          if (_error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_error!, style: TextStyle(color: scheme.error))),
        ]),
      ),
    );
  }
}
