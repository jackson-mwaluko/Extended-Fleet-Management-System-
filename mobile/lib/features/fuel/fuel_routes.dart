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
import '../../widgets/ui.dart';
import '../driver/forms/form_scaffold.dart';
import 'fuel_data.dart';

/// Route fuel plans on the phone: the total fuel a trip on each route is
/// allocated and where trucks refuel. The fuel team edits them here as on the
/// web (PUT /fleet/fuel-module/routes/:id); saving also updates upcoming trips
/// on the route, so drivers and coordinators see the new stops.
class RoutePlansScreen extends ConsumerStatefulWidget {
  const RoutePlansScreen({super.key});

  @override
  ConsumerState<RoutePlansScreen> createState() => _RoutePlansScreenState();
}

class _RoutePlansScreenState extends ConsumerState<RoutePlansScreen> {
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Route fuel'))),
      body: AsyncBody<List<Json>>(
        skeletonHeader: false,
        value: ref.watch(fuelRoutesProvider),
        resource: fuelRoutesResource,
        provider: fuelRoutesProvider,
        onRefresh: () async => ref.invalidate(fuelRoutesProvider),
        builder: (all) {
          final needle = _q.trim().toLowerCase();
          final rows = all.where((r) => needle.isEmpty || '${r.str('name')} ${r.str('origin')} ${r.str('destination')}'.toLowerCase().contains(needle)).toList();
          final noPlan = all.where((r) => r.number('allocationLitres') == null).length;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 24), children: [
            SearchField(hint: tr('Route, origin, destination'), onChanged: (v) => setState(() => _q = v)),
            const SizedBox(height: 10),
            if (noPlan > 0) ...[
              AlertStrip(tone: AlertTone.warning, message: '$noPlan ${tr(noPlan == 1 ? 'route has no fuel plan: its trips start with no fuel allocated.' : 'routes have no fuel plan: their trips start with no fuel allocated.')}'),
              const SizedBox(height: 10),
            ],
            if (rows.isEmpty) EmptyView(title: tr('No routes here'), subtitle: tr('Routes are created in Fleet → Trip Setup.'), icon: Iconsax.routing),
            for (final (i, r) in rows.indexed) Padding(padding: const EdgeInsets.only(bottom: 8), child: _RouteCard(route: r).animateIn(i)),
          ]);
        },
      ),
    );
  }
}

String pointsSummary(Json r) => r.list('refuelPoints').map((p) {
      final l = p.number('expectedLitres');
      return '${p.str('stationName') ?? p.str('locationName') ?? ''}${l == null ? '' : ' (${fmtNum(l, decimals: 0)} L)'}';
    }).join(' → ');

class _RouteCard extends ConsumerWidget {
  const _RouteCard({required this.route});
  final Json route;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final r = route;
    final alloc = r.number('allocationLitres');
    final gap = r.number('unassignedLitres');
    return TileCard(
      icon: Iconsax.routing,
      iconColor: alloc == null ? Accents.amber : Accents.teal,
      title: r.str('name') ?? '—',
      subtitle: [
        [r.str('origin'), r.str('destination')].whereType<String>().join(' → '),
        if (r.list('refuelPoints').isNotEmpty) pointsSummary(r),
      ].where((x) => x.isNotEmpty).join('\n'),
      trailing: Text(alloc == null ? tr('Not set') : '${fmtNum(alloc, decimals: 0)} L', style: TextStyle(fontWeight: FontWeight.w900, color: alloc == null ? Accents.amber : null)),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        Tag('${r.list('refuelPoints').length} ${tr('refuel points')}', color: Accents.blue, icon: Iconsax.gas_station),
        if (gap != null && gap > 0) Tag('${fmtNum(gap, decimals: 0)} L ${tr('not at a point')}', color: Accents.amber),
        if ((r.number('upcomingTrips') ?? 0) > 0) Tag('${fmtNum(r.number('upcomingTrips'), decimals: 0)} ${tr('upcoming trips')}', color: Accents.violet, icon: Iconsax.truck),
      ]),
      onTap: () => showActionSheet<void>(context, title: r.str('name') ?? '', builder: (_) => _RouteSheet(route: r)),
    );
  }
}

