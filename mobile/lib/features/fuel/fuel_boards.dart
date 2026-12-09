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
import '../../widgets/ui.dart';
import 'fuel_data.dart';
import 'fuel_form.dart';
import 'fuel_home.dart';
import 'fuel_loss.dart';

export 'fuel_home.dart' show FuelHomeTab;

String _l(num? v) => v == null ? '—' : '${fmtNum(v, decimals: 0)} L';
String _hours(Tr tr, num? h) => h == null ? '—' : h < 24 ? '${fmtNum(h, decimals: 1)} h' : '${fmtNum(h / 24, decimals: 1)} ${tr('days')}';
void _push(BuildContext context, Widget screen) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));

/// Header button that opens the Fuel module for managers, finance and HR
/// whose home tab is something else.
class FuelHeroAction extends ConsumerWidget {
  const FuelHeroAction({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(sessionProvider);
    if (!s.fuelAny || !s.moduleOn('fuel')) return const SizedBox.shrink();
    return HeroAction(
      icon: Iconsax.gas_station,
      tooltip: ref.watch(trProvider)('Fuel'),
      onPressed: () => _push(context, (s.fuelOps || s.fuelFinance) ? const FuelHomeTab(standalone: true) : const LossCasesScreen()),
    );
  }
}

/* ── Fuel prep ───────────────────────────────────────────────────────────── */

const _prepViews = [('TO_PREPARE', 'To prepare'), ('PREPARED', 'Prepared'), ('ISSUED', 'Issued'), ('', 'All')];

/// Booked and pre-departure trucks: what each needs, prepare the fuel, then
/// fill the truck (depot issue or station fill) or cancel.
class FuelPrepScreen extends ConsumerStatefulWidget {
  const FuelPrepScreen({super.key, this.asTab = false});
  final bool asTab;

  @override
  ConsumerState<FuelPrepScreen> createState() => _FuelPrepScreenState();
}

class _FuelPrepScreenState extends ConsumerState<FuelPrepScreen> {
  String _view = 'TO_PREPARE';
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Fuel prep')), automaticallyImplyLeading: !widget.asTab),
      body: AsyncBody<Json>(
        skeletonHeader: false,
        value: ref.watch(fuelPrepProvider),
        resource: fuelPrepResource,
        provider: fuelPrepProvider,
        onRefresh: () async => ref.invalidate(fuelPrepProvider),
        builder: (d) {
          final all = d.list('rows');
          final counts = d.obj('counts') ?? const {};
          final needle = _q.trim().toLowerCase();
          final rows = all.where((r) => (_view.isEmpty || r.str('fuelStatus') == _view) && (needle.isEmpty || '${r.str('number')} ${r.str('horseReg')} ${r.str('driverName')} ${r.str('routeName')}'.toLowerCase().contains(needle))).toList();
          return ListView(padding: EdgeInsets.fromLTRB(16, 8, 16, widget.asTab ? 120 : 24), children: [
            SearchField(hint: tr('Truck, trip, driver, route'), onChanged: (v) => setState(() => _q = v)),
            const SizedBox(height: 10),
            FilterPills<String>(
              options: _prepViews.map((v) => v.$1).toList(),
              value: _view,
              label: (v) => tr(_prepViews.firstWhere((x) => x.$1 == v).$2),
              counts: {'TO_PREPARE': (counts.number('toPrepare') ?? 0).round(), 'PREPARED': (counts.number('prepared') ?? 0).round(), 'ISSUED': (counts.number('issued') ?? 0).round(), '': all.length},
              onChanged: (v) => setState(() => _view = v),
            ),
            const SizedBox(height: 8),
            if (rows.isEmpty) EmptyView(title: tr('Nothing here'), subtitle: tr('No trucks waiting for fuel in this view.'), icon: Iconsax.gas_station),
            for (final (i, r) in rows.indexed)
              Padding(padding: const EdgeInsets.only(bottom: 8), child: _PrepCard(row: r).animateIn(i)),
          ]);
        },
      ),
    );
  }
}

Color _prepColor(String? s) => switch (s) { 'ISSUED' => Accents.green, 'PREPARED' => Accents.blue, _ => Accents.amber };

