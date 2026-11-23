import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../widgets/common.dart';
import '../../widgets/search_picker.dart';
import '../../widgets/ui.dart';
import '../ops/trip_plan_screen.dart';

/// New cargo shipment, as on the web: pick a route and it fills the loading
/// point and destination, and the shipment takes the route's distance, refuel
/// stops, rest stops, overstay and stage days. A coordinator is offered only
/// their own trucks (the server limits the list and checks again).
/// POST /fleet/cargo/shipments.
bool canAllocateCargo(Session s) => s.role != 'DRIVER' && s.can('fleet.cargo.allocate');

final _cargoAllocateLookupsProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  final api = ref.watch(apiProvider);
  Future<List<Json>> list(String path) async {
    try {
      return asJsonList(await api.get(path));
    } catch (_) {
      return const <Json>[];
    }
  }

  final results = await Future.wait([
    list('/fleet/routes'),
    list('/fleet/cargo/clients'),
    list('/fleet/cargo/cargo-types'),
    list('/fleet/cargo/locations'),
  ]);
  final options = asJson(await api.get('/fleet/cargo/shipments/assignment-options', cache: false));
  return {'routes': results[0], 'clients': results[1], 'cargoTypes': results[2], 'locations': results[3], 'options': options};
});

const _sizes = {'LOOSE': 'Loose (no container)', 'C20': '20 ft container', 'C40': '40 ft container'};
const _directions = {'NB': 'North bound', 'SB': 'South bound'};

class CargoAllocateScreen extends ConsumerStatefulWidget {
  const CargoAllocateScreen({super.key});

  @override
  ConsumerState<CargoAllocateScreen> createState() => _CargoAllocateScreenState();
}

class _CargoAllocateScreenState extends ConsumerState<CargoAllocateScreen> {
  String? _routeId;
  String? _clientId;
  String? _cargoTypeId;
  String? _loadingId;
  String? _destinationId;
  String? _vehicleId;
  String? _trailerId;
  String? _driverId;
  String _size = 'LOOSE';
  String _direction = 'NB';
  final _container = TextEditingController();
  // The shipment number from the company's other system, typed by the TC.
  final _shipmentNo = TextEditingController();
  final _comment = TextEditingController();
  bool _saving = false;

  @override
  void dispose() {
    _container.dispose();
    _shipmentNo.dispose();
    _comment.dispose();
    super.dispose();
  }

  /// The route's place: its linked place, else the place with the same name.
  String? _placeFor(String? linkedId, String? name, List<Json> places) {
    if (linkedId != null && places.any((p) => p.str('id') == linkedId)) return linkedId;
    final key = (name ?? '').split(',').first.trim().toLowerCase();
    if (key.isEmpty) return null;
    return places.where((p) => (p.str('name') ?? '').trim().toLowerCase() == key).firstOrNull?.str('id');
  }

