import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/search_picker.dart';
import '../../widgets/ui.dart';

/// A number the system made up (SHP-YYYYMM-0001): temporary until the TC types
/// the one from the company's other system.
bool isAutoShipmentNumber(String? n) => RegExp(r'^SHP-\d{6}-\d{4}$').hasMatch(n ?? '');

/// A booked truck's shipment opens before its route is known: the TC adds it.
bool needsRouteDetails(Json trip) =>
    trip.str('status') == 'ALLOCATED' &&
    (trip.str('loadingLocationId') == null || trip.str('destinationLocationId') == null || trip.str('cargoTypeId') == null);

/// The shipment side of a cargo trip, on the trip screen: the shipment number
/// (typed to match the other system), the client's order number, the route
/// details a booked truck still needs, and what the shipment cost on the road.
class ShipmentPanel extends ConsumerWidget {
  const ShipmentPanel({super.key, required this.trip, required this.onChanged});
  final Json trip;
  final Future<void> Function() onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final status = trip.str('status') ?? '';
    final open = !const {'CLOSED', 'CANCELLED'}.contains(status);
    final canEdit = open && session.can('fleet.cargo.allocate');
    final id = trip.str('id')!;
    final number = trip.str('shipmentNumber');
    final auto = isAutoShipmentNumber(number);

    Future<void> edit({required String field, required String title, String? initial}) async {
      final value = await askText(context, title: title, confirm: tr('Save'), initial: initial);
      if (value == null) return;
      final v = value.trim().toUpperCase();
      if (field == 'shipmentNumber' && v.isEmpty) return;
      try {
        await ref.read(apiProvider).patch('/fleet/cargo/shipments/$id', {field: v.isEmpty ? null : v});
        if (context.mounted) showMessage(context, field == 'shipmentNumber' ? '${tr('Shipment No.')} $v ${tr('saved')}' : tr('Order No. saved'));
        await onChanged();
      } catch (e) {
        if (context.mounted) showMessage(context, e.toString(), error: true);
      }
    }

    return SectionCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        _NumberRow(
          icon: Iconsax.box,
          label: tr('Shipment No.'),
          value: number ?? '—',
          muted: auto,
          tag: auto ? Tag(tr('Temporary'), color: Accents.amber, icon: Iconsax.warning_2) : null,
          action: !canEdit
              ? null
              : auto
                  ? FilledButton.tonal(
                      onPressed: () => edit(field: 'shipmentNumber', title: tr('Shipment No. from your other system')),
                      style: FilledButton.styleFrom(minimumSize: const Size(0, 36)),
                      child: Text(tr('Enter')),
                    )
                  : IconButton(
                      tooltip: tr('Change the shipment number'),
                      onPressed: () => edit(field: 'shipmentNumber', title: tr('Shipment No.'), initial: number),
                      icon: const Icon(Iconsax.edit_2, size: 18),
                    ),
        ),
        if (auto && canEdit)
          Padding(
            padding: const EdgeInsets.only(left: 32, bottom: 4),
            child: Text(tr('Enter the number from your other system'), style: TextStyle(fontSize: 12, color: Accents.amber)),
          ),
        const Divider(height: 18),
        _NumberRow(
          icon: Iconsax.hashtag,
          label: tr('Order No.'),
          value: trip.str('referenceNumber') ?? tr('not added'),
          muted: trip.str('referenceNumber') == null,
          action: !canEdit
              ? null
              : IconButton(
                  tooltip: tr('Order No.'),
                  onPressed: () => edit(field: 'referenceNumber', title: tr('Order No.'), initial: trip.str('referenceNumber')),
                  icon: const Icon(Iconsax.edit_2, size: 18),
                ),
        ),
        if (needsRouteDetails(trip)) ...[
          const SizedBox(height: 12),
          AlertStrip(
            tone: AlertTone.warning,
            icon: Iconsax.routing,
            message: tr('Booked truck — add the route, loading point, destination and cargo type. No need to create another trip.'),
          ),
          if (session.canAny(['fleet.cargo.allocate', 'fleet.trip.update'])) ...[
            const SizedBox(height: 8),
            FilledButton.icon(
              onPressed: () async {
                final done = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => RouteDetailsScreen(trip: trip)));
                if (done == true) await onChanged();
              },
              icon: const Icon(Iconsax.routing, size: 18),
              label: Text(tr('Add route details')),
            ),
          ],
        ],
        const SizedBox(height: 10),
        OutlinedButton.icon(
          onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ShipmentActivityScreen(tripId: id, number: number ?? trip.str('number')))),
          icon: const Icon(Iconsax.receipt_text, size: 18),
          label: Text(tr('Activity: fines, expenses, fuel')),
        ),
      ]),
    );
  }
}