class _PrepCard extends ConsumerWidget {
  const _PrepCard({required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final r = row;
    final station = r.obj('suggestedStation');
    final flags = (r['flags'] as List?)?.cast<String>() ?? const [];
    return TileCard(
      icon: r.str('kind') == 'BOOKING' ? Iconsax.calendar_tick : Iconsax.truck,
      iconColor: _prepColor(r.str('fuelStatus')),
      title: '${r.str('horseReg') ?? '—'} · ${r.str('number') ?? ''}',
      subtitle: [
        r.str('driverName') ?? tr('No driver'),
        r.str('routeName') ?? r.str('clientName') ?? tr('Route not known yet'),
        if (station != null) '${tr('at')} ${station.str('name')}',
      ].join(' · '),
      trailing: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.end, children: [
        Text(_l(r.number('litresToIssue')), style: const TextStyle(fontWeight: FontWeight.w900)),
        const SizedBox(height: 4),
        Tag(tr(_prepViews.firstWhere((v) => v.$1 == r.str('fuelStatus'), orElse: () => ('', r.str('fuelStatus') ?? '')).$2), color: _prepColor(r.str('fuelStatus'))),
      ]),
      footer: flags.isEmpty && r.number('estimatedCost') == null
          ? null
          : Wrap(spacing: 6, runSpacing: 6, children: [
              if (r.number('estimatedCost') != null) Tag('≈ ${fmtMoney(r.number('estimatedCost'), r.str('currency'))}', color: Accents.slate, icon: Iconsax.money_4),
              for (final f in flags) Tag(tr.code(f), color: Accents.amber, icon: Iconsax.info_circle),
            ]),
      onTap: () => showActionSheet<void>(context, title: '${r.str('horseReg') ?? ''} · ${r.str('number') ?? ''}', builder: (_) => _PrepSheet(row: r)),
    );
  }
}

class _PrepSheet extends ConsumerWidget {
  const _PrepSheet({required this.row});
  final Json row;

  Future<void> _done(BuildContext context, WidgetRef ref, bool saved) async {
    if (!saved) return;
    if (context.mounted) Navigator.of(context).maybePop();
    await reloadAfterChange(ref, fuelPrepResource, fuelPrepProvider);
  }

  Future<void> _prepare(BuildContext context, WidgetRef ref) async {
    final tr = ref.read(trProvider);
    final method = await showActionSheet<String>(context, title: tr('Prepare fuel from'), builder: (ctx) => Column(children: [
      for (final (m, label) in prepMethods)
        ListTile(contentPadding: EdgeInsets.zero, leading: Icon(m == 'DEPOT' ? Iconsax.building_4 : m == 'CASH' ? Iconsax.money_4 : m == 'CARD' ? Iconsax.card : m == 'VOUCHER' ? Iconsax.ticket : Iconsax.shop), title: Text(tr(label)), onTap: () => Navigator.of(ctx).pop(m)),
    ]));
    if (method == null || !context.mounted) return;
    List<Json> stations = const [];
    List<Json> depots = const [];
    try {
      if (method == 'DEPOT') {
        depots = await ref.read(fuelDepotsProvider.future);
      } else if (method == 'CREDIT_STATION' || method == 'CASH') {
        stations = (await ref.read(fuelStationsProvider.future)).where((s) => method != 'CREDIT_STATION' || ((s['paymentTerms'] as List?)?.contains('CREDIT') ?? false)).toList();
      }
    } catch (_) {}
    if (!context.mounted) return;
    final suggested = row.obj('suggestedStation')?.str('id');
    final saved = await openFuelForm(
      context,
      ref,
      title: '${tr('Prepare fuel')} · ${tr(prepMethodLabel(method))}',
      intro: '${row.str('horseReg') ?? ''} · ${tr('planned')} ${_l(row.number('plannedLitres'))} · ${tr('tank')} ${_l(row.number('tankCapacity'))}',
      fields: [
        if (method == 'DEPOT') FuelField('depotId', 'Depot', kind: FuelFieldKind.choice, required: true, options: [for (final d in depots) (d.str('id') ?? '', '${d.str('name')} · ${_l(d.number('balanceL'))}')]),
        if (method == 'CREDIT_STATION' || method == 'CASH')
          FuelField('stationId', 'Station', kind: FuelFieldKind.choice, required: true, initial: stations.any((s) => s.str('id') == suggested) ? suggested : null, options: [for (final s in stations) (s.str('id') ?? '', s.str('name') ?? '')]),
        FuelField('litresToIssue', 'Litres to issue', kind: FuelFieldKind.number, required: true, suffix: 'L', initial: row.number('litresToIssue')),
        FuelField('tankLitres', 'Litres already in the tank', kind: FuelFieldKind.number, suffix: 'L', initial: row.number('tankLitres')),
        FuelField('pricePerLitre', 'Price per litre', kind: FuelFieldKind.number, initial: row.number('pricePerLitre'), help: 'Empty = the station or depot price on file'),
        const FuelField('note', 'Note', kind: FuelFieldKind.multiline),
      ],
      submitLabel: 'Prepare',
      successMessage: 'Fuel prepared',
      onSubmit: (v) => ref.read(apiProvider).post(FuelApi.prep(), {
        'method': method,
        if (row.str('tripId') != null) 'tripId': row.str('tripId') else 'bookingId': row.str('bookingId'),
        'plannedLitres': row.number('plannedLitres'),
        ...v,
      }),
    );
    if (context.mounted) await _done(context, ref, saved);
  }