  Future<void> _save(Json lookups) async {
    final tr = ref.read(trProvider);
    final trucks = lookups.obj('options')?.list('trucks') ?? const <Json>[];
    final truck = trucks.where((t) => t.str('id') == _vehicleId).firstOrNull;
    final missing = [
      if (_shipmentNo.text.trim().isEmpty) tr('shipment number'),
      if (_clientId == null) tr('client'),
      if (_cargoTypeId == null) tr('cargo type'),
      if (_loadingId == null) tr('loading point'),
      if (_destinationId == null) tr('destination'),
      if (_vehicleId == null) tr('truck'),
      if (_trailerId == null) tr('trailer'),
      if (_driverId == null) tr('driver'),
      if (_size != 'LOOSE' && _container.text.trim().isEmpty) tr('container number'),
    ];
    if (missing.isNotEmpty) {
      showMessage(context, '${tr('Still needed')}: ${missing.join(', ')}', error: true);
      return;
    }
    setState(() => _saving = true);
    try {
      final created = asJson(await ref.read(apiProvider).post('/fleet/cargo/shipments', {
        'companyId': truck?.str('companyId'),
        if (_routeId != null) 'routeId': _routeId,
        'clientId': _clientId,
        'cargoTypeId': _cargoTypeId,
        'loadingLocationId': _loadingId,
        'destinationLocationId': _destinationId,
        'vehicleId': _vehicleId,
        'trailerId': _trailerId,
        'driverId': _driverId,
        'containerSize': _size,
        'shipmentNumber': _shipmentNo.text.trim().toUpperCase(),
        'containerNumber': _size == 'LOOSE' ? null : _container.text.trim(),
        'direction': _direction,
        'comment': _comment.text.trim().isEmpty ? null : _comment.text.trim(),
        'allocationDate': DateTime.now().toUtc().toIso8601String(),
      }));
      if (!mounted) return;
      showMessage(context, '${tr('Shipment')} ${created.str('shipmentNumber') ?? created.str('number') ?? ''} ${tr('allocated')}');
      final id = created.str('id');
      Navigator.of(context).pop(true);
      if (id != null) await openTripPlan(context, id);
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(tr('New cargo shipment'))),
      body: AsyncBody<Json>(
        value: ref.watch(_cargoAllocateLookupsProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(_cargoAllocateLookupsProvider.future).then((_) {}),
        builder: (data) {
          final routes = data.list('routes').where((r) => r['isActive'] != false).toList();
          final places = data.list('locations').where((l) => l['isActive'] != false).toList();
          final loadingPlaces = places.where((l) => ['LOADING_POINT', 'BOTH'].contains(l.str('type') ?? 'BOTH')).toList();
          final destPlaces = places.where((l) => ['OFFLOADING_POINT', 'BOTH'].contains(l.str('type') ?? 'BOTH')).toList();
          final options = data.obj('options') ?? const {};
          final trucks = options.list('trucks');
          final route = routes.where((r) => r.str('id') == _routeId).firstOrNull;

          PickerOption<String> placeOption(Json p) => PickerOption(p.str('id')!, p.str('name') ?? '—', subtitle: p.str('country'));
          final routeFacts = route == null
              ? null
              : [
                  if (route['distanceKm'] != null) '${fmtNum(route.number('distanceKm'), decimals: 0)} km',
                  if (route.list('refuelPoints').isNotEmpty) '${route.list('refuelPoints').length} ${tr('refuel stops')}',
                  if (route['restStops'] is List && (route['restStops'] as List).isNotEmpty) '${(route['restStops'] as List).length} ${tr('rest stops')}',
                  if (route['overstayDays'] != null) '${tr('overstay after')} ${route['overstayDays']} ${tr('days')}',
                  if (route.flag('isCrossBorder')) tr('cross-border'),
                ].join(' · ');

          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
            SearchPickerField<String>(
              label: tr('Route'),
              icon: Iconsax.routing,
              searchHint: tr('Search route or place'),
              noneLabel: tr('No route: pick the places'),
              value: _routeId,
              options: [
                for (final r in routes)
                  if (r.str('id') != null)
                    PickerOption(r.str('id')!, r.str('name') ?? '—',
                        subtitle: [if (r.str('origin') != null && r.str('destination') != null) '${r.str('origin')} → ${r.str('destination')}', if (r['distanceKm'] != null) '${fmtNum(r.number('distanceKm'), decimals: 0)} km'].join(' · '),
                        keywords: '${r.str('origin') ?? ''} ${r.str('destination') ?? ''}'),
              ],
              onChanged: (v) => setState(() {
                _routeId = v;
                final picked = routes.where((r) => r.str('id') == v).firstOrNull;
                if (picked != null) {
                  _loadingId = _placeFor(picked.str('originLocationId'), picked.str('origin'), loadingPlaces) ?? _loadingId;
                  _destinationId = _placeFor(picked.str('destinationLocationId'), picked.str('destination'), destPlaces) ?? _destinationId;
                }
              }),
            ),
            if (routeFacts != null)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: AlertStrip(message: '${tr('From the route')}: ${routeFacts.isEmpty ? tr('no details set on this route yet') : routeFacts}. ${tr('Change anything for this trip later in its Trip Plan.')}'),
              ),
            const SizedBox(height: 12),
            SearchPickerField<String>(
              label: '${tr('Loading point')} *', icon: Iconsax.location, value: _loadingId,
              options: [for (final p in loadingPlaces) if (p.str('id') != null) placeOption(p)],
              onChanged: (v) => setState(() {
                _loadingId = v;
                if (route != null && _placeFor(route.str('originLocationId'), route.str('origin'), loadingPlaces) != v) _routeId = null;
              }),
            ),
            const SizedBox(height: 12),
            SearchPickerField<String>(
              label: '${tr('Destination')} *', icon: Iconsax.flag, value: _destinationId,
              options: [for (final p in destPlaces) if (p.str('id') != null) placeOption(p)],
              onChanged: (v) => setState(() {
                _destinationId = v;
                if (route != null && _placeFor(route.str('destinationLocationId'), route.str('destination'), destPlaces) != v) _routeId = null;
              }),
            ),
            const SizedBox(height: 12),
            SearchPickerField<String>(
              label: '${tr('Client')} *', icon: Iconsax.building, value: _clientId,
              options: [for (final c in data.list('clients')) if (c.str('id') != null) PickerOption(c.str('id')!, c.str('name') ?? '—', subtitle: c.str('code'))],
              onChanged: (v) => setState(() => _clientId = v),
            ),
            const SizedBox(height: 12),
            SearchPickerField<String>(
              label: '${tr('Cargo type')} *', icon: Iconsax.box, value: _cargoTypeId,
              options: [for (final c in data.list('cargoTypes')) if (c.str('id') != null && c['isActive'] != false) PickerOption(c.str('id')!, c.str('name') ?? '—')],
              onChanged: (v) => setState(() => _cargoTypeId = v),
            ),
            const SizedBox(height: 12),
            Row(children: [
              Expanded(
                child: DropdownButtonFormField<String>(
                  initialValue: _size, isExpanded: true,
                  decoration: InputDecoration(labelText: tr('Cargo is')),
                  items: [for (final e in _sizes.entries) DropdownMenuItem(value: e.key, child: Text(tr(e.value), overflow: TextOverflow.ellipsis))],
                  onChanged: (v) => setState(() => _size = v ?? 'LOOSE'),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: DropdownButtonFormField<String>(
                  initialValue: _direction, isExpanded: true,
                  decoration: InputDecoration(labelText: tr('Direction')),
                  items: [for (final e in _directions.entries) DropdownMenuItem(value: e.key, child: Text(tr(e.value)))],
                  onChanged: (v) => setState(() => _direction = v ?? 'NB'),
                ),
              ),
            ]),
            if (_size != 'LOOSE') ...[
              const SizedBox(height: 12),
              TextField(controller: _container, decoration: InputDecoration(labelText: '${tr('Container number')} *')),
            ],
            const SizedBox(height: 12),
            TextField(
              controller: _shipmentNo,
              textCapitalization: TextCapitalization.characters,
              decoration: InputDecoration(labelText: '${tr('Shipment No.')} *', prefixIcon: const Icon(Iconsax.box), helperText: tr('The number in your other system')),
            ),
            const SizedBox(height: 16),
            SearchPickerField<String>(
              label: '${tr('Truck')} *', icon: Iconsax.truck, searchHint: tr('Search truck, driver or trailer'), value: _vehicleId,
              options: [
                for (final t in trucks)
                  if (t.str('id') != null)
                    PickerOption(t.str('id')!, '${PlateChip.format(t.str('registrationNumber') ?? '—')}${t['available'] == false ? ' · ${tr('busy')}' : ''}',
                        subtitle: [t.str('assignedDriverName'), t.str('assignedTrailerRegistration')].whereType<String>().join(' · '),
                        keywords: '${t.str('registrationNumber') ?? ''} ${t.str('assignedDriverName') ?? ''} ${t.str('assignedTrailerRegistration') ?? ''}'),
              ],
              onChanged: (v) => setState(() {
                _vehicleId = v;
                final t = trucks.where((x) => x.str('id') == v).firstOrNull;
                // The truck's own trailer and driver, as on the web form.
                _trailerId = t?.str('assignedTrailerId') ?? _trailerId;
                _driverId = t?.str('assignedDriverId') ?? _driverId;
              }),
            ),
            if (trucks.isEmpty)
              Padding(padding: const EdgeInsets.only(top: 6), child: Text(tr('No truck is available to you.'), style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant))),
            const SizedBox(height: 12),
            SearchPickerField<String>(
              label: '${tr('Trailer')} *', icon: Iconsax.box_1, value: _trailerId,
              options: [for (final t in options.list('trailers')) if (t.str('id') != null) PickerOption(t.str('id')!, PlateChip.format(t.str('registrationNumber') ?? '—'), subtitle: t['available'] == false ? tr('busy') : null)],
              onChanged: (v) => setState(() => _trailerId = v),
            ),
            const SizedBox(height: 12),
            SearchPickerField<String>(
              label: '${tr('Driver')} *', icon: Iconsax.user, value: _driverId,
              options: [for (final d in options.list('drivers')) if (d.str('id') != null) PickerOption(d.str('id')!, d.str('displayName') ?? '—', subtitle: d['available'] == false ? tr('busy') : d.str('phone'))],
              onChanged: (v) => setState(() => _driverId = v),
            ),
            const SizedBox(height: 12),
            TextField(controller: _comment, maxLines: 2, decoration: InputDecoration(labelText: tr('Comment'))),
            const SizedBox(height: 20),
            FilledButton.icon(
              onPressed: _saving ? null : () => _save(data),
              icon: _saving ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.tick_circle),
              label: Text(tr('Allocate shipment')),
            ),
          ]);
        },
      ),
    );
  }
}