class _NumberRow extends StatelessWidget {
  const _NumberRow({required this.icon, required this.label, required this.value, this.muted = false, this.tag, this.action});
  final IconData icon;
  final String label;
  final String value;
  final bool muted;
  final Widget? tag;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Row(children: [
      Icon(icon, size: 20, color: scheme.primary),
      const SizedBox(width: 12),
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant, fontWeight: FontWeight.w600)),
          Wrap(spacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
            Text(value, style: TextStyle(fontSize: 17, fontWeight: FontWeight.w900, color: muted ? scheme.onSurfaceVariant : scheme.onSurface)),
            ?tag,
          ]),
        ]),
      ),
      ?action,
    ]);
  }
}

// ── Route details for a booked truck ────────────────────────────────────────

const _sizeLabel = {'LOOSE': 'Loose (no container)', 'C20': '20 ft container', 'C40': '40 ft container'};

final _routeChoicesProvider = FutureProvider.autoDispose<({List<Json> routes, List<Json> places, List<Json> types})>((ref) async {
  ref.watch(actingCompanyProvider);
  final api = ref.watch(apiProvider);
  final results = await Future.wait([
    api.get('/fleet/routes').then(asJsonList).catchError((_) => <Json>[]),
    api.get('/fleet/cargo/locations').then(asJsonList).catchError((_) => <Json>[]),
    api.get('/fleet/cargo/cargo-types').then(asJsonList).catchError((_) => <Json>[]),
  ]);
  return (
    routes: results[0].where((r) => r['isActive'] != false).toList(),
    places: results[1].where((l) => l['isActive'] != false).toList(),
    types: results[2].where((t) => t['isActive'] != false).toList(),
  );
});

/// PATCH /fleet/cargo/shipments/:id/route-details — the same shipment gets its
/// route, places, cargo and the shipment number from the other system.
class RouteDetailsScreen extends ConsumerStatefulWidget {
  const RouteDetailsScreen({super.key, required this.trip});
  final Json trip;

  @override
  ConsumerState<RouteDetailsScreen> createState() => _RouteDetailsScreenState();
}