  Future<void> _issue(BuildContext context, WidgetRef ref, Json prep) async {
    final saved = await openFuelForm(
      context,
      ref,
      title: 'Fill the truck',
      intro: '${ref.read(trProvider)(prepMethodLabel(prep.str('method')))} · ${_l(prep.number('litresToIssue'))}',
      fields: [
        FuelField('litres', 'Litres filled', kind: FuelFieldKind.number, required: true, suffix: 'L', initial: prep.number('litresToIssue')),
        const FuelField('odometer', 'Odometer', kind: FuelFieldKind.number, suffix: 'km'),
        const FuelField('tankLevelBefore', 'Tank before filling', kind: FuelFieldKind.number, suffix: 'L'),
        const FuelField('tankLevelAfter', 'Tank after filling', kind: FuelFieldKind.number, suffix: 'L'),
        if (prep.str('method') == 'VOUCHER') const FuelField('voucherNumber', 'Voucher number', required: true),
        if (prep.str('method') != 'DEPOT') FuelField('pricePerLitre', 'Price per litre', kind: FuelFieldKind.number, initial: prep.number('pricePerLitre')),
      ],
      submitLabel: 'Record fill',
      successMessage: 'Fuel issued',
      onSubmit: (v) => ref.read(apiProvider).post(FuelApi.issuePrep(prep.str('id')!), v),
    );
    if (context.mounted) await _done(context, ref, saved);
  }

  Future<void> _cancel(BuildContext context, WidgetRef ref, Json prep) async {
    final saved = await openFuelForm(
      context,
      ref,
      title: 'Cancel prepared fuel',
      fields: const [FuelField('reason', 'Reason', kind: FuelFieldKind.multiline, required: true)],
      submitLabel: 'Cancel it',
      successMessage: 'Prepared fuel cancelled',
      danger: true,
      onSubmit: (v) => ref.read(apiProvider).post(FuelApi.cancelPrep(prep.str('id')!), v),
    );
    if (context.mounted) await _done(context, ref, saved);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final s = ref.watch(sessionProvider);
    final r = row;
    final prep = r.obj('prep');
    final prepared = prep?.str('status') == 'PREPARED';
    final canPrep = s.can('fleet.fuel.prep');
    final canIssue = canPrep || s.can('fleet.fuel.issue');
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      InfoGrid(children: [
        InfoTile(label: tr('Driver'), value: r.str('driverName') ?? '—', icon: Iconsax.user),
        InfoTile(label: tr('When'), value: fmtDateTime(r.date('when'), lang: tr.lang), icon: Iconsax.calendar_1),
        InfoTile(label: tr('Distance'), value: r.number('distanceKm') == null ? '—' : '${fmtNum(r.number('distanceKm'), decimals: 0)} km', icon: Iconsax.routing),
        InfoTile(label: tr('Rate'), value: r.number('litresPer100Km') == null ? '—' : '${fmtNum(r.number('litresPer100Km'))} L/100km', icon: Iconsax.speedometer),
        InfoTile(label: tr('Needs (with reserve)'), value: _l(r.number('plannedLitres')), icon: Iconsax.gas_station),
        InfoTile(label: tr('Already issued'), value: _l(r.number('issuedLitres')), icon: Iconsax.tick_circle),
        InfoTile(label: tr('To issue'), value: _l(r.number('litresToIssue')), icon: Iconsax.box_tick),
        InfoTile(label: tr('Estimated cost'), value: r.number('estimatedCost') == null ? '—' : fmtMoney(r.number('estimatedCost'), r.str('currency')), icon: Iconsax.money_4),
      ]),
      if (r.obj('suggestedStation') != null) ...[
        const SizedBox(height: 8),
        InfoTile(label: tr('Suggested station'), value: '${r.obj('suggestedStation')!.str('name')}${r.number('pricePerLitre') == null ? '' : ' · ${fmtNum(r.number('pricePerLitre'), decimals: 0)} ${r.str('currency')}/L'}', icon: Iconsax.shop),
      ],
      if (prep != null) ...[
        const SizedBox(height: 8),
        AlertStrip(
          tone: prepared ? AlertTone.info : AlertTone.success,
          message: '${tr(prepared ? 'Prepared' : 'Issued')}: ${_l(prep.number('litresToIssue'))} · ${tr(prepMethodLabel(prep.str('method')))}${prep.number('estimatedCost') == null ? '' : ' · ${fmtMoney(prep.number('estimatedCost'), prep.str('currency'))}'}',
        ),
      ],
      if (r.str('kind') == 'BOOKING' && prepared) ...[
        const SizedBox(height: 8),
        AlertStrip(tone: AlertTone.warning, message: tr('Fuel is issued to a trip: allocate the booked truck to a trip first.')),
      ],
      const SizedBox(height: 14),
      if (canPrep && prep == null && r.str('fuelStatus') == 'TO_PREPARE') FilledButton.icon(onPressed: () => _prepare(context, ref), icon: const Icon(Iconsax.box_tick), label: Text(tr('Prepare fuel'))),
      if (prepared && canIssue && r.str('tripId') != null) FilledButton.icon(onPressed: () => _issue(context, ref, prep!), icon: const Icon(Iconsax.gas_station), label: Text(tr('Fill the truck'))),
      if (prepared && canPrep) ...[
        const SizedBox(height: 8),
        OutlinedButton.icon(onPressed: () => _cancel(context, ref, prep!), icon: const Icon(Iconsax.close_circle), label: Text(tr('Cancel prepared fuel'))),
      ],
    ]);
  }
}