class _RouteSheet extends ConsumerWidget {
  const _RouteSheet({required this.route});
  final Json route;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final r = route;
    final points = r.list('refuelPoints');
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      InfoGrid(children: [
        InfoTile(label: tr('Trip allocation'), value: r.number('allocationLitres') == null ? tr('Not set') : '${fmtNum(r.number('allocationLitres'), decimals: 0)} L${r.number('plannedFuelLitres') == null ? ' · ${tr('sum of points')}' : ''}', icon: Iconsax.gas_station),
        InfoTile(label: tr('At refuel points'), value: '${fmtNum(r.number('pointsLitres'), decimals: 0)} L', icon: Iconsax.location),
        InfoTile(label: tr('Distance'), value: r.number('distanceKm') == null ? '—' : '${fmtNum(r.number('distanceKm'), decimals: 0)} km', icon: Iconsax.routing),
        InfoTile(label: tr('By distance'), value: r.number('expectedFromDistanceLitres') == null ? '—' : '${fmtNum(r.number('expectedFromDistanceLitres'), decimals: 0)} L', icon: Iconsax.chart_2),
      ]),
      const SizedBox(height: 14),
      Text(tr('Refuelling points'), style: const TextStyle(fontWeight: FontWeight.w800)),
      if (points.isEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: Text(tr('No refuel points yet.'))),
      for (final p in points)
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: CircleAvatar(radius: 14, child: Text('${p.number('sequence')?.round() ?? ''}', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800))),
          title: Text(p.str('stationName') ?? p.str('locationName') ?? ''),
          subtitle: Text([
            if (p.str('stationName') != null) p.str('locationName'),
            if (p.number('distanceFromOriginKm') != null) '${fmtNum(p.number('distanceFromOriginKm'), decimals: 0)} km',
            if (p.number('pricePerLitre') != null) '${fmtNum(p.number('pricePerLitre'), decimals: 0)} ${p.str('currency') ?? ''}/L',
            p.str('notes'),
          ].whereType<String>().join(' · ')),
          trailing: Text(p.number('expectedLitres') == null ? '—' : '${fmtNum(p.number('expectedLitres'), decimals: 0)} L', style: const TextStyle(fontWeight: FontWeight.w800)),
        ),
      if (ref.watch(sessionProvider).fuelRoutesEdit) ...[
        const SizedBox(height: 12),
        FilledButton.icon(
          key: const Key('edit-route-plan'),
          onPressed: () {
            Navigator.of(context).pop();
            Navigator.of(context).push(MaterialPageRoute(builder: (_) => RoutePlanEditScreen(route: r)));
          },
          icon: const Icon(Iconsax.edit),
          label: Text(tr('Edit fuel plan')),
        ),
      ],
    ]);
  }
}

/// One refuel point being edited.
class _PointRow {
  _PointRow({this.id, String place = '', this.stationId, String km = '', String litres = '', String notes = ''})
      : place = TextEditingController(text: place),
        km = TextEditingController(text: km),
        litres = TextEditingController(text: litres),
        notes = TextEditingController(text: notes);
  final String? id;
  String? stationId;
  final TextEditingController place;
  final TextEditingController km;
  final TextEditingController litres;
  final TextEditingController notes;
  final key = UniqueKey();

  void dispose() {
    place.dispose();
    km.dispose();
    litres.dispose();
    notes.dispose();
  }
}

String _numText(double? v) => v == null ? '' : (v == v.roundToDouble() ? v.round().toString() : '$v');
double? _parse(String s) => s.trim().isEmpty ? null : double.tryParse(s.trim().replaceAll(',', ''));

class RoutePlanEditScreen extends ConsumerStatefulWidget {
  const RoutePlanEditScreen({super.key, required this.route});
  final Json route;

  @override
  ConsumerState<RoutePlanEditScreen> createState() => _RoutePlanEditScreenState();
}

class _RoutePlanEditScreenState extends ConsumerState<RoutePlanEditScreen> with SheetSubmit {
  late final TextEditingController _total;
  late final List<_PointRow> _points;