class _RouteDetailsScreenState extends ConsumerState<RouteDetailsScreen> {
  late final _number = TextEditingController(text: isAutoShipmentNumber(widget.trip.str('shipmentNumber')) ? '' : widget.trip.str('shipmentNumber') ?? '');
  late final _container = TextEditingController(text: widget.trip.str('containerNumber') ?? '');
  String? _routeId;
  late String? _loadingId = widget.trip.str('loadingLocationId');
  late String? _destinationId = widget.trip.str('destinationLocationId');
  late String? _typeId = widget.trip.str('cargoTypeId');
  late String _size = widget.trip.str('containerSize') ?? 'LOOSE';
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _number.dispose();
    _container.dispose();
    super.dispose();
  }

  String? _placeFor(String? id, String? name, List<Json> list) {
    if (id != null && list.any((l) => l.str('id') == id)) return id;
    final want = (name ?? '').split(',').first.trim().toLowerCase();
    if (want.isEmpty) return null;
    return list.where((l) => (l.str('name') ?? '').trim().toLowerCase() == want).map((l) => l.str('id')).firstOrNull;
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    final number = _number.text.trim().toUpperCase();
    String? problem;
    if (number.isEmpty) {
      problem = tr('Enter the shipment number');
    } else if (_loadingId == null || _destinationId == null) {
      problem = tr('Pick the loading point and the destination');
    } else if (_typeId == null) {
      problem = tr('Pick the cargo type');
    } else if (_size != 'LOOSE' && _container.text.trim().isEmpty) {
      problem = tr('Enter the container number');
    }
    if (problem != null) return setState(() => _error = problem);
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await ref.read(apiProvider).patch('/fleet/cargo/shipments/${widget.trip.str('id')}/route-details', {
        'routeId': ?_routeId,
        'loadingLocationId': _loadingId,
        'destinationLocationId': _destinationId,
        'cargoTypeId': _typeId,
        'containerSize': _size,
        if (_size != 'LOOSE') 'containerNumber': _container.text.trim(),
        'shipmentNumber': number,
      });
      if (!mounted) return;
      showMessage(context, '$number: ${tr('route details added')}');
      Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final t = widget.trip;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Add route details'))),
      body: AsyncBody<({List<Json> routes, List<Json> places, List<Json> types})>(
        value: ref.watch(_routeChoicesProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(_routeChoicesProvider.future).then((_) {}),
        builder: (c) {
          final loading = c.places.where((l) => const {'LOADING_POINT', 'BOTH'}.contains(l.str('type') ?? 'BOTH')).toList();
          final dest = c.places.where((l) => const {'OFFLOADING_POINT', 'BOTH'}.contains(l.str('type') ?? 'BOTH')).toList();
          String place(Json l) => [l.str('name'), l.str('country')].whereType<String>().join(', ');
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
            AlertStrip(
              tone: AlertTone.info,
              message: [
                t.obj('vehicle')?.str('registrationNumber'),
                t.obj('client')?.str('name') ?? t.str('clientName'),
                if (t.date('expectedLoadingAt') != null) '${tr('to load on')} ${fmtDate(t.date('expectedLoadingAt'), lang: tr.lang)}',
              ].whereType<String>().join(' · '),
            ),
            const SizedBox(height: 14),
            TextField(
              controller: _number,
              textCapitalization: TextCapitalization.characters,
              decoration: InputDecoration(
                labelText: '${tr('Shipment No.')} *',
                prefixIcon: const Icon(Iconsax.box),
                helperText: isAutoShipmentNumber(t.str('shipmentNumber'))
                    ? '${tr('The number in your other system')} — ${tr('replaces the temporary')} ${t.str('shipmentNumber')}'
                    : tr('The number in your other system'),
                helperMaxLines: 2,
              ),
            ),
            const SizedBox(height: 14),
            SearchPickerField<String>(
              label: tr('Route (fills the places)'),
              icon: Iconsax.routing,
              noneLabel: tr('No route'),
              value: _routeId,
              options: [for (final r in c.routes) PickerOption(r.str('id')!, r.str('name') ?? '', subtitle: [r.str('origin'), r.str('destination')].whereType<String>().join(' → '))],
              onChanged: (id) => setState(() {
                _routeId = id;
                final r = c.routes.where((x) => x.str('id') == id).firstOrNull;
                if (r == null) return;
                _loadingId = _placeFor(r.str('originLocationId'), r.str('origin'), loading) ?? _loadingId;
                _destinationId = _placeFor(r.str('destinationLocationId'), r.str('destination'), dest) ?? _destinationId;
              }),
            ),
            const SizedBox(height: 12),
            SearchPickerField<String>(
              label: '${tr('Loading point')} *',
              icon: Iconsax.location,
              value: _loadingId,
              options: [for (final l in loading) PickerOption(l.str('id')!, place(l))],
              onChanged: (id) => setState(() => _loadingId = id),
            ),
            const SizedBox(height: 12),
            SearchPickerField<String>(
              label: '${tr('Destination')} *',
              icon: Iconsax.location_tick,
              value: _destinationId,
              options: [for (final l in dest) PickerOption(l.str('id')!, place(l))],
              onChanged: (id) => setState(() => _destinationId = id),
            ),
            const SizedBox(height: 12),
            SearchPickerField<String>(
              label: '${tr('Cargo type')} *',
              icon: Iconsax.box_1,
              value: _typeId,
              options: [for (final ty in c.types) PickerOption(ty.str('id')!, ty.str('name') ?? '')],
              onChanged: (id) => setState(() => _typeId = id),
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: _size,
              decoration: InputDecoration(labelText: tr('Cargo is'), prefixIcon: const Icon(Iconsax.box_2)),
              items: [for (final e in _sizeLabel.entries) DropdownMenuItem(value: e.key, child: Text(tr(e.value)))],
              onChanged: (v) => setState(() => _size = v ?? 'LOOSE'),
            ),
            if (_size != 'LOOSE') ...[
              const SizedBox(height: 12),
              TextField(controller: _container, textCapitalization: TextCapitalization.characters, decoration: InputDecoration(labelText: '${tr('Container number')} *')),
            ],
            if (_error != null) ...[const SizedBox(height: 12), AlertStrip(message: _error!, tone: AlertTone.error)],
            const SizedBox(height: 18),
            FilledButton(onPressed: _saving ? null : _save, child: Text(_saving ? tr('Saving…') : tr('Save route details'))),
          ]);
        },
      ),
    );
  }
}