/* ── Loaded, no fuel ─────────────────────────────────────────────────────── */

/// Trucks loaded with no fuel issued yet (red / amber by hours), and trucks
/// on route with no fuel update for too long.
class LoadedNoFuelScreen extends ConsumerStatefulWidget {
  const LoadedNoFuelScreen({super.key, this.stale = false});
  final bool stale;

  @override
  ConsumerState<LoadedNoFuelScreen> createState() => _LoadedNoFuelScreenState();
}

class _LoadedNoFuelScreenState extends ConsumerState<LoadedNoFuelScreen> {
  late bool _stale = widget.stale;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Loaded, no fuel'))),
      body: AsyncBody<Json>(
        skeletonHeader: false,
        value: ref.watch(loadedNoFuelProvider),
        resource: loadedNoFuelResource,
        provider: loadedNoFuelProvider,
        onRefresh: () async => ref.invalidate(loadedNoFuelProvider),
        builder: (d) {
          final t = d.obj('thresholds') ?? const {};
          final rows = d.list(_stale ? 'stale' : 'noFuel');
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 24), children: [
            FilterPills<bool>(
              options: const [false, true],
              value: _stale,
              label: (v) => tr(v ? 'No fuel update' : 'No fuel issued'),
              counts: {false: d.list('noFuel').length, true: d.list('stale').length},
              onChanged: (v) => setState(() => _stale = v),
            ),
            const SizedBox(height: 6),
            Text(
              _stale
                  ? '${tr('On route with no fill or tank reading for')} ${fmtNum(t.number('noUpdateHours'), decimals: 0)} h+'
                  : '${tr('Amber after')} ${fmtNum(t.number('amberHours'), decimals: 0)} h · ${tr('red after')} ${fmtNum(t.number('redHours'), decimals: 0)} h',
              style: TextStyle(fontSize: 12.5, color: Theme.of(context).colorScheme.onSurfaceVariant),
            ),
            const SizedBox(height: 10),
            if (rows.isEmpty) EmptyView(title: tr('All clear'), subtitle: tr(_stale ? 'Every truck on route has a recent fuel update.' : 'Every loaded truck has fuel.'), icon: Iconsax.tick_circle),
            for (final (i, r) in rows.indexed)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: TileCard(
                  icon: _stale ? Iconsax.timer_1 : Iconsax.danger,
                  iconColor: _stale ? Accents.amber : switch (r.str('level')) { 'RED' => Accents.red, 'AMBER' => Accents.amber, _ => Accents.blue },
                  title: '${r.str('horseReg') ?? '—'} · ${r.str('number') ?? ''}',
                  subtitle: [
                    r.str('driverName') ?? tr('No driver'),
                    r.str('routeName') ?? '',
                    if (r.str('lastLocation') != null) r.str('lastLocation')!,
                    if (r.obj('pendingRequest') != null) tr('Fuel request waiting'),
                  ].where((x) => x.isNotEmpty).join(' · '),
                  trailing: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.end, children: [
                    Text(_hours(tr, r.number(_stale ? 'hoursSinceFuelUpdate' : 'hoursSinceLoaded')), style: const TextStyle(fontWeight: FontWeight.w900)),
                    Text(tr(_stale ? 'since fuel' : 'since loaded'), style: const TextStyle(fontSize: 11.5)),
                  ]),
                ).animateIn(i),
              ),
          ]);
        },
      ),
    );
  }
}