  @override
  void initState() {
    super.initState();
    _total = TextEditingController(text: _numText(widget.route.number('plannedFuelLitres')));
    _points = [
      for (final p in widget.route.list('refuelPoints'))
        _PointRow(
          id: p.str('id'), place: p.str('locationName') ?? '', stationId: p.str('stationId'),
          km: _numText(p.number('distanceFromOriginKm')), litres: _numText(p.number('expectedLitres')), notes: p.str('notes') ?? '',
        ),
    ];
  }

  @override
  void dispose() {
    _total.dispose();
    for (final p in _points) {
      p.dispose();
    }
    super.dispose();
  }

  double get _pointsLitres => _points.fold(0, (t, p) => t + (_parse(p.litres.text) ?? 0));

  void _move(int i, int d) {
    final j = i + d;
    if (j < 0 || j >= _points.length) return;
    setState(() {
      final p = _points.removeAt(i);
      _points.insert(j, p);
    });
  }

  void _save() {
    final tr = ref.read(trProvider);
    final total = _parse(_total.text);
    if (_total.text.trim().isNotEmpty && (total == null || total <= 0)) return fail(tr('Total fuel must be above zero, or empty to use the sum of the refuel points'));
    for (final (i, p) in _points.indexed) {
      if (p.place.text.trim().isEmpty) return fail('${tr('Refuel point')} ${i + 1}: ${tr('give the place')}');
      if (p.litres.text.trim().isNotEmpty && _parse(p.litres.text) == null) return fail('${tr('Refuel point')} ${i + 1}: ${tr('Enter a number')}');
      if (p.km.text.trim().isNotEmpty && _parse(p.km.text) == null) return fail('${tr('Refuel point')} ${i + 1}: ${tr('Enter a number')}');
    }
    if (total != null && _pointsLitres > total + 0.01) return fail('${tr('The refuel points add up to more than the total')} (${fmtNum(_pointsLitres, decimals: 0)} / ${fmtNum(total, decimals: 0)} L)');
    final body = {
      'plannedFuelLitres': total,
      'refuelPoints': [
        for (final p in _points)
          {
            if (p.id != null) 'id': p.id,
            'locationName': p.place.text.trim(),
            'stationId': p.stationId,
            'distanceFromOriginKm': _parse(p.km.text),
            'expectedLitres': _parse(p.litres.text),
            'notes': p.notes.text.trim().isEmpty ? null : p.notes.text.trim(),
          },
      ],
    };
    submitWith(() async {
      final res = await ref.read(apiProvider).put(FuelApi.routePlan(widget.route.str('id')!), body);
      await reloadAfterChange(ref, fuelRoutesResource, fuelRoutesProvider);
      return res;
    }, successMessage: tr('Route fuel plan saved'));
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final r = widget.route;
    final stations = ref.watch(fuelStationsProvider).value ?? const <Json>[];
    final total = _parse(_total.text);
    final pointsLitres = _pointsLitres;
    final over = total != null && pointsLitres > total + 0.01;
    final muted = Theme.of(context).colorScheme.onSurfaceVariant;
    return Scaffold(
      appBar: AppBar(title: Text(r.str('name') ?? tr('Route fuel'))),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 32), children: [
        Text([
          [r.str('origin'), r.str('destination')].whereType<String>().join(' → '),
          if (r.number('distanceKm') != null) '${fmtNum(r.number('distanceKm'), decimals: 0)} km',
          if (r.number('expectedFromDistanceLitres') != null) '${tr('about')} ${fmtNum(r.number('expectedFromDistanceLitres'), decimals: 0)} L ${tr('by distance')}',
        ].where((x) => x.isNotEmpty).join(' · '), style: TextStyle(color: muted)),
        const SizedBox(height: 14),
        TextField(
          key: const Key('route-total'),
          controller: _total,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(
            labelText: tr('Total fuel for the trip (litres)'), suffixText: 'L',
            helperText: tr('What every new trip on this route is allocated. Empty = the sum of the refuel points.'), helperMaxLines: 3,
          ),
        ),
        const SizedBox(height: 10),
        Wrap(spacing: 6, runSpacing: 6, children: [
          Tag('${tr('At refuel points')}: ${fmtNum(pointsLitres, decimals: 0)} L', color: Accents.blue),
          if (total != null && !over) Tag('${tr('not at a point')}: ${fmtNum(total - pointsLitres, decimals: 0)} L', color: total - pointsLitres > 0 ? Accents.amber : Accents.green),
          if ((r.number('upcomingTrips') ?? 0) > 0) Tag('${fmtNum(r.number('upcomingTrips'), decimals: 0)} ${tr('upcoming trips will follow')}', color: Accents.violet),
        ]),
        if (over) ...[const SizedBox(height: 10), AlertStrip(tone: AlertTone.error, message: tr('The refuel points add up to more than the total'))],
        SectionHeader(tr('Refuelling points, in order')),
        if (_points.isEmpty) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(tr('No refuel points yet. Add where trucks fill on this route.'), style: TextStyle(color: muted))),
        for (final (i, p) in _points.indexed)
          Card(
            key: p.key,
            margin: const EdgeInsets.only(bottom: 10),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 8, 8, 12),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Row(children: [
                  CircleAvatar(radius: 13, child: Text('${i + 1}', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800))),
                  const Spacer(),
                  IconButton(tooltip: tr('Earlier'), onPressed: i == 0 ? null : () => _move(i, -1), icon: const Icon(Iconsax.arrow_up_2, size: 18)),
                  IconButton(tooltip: tr('Later'), onPressed: i == _points.length - 1 ? null : () => _move(i, 1), icon: const Icon(Iconsax.arrow_down_1, size: 18)),
                  IconButton(
                    key: Key('remove-point-$i'),
                    tooltip: tr('Remove'),
                    onPressed: () => setState(() => _points.removeAt(i).dispose()),
                    icon: Icon(Iconsax.trash, size: 18, color: Theme.of(context).colorScheme.error),
                  ),
                ]),
                DropdownButtonFormField<String>(
                  initialValue: stations.any((s) => s.str('id') == p.stationId) ? p.stationId : null,
                  isExpanded: true,
                  decoration: InputDecoration(labelText: tr('Station')),
                  items: [
                    DropdownMenuItem<String>(value: null, child: Text(tr('No station (place only)'))),
                    for (final s in stations) DropdownMenuItem<String>(value: s.str('id'), child: Text([s.str('name'), s.str('region')].whereType<String>().join(' · '), overflow: TextOverflow.ellipsis)),
                  ],
                  onChanged: (v) => setState(() {
                    p.stationId = v;
                    final st = stations.where((s) => s.str('id') == v).firstOrNull;
                    if (st != null && p.place.text.trim().isEmpty) p.place.text = st.str('region') ?? st.str('name') ?? '';
                  }),
                ),
                const SizedBox(height: 8),
                TextField(controller: p.place, decoration: InputDecoration(labelText: '${tr('Place')} *')),
                const SizedBox(height: 8),
                Row(children: [
                  Expanded(child: TextField(controller: p.km, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: tr('Km from start'), suffixText: 'km'))),
                  const SizedBox(width: 10),
                  Expanded(child: TextField(key: Key('point-litres-$i'), controller: p.litres, keyboardType: const TextInputType.numberWithOptions(decimal: true), onChanged: (_) => setState(() {}), decoration: InputDecoration(labelText: tr('Litres'), suffixText: 'L'))),
                ]),
                const SizedBox(height: 8),
                TextField(controller: p.notes, decoration: InputDecoration(labelText: tr('Note for drivers and the fuel team'))),
              ]),
            ),
          ),
        OutlinedButton.icon(
          key: const Key('add-refuel-point'),
          onPressed: () => setState(() => _points.add(_PointRow())),
          icon: const Icon(Iconsax.add_circle),
          label: Text(tr('Add refuel point')),
        ),
        const SizedBox(height: 20),
        submitArea(tr('Save fuel plan'), over ? () => fail(tr('The refuel points add up to more than the total')) : _save),
      ]),
    );
  }
}