// ── Activity: fines, expenses and fuel on the shipment ──────────────────────

final _activityProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async =>
    asJson(await ref.watch(apiProvider).get('/fleet/cargo/shipments/$id/activity', fresh: true)));

const _kindLook = {
  'FINE': ('Fines', Iconsax.judge, Accents.red),
  'EXPENSE': ('Expenses', Iconsax.money_send, Accents.amber),
  'FUEL': ('Fuel', Iconsax.gas_station, Accents.blue),
  'STATUS': ('Status', Iconsax.activity, Accents.slate),
};

class ShipmentActivityScreen extends ConsumerStatefulWidget {
  const ShipmentActivityScreen({super.key, required this.tripId, this.number});
  final String tripId;
  final String? number;

  @override
  ConsumerState<ShipmentActivityScreen> createState() => _ShipmentActivityScreenState();
}

class _ShipmentActivityScreenState extends ConsumerState<ShipmentActivityScreen> {
  String? _kind;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(widget.number == null ? tr('Activity') : '${tr('Activity')} · ${widget.number}')),
      body: AsyncBody<Json>(
        value: ref.watch(_activityProvider(widget.tripId)),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(_activityProvider(widget.tripId).future).then((_) {}),
        builder: (data) {
          final items = data.list('items');
          final totals = data.list('totals');
          final visible = _kind == null ? items : items.where((i) => i.str('kind') == _kind).toList();
          var n = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final k in const ['FINE', 'EXPENSE', 'FUEL'])
                Builder(builder: (context) {
                  final look = _kindLook[k]!;
                  final sums = totals.where((t) => t.str('kind') == k).map((t) => '${t.str('currency')} ${fmtNum(t.number('amount'), decimals: 0)}').join(' + ');
                  return FilterChip(
                    selected: _kind == k,
                    onSelected: (on) => setState(() => _kind = on ? k : null),
                    avatar: Icon(look.$2, size: 18, color: look.$3),
                    label: Text('${tr(look.$1)} · ${items.where((i) => i.str('kind') == k).length}${sums.isEmpty ? '' : ' · $sums'}'),
                  );
                }),
            ]),
            const SizedBox(height: 12),
            if (visible.isEmpty) EmptyView(title: tr('Nothing recorded on this shipment yet'), icon: Iconsax.receipt_text),
            for (final it in visible)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: TileCard(
                  icon: _kindLook[it.str('kind')]?.$2 ?? Iconsax.activity,
                  iconColor: _kindLook[it.str('kind')]?.$3 ?? Accents.slate,
                  title: it.str('title') ?? '',
                  subtitle: [fmtDateTime(it.date('at'), lang: tr.lang), it.str('detail')].whereType<String>().where((s) => s.isNotEmpty).join(' · '),
                  trailing: it.number('amount') == null
                      ? null
                      : Text('${it.str('currency') ?? ''} ${fmtNum(it.number('amount'), decimals: 0)}', style: const TextStyle(fontWeight: FontWeight.w900)),
                ).animateIn(n++),
              ),
          ]);
        },
      ),
    );
  }
}