/* ── On route ────────────────────────────────────────────────────────────── */

/// Trucks on the road: the next refuel stop, the expected price there, and
/// whether that station gives credit or wants cash.
class OnRouteScreen extends ConsumerStatefulWidget {
  const OnRouteScreen({super.key});

  @override
  ConsumerState<OnRouteScreen> createState() => _OnRouteScreenState();
}

class _OnRouteScreenState extends ConsumerState<OnRouteScreen> {
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('On route'))),
      body: AsyncBody<Json>(
        skeletonHeader: false,
        value: ref.watch(onRouteProvider),
        resource: onRouteResource,
        provider: onRouteProvider,
        onRefresh: () async => ref.invalidate(onRouteProvider),
        builder: (d) {
          final c = d.obj('counts') ?? const {};
          final needle = _q.trim().toLowerCase();
          final rows = d.list('rows').where((r) => needle.isEmpty || '${r.str('number')} ${r.str('horseReg')} ${r.str('driverName')} ${r.str('routeName')} ${r.obj('nextStop')?.obj('station')?.str('name')}'.toLowerCase().contains(needle)).toList();
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 24), children: [
            SearchField(hint: tr('Truck, trip, driver, station'), onChanged: (v) => setState(() => _q = v)),
            const SizedBox(height: 10),
            Wrap(spacing: 6, runSpacing: 6, children: [
              Tag('${fmtNum(c.number('trips'), decimals: 0)} ${tr('on route')}', color: Accents.teal, icon: Iconsax.routing),
              Tag('${fmtNum(c.number('creditStops'), decimals: 0)} ${tr('next stop on credit')}', color: Accents.violet, icon: Iconsax.card),
              if ((c.number('offPlanFills') ?? 0) > 0) Tag('${fmtNum(c.number('offPlanFills'), decimals: 0)} ${tr('fills off the plan')}', color: Accents.amber, icon: Iconsax.info_circle),
              if ((c.number('noPlan') ?? 0) > 0) Tag('${fmtNum(c.number('noPlan'), decimals: 0)} ${tr('with no refuel plan')}', color: Accents.red, icon: Iconsax.danger),
            ]),
            const SizedBox(height: 10),
            if (rows.isEmpty) EmptyView(title: tr('No trucks on route'), icon: Iconsax.routing),
            for (final (i, r) in rows.indexed) Padding(padding: const EdgeInsets.only(bottom: 8), child: _OnRouteCard(row: r).animateIn(i)),
          ]);
        },
      ),
    );
  }
}

class _OnRouteCard extends ConsumerWidget {
  const _OnRouteCard({required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final r = row;
    final next = r.obj('nextStop');
    final st = next?.obj('station');
    final term = st?.str('defaultTerm');
    final stops = r.list('stops');
    return TileCard(
      icon: Iconsax.truck_fast,
      iconColor: next == null ? (r.str('planSource') == 'NONE' ? Accents.red : Accents.green) : termColor(term),
      title: '${r.str('horseReg') ?? '—'} · ${r.str('number') ?? ''}',
      subtitle: next == null
          ? (r.str('planSource') == 'NONE' ? tr('No refuel plan for this route') : tr('All planned stops done'))
          : '${tr('Next')}: ${st?.str('name') ?? next.str('locationName') ?? '—'}${next.str('locationName') != null && st?.str('name') != null ? ' (${next.str('locationName')})' : ''}',
      trailing: next?.number('pricePerLitre') == null
          ? Text('${r.number('stopsDone')?.round() ?? 0}/${stops.length}', style: const TextStyle(fontWeight: FontWeight.w900))
          : Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.end, children: [
              Text('${fmtNum(next!.number('pricePerLitre'), decimals: 0)} ${next.str('currency') ?? ''}/L', style: const TextStyle(fontWeight: FontWeight.w900)),
              if (term != null) ...[const SizedBox(height: 4), Tag(tr(termLabel[term] ?? term), color: termColor(term))],
            ]),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        if (r.str('driverName') != null) Tag(r.str('driverName')!, color: Accents.slate, icon: Iconsax.user),
        Tag('${_l(r.number('issuedLitres'))} / ${_l(r.number('allocatedLitres'))}', color: Accents.teal, icon: Iconsax.gas_station),
        if (r.number('tankLitres') != null) Tag('${tr('tank')} ${_l(r.number('tankLitres'))}', color: Accents.blue),
        if (next?.number('expectedLitres') != null) Tag('${tr('expected')} ${_l(next!.number('expectedLitres'))}${next.number('expectedCost') == null ? '' : ' · ${fmtMoneyCompact(next.number('expectedCost'), next.str('currency'))}'}', color: Accents.violet),
        if (st?.str('creditAlert') != null) Tag(tr(st!.str('creditAlert') == 'OVER' ? 'Credit limit passed' : 'Credit nearly used'), color: Accents.red, icon: Iconsax.danger),
        if (r.list('offPlan').isNotEmpty) Tag('${r.list('offPlan').length} ${tr('off-plan fills')}', color: Accents.amber),
      ]),
      onTap: () => showActionSheet<void>(context, title: '${r.str('horseReg') ?? ''} · ${r.str('routeName') ?? ''}', builder: (_) => _StopsSheet(row: r)),
    );
  }
}

class _StopsSheet extends ConsumerWidget {
  const _StopsSheet({required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (row.str('lastLocation') != null) InfoTile(label: tr('Last reported'), value: row.str('lastLocation')!, icon: Iconsax.location),
      const SizedBox(height: 8),
      if (row.list('stops').isEmpty) Text(tr('No refuel plan for this route'), style: TextStyle(color: scheme.onSurfaceVariant)),
      for (final s in row.list('stops'))
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(s.flag('done') ? Iconsax.tick_circle : Iconsax.record_circle, color: s.flag('done') ? Accents.green : scheme.outline, size: 22),
            const SizedBox(width: 10),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${s.number('sequence')?.round() ?? ''}. ${s.obj('station')?.str('name') ?? s.str('locationName') ?? '—'}', style: const TextStyle(fontWeight: FontWeight.w800)),
                Text(
                  [
                    if (s.str('locationName') != null) s.str('locationName')!,
                    if (s.number('expectedLitres') != null) '${tr('expected')} ${_l(s.number('expectedLitres'))}',
                    if (s.number('pricePerLitre') != null) '${fmtNum(s.number('pricePerLitre'), decimals: 0)} ${s.str('currency') ?? ''}/L',
                    if (s.obj('station')?.str('defaultTerm') != null) tr(termLabel[s.obj('station')!.str('defaultTerm')] ?? ''),
                    if (s.obj('fill') != null) '${tr('filled')} ${_l(s.obj('fill')!.number('litres'))} · ${fmtDate(s.obj('fill')!.date('at'), lang: tr.lang)}',
                  ].join(' · '),
                  style: TextStyle(fontSize: 12.5, color: scheme.onSurfaceVariant),
                ),
                for (final c in s.obj('station')?.list('contacts') ?? const <Json>[])
                  if (c.str('phone') != null)
                    TextButton.icon(
                      style: TextButton.styleFrom(padding: EdgeInsets.zero, visualDensity: VisualDensity.compact),
                      onPressed: () => callNumber(c.str('phone')!),
                      icon: const Icon(Iconsax.call, size: 16),
                      label: Text('${c.str('name') ?? tr('Call')} · ${c.str('phone')}'),
                    ),
              ]),
            ),
          ]),
        ),
      if (row.list('offPlan').isNotEmpty) ...[
        const SizedBox(height: 4),
        Text(tr('Fills off the plan'), style: const TextStyle(fontWeight: FontWeight.w800)),
        for (final f in row.list('offPlan')) Text('${f.str('stationName') ?? '—'} · ${_l(f.number('litres'))} · ${fmtMoney(f.number('amount'), f.str('currency'))} · ${fmtDate(f.date('at'), lang: tr.lang)}'),
      ],
    ]);
  }
}
