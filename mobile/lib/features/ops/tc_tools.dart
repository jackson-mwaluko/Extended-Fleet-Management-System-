import 'dart:async';

import '../../widgets/document_field.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/resource.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../driver/post_trip_inspection_screen.dart';
import 'ops_data.dart';

/// A trip can be cancelled up to Loaded, never once the journey has started
/// (matches the server).
const cancellableTripStatuses = {
  'DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'ACCEPTED', 'DECLINED',
  'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED', 'SUSPENDED',
};

/// TC and above may cancel a trip that has not left yet.
bool canCancelTrip(Session session, Json trip) =>
    session.can('fleet.trip.cancel') &&
    cancellableTripStatuses.contains(trip.str('status')) &&
    trip['actualDeparture'] == null;

/// Asks for a reason and cancels the trip; the truck, driver and trailer are
/// freed for another trip.
Future<bool> cancelTripWithReason(BuildContext context, WidgetRef ref, Json trip) async {
  final tr = ref.read(trProvider);
  final reason = await askText(context, title: '${tr('Why cancel this trip?')} · ${trip.str('number') ?? ''}', confirm: tr('Cancel trip'));
  if (reason == null || reason.trim().isEmpty) return false;
  try {
    await ref.read(apiProvider).post('/fleet/trips/${trip.str('id')}/transition', {'toStatus': 'CANCELLED', 'reason': reason.trim()});
    unawaited(reloadAfterChange(ref, myFleetResource, myFleetProvider));
    if (context.mounted) showMessage(context, tr('Trip cancelled — the truck and driver are free for another trip'));
    return true;
  } catch (e) {
    if (context.mounted) showMessage(context, e.toString(), error: true);
    return false;
  }
}

// ── Refuel plan ─────────────────────────────────────────────────────────────

/// Where the driver refuels and how many litres (PUT /fleet/trips/:id/fuel-points),
/// plus the trip's total fuel allocation (PATCH /fleet/trips/:id).
class RefuelPlanScreen extends ConsumerStatefulWidget {
  const RefuelPlanScreen({super.key, required this.trip});
  final Json trip;

  @override
  ConsumerState<RefuelPlanScreen> createState() => _RefuelPlanScreenState();
}

class _PointDraft {
  _PointDraft({String? location, String? station, num? litres, String? notes})
      : location = TextEditingController(text: location),
        station = TextEditingController(text: station),
        litres = TextEditingController(text: litres == null ? '' : '${litres.round()}'),
        notes = TextEditingController(text: notes);
  final TextEditingController location;
  final TextEditingController station;
  final TextEditingController litres;
  final TextEditingController notes;

  num? get litresValue => num.tryParse(litres.text.trim());
  void dispose() {
    location.dispose();
    station.dispose();
    litres.dispose();
    notes.dispose();
  }
}

class _RefuelPlanScreenState extends ConsumerState<RefuelPlanScreen> {
  final _points = <_PointDraft>[];
  final _allocation = TextEditingController();
  List<Json> _routePoints = const [];
  bool _loading = true;
  bool _saving = false;
  String? _error;

  String get _tripId => widget.trip.str('id')!;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final p in _points) {
      p.dispose();
    }
    _allocation.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final api = ref.read(apiProvider);
    try {
      final allocated = widget.trip.obj('fuel')?.number('allocatedLitres');
      if (allocated != null && allocated > 0) _allocation.text = '${allocated.round()}';
      final points = asJsonList(await api.get('/fleet/trips/$_tripId/fuel-points', cache: false));
      final routeId = widget.trip.str('routeId');
      if (routeId != null) {
        final routes = asJsonList(await api.get('/fleet/routes').catchError((_) => <dynamic>[]));
        _routePoints = routes.where((r) => r.str('id') == routeId).firstOrNull?.list('refuelPoints') ?? const [];
      }
      _points.addAll(points.map((p) => _PointDraft(location: p.str('locationName'), station: p.str('stationName'), litres: p.number('expectedLitres'), notes: p.str('notes'))));
    } catch (e) {
      _error = e.toString();
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _useRoutePlan() {
    setState(() {
      for (final p in _points) {
        p.dispose();
      }
      _points
        ..clear()
        ..addAll(_routePoints.map((p) => _PointDraft(location: p.str('locationName'), station: p.str('stationName'), litres: p.number('expectedLitres'), notes: p.str('notes'))));
      final total = _points.fold<num>(0, (s, p) => s + (p.litresValue ?? 0));
      if (total > 0) _allocation.text = '${total.round()}';
    });
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    if (_points.any((p) => p.location.text.trim().isEmpty)) return setState(() => _error = tr('Every stop needs a location'));
    setState(() {
      _saving = true;
      _error = null;
    });
    final api = ref.read(apiProvider);
    try {
      await api.put('/fleet/trips/$_tripId/fuel-points', {
        'points': [
          for (final p in _points)
            {
              'locationName': p.location.text.trim(),
              'stationName': p.station.text.trim().isEmpty ? null : p.station.text.trim(),
              'expectedLitres': p.litresValue,
              'notes': p.notes.text.trim().isEmpty ? null : p.notes.text.trim(),
            },
        ],
      });
      final allocation = num.tryParse(_allocation.text.trim());
      if (allocation != null) await api.patch('/fleet/trips/$_tripId', {'fuelAllocationLitres': allocation});
      unawaited(reloadAfterChange(ref, myFleetResource, myFleetProvider));
      if (!mounted) return;
      showMessage(context, tr('Refuel plan saved. The driver sees it on their phone.'));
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
    final planned = _points.fold<num>(0, (s, p) => s + (p.litresValue ?? 0));
    final allocation = num.tryParse(_allocation.text.trim());
    return Scaffold(
      appBar: AppBar(title: Text('${tr('Refuel plan')} · ${widget.trip.str('number') ?? ''}')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
              Text('${widget.trip.str('origin') ?? '—'} → ${widget.trip.str('destination') ?? '—'}', style: const TextStyle(fontWeight: FontWeight.w700)),
              const SizedBox(height: 14),
              TextField(
                controller: _allocation,
                keyboardType: TextInputType.number,
                onChanged: (_) => setState(() {}),
                style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
                decoration: InputDecoration(labelText: tr('Total fuel for this trip'), suffixText: 'L', prefixIcon: const Icon(Iconsax.gas_station)),
              ),
              const SizedBox(height: 8),
              Text(
                '${tr('Planned at stops')}: ${fmtNum(planned, decimals: 0)} L${allocation != null && planned > allocation ? ' · ${tr('more than the allocation')}' : ''}',
                style: TextStyle(fontSize: 12.5, color: allocation != null && planned > allocation ? Accents.red : Theme.of(context).colorScheme.onSurfaceVariant),
              ),
              if (_routePoints.isNotEmpty) ...[
                const SizedBox(height: 12),
                OutlinedButton.icon(onPressed: _useRoutePlan, icon: const Icon(Iconsax.routing), label: Text('${tr('Use the route plan')} (${_routePoints.length})')),
              ],
              SectionHeader(tr('Refuelling stops'), count: _points.length),
              for (var i = 0; i < _points.length; i++)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: SectionCard(
                    title: '${tr('Stop')} ${i + 1}',
                    icon: Iconsax.location,
                    trailing: IconButton(
                      onPressed: () => setState(() => _points.removeAt(i).dispose()),
                      icon: const Icon(Iconsax.trash, color: Accents.red, size: 20),
                    ),
                    child: Column(children: [
                      TextField(controller: _points[i].location, decoration: InputDecoration(labelText: '${tr('Town / location')} *', isDense: true)),
                      const SizedBox(height: 8),
                      Row(children: [
                        Expanded(flex: 3, child: TextField(controller: _points[i].station, decoration: InputDecoration(labelText: tr('Fuel station'), isDense: true))),
                        const SizedBox(width: 8),
                        Expanded(
                          flex: 2,
                          child: TextField(
                            controller: _points[i].litres,
                            keyboardType: TextInputType.number,
                            onChanged: (_) => setState(() {}),
                            decoration: InputDecoration(labelText: tr('Litres'), suffixText: 'L', isDense: true),
                          ),
                        ),
                      ]),
                      const SizedBox(height: 8),
                      TextField(controller: _points[i].notes, decoration: InputDecoration(labelText: tr('Note for driver'), isDense: true)),
                    ]),
                  ).animateIn(i),
                ),
              OutlinedButton.icon(
                onPressed: () => setState(() => _points.add(_PointDraft())),
                icon: const Icon(Iconsax.add),
                label: Text(tr('Add stop')),
              ),
              if (_error != null) ...[const SizedBox(height: 12), AlertStrip(message: _error!, tone: AlertTone.error)],
              const SizedBox(height: 16),
              FilledButton.icon(
                onPressed: _saving ? null : _save,
                icon: _saving ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.tick_circle),
                label: Text(tr('Save refuel plan')),
              ),
            ]),
    );
  }
}

// ── End trip ────────────────────────────────────────────────────────────────

/// Statuses from which the office can close a trip the driver left open.
const closableTripStatuses = {'OFFLOADING', 'DELIVERED', 'RETURN_JOURNEY'};

/// Closes the trip (POST /fleet/trips/:id/transition → COMPLETED), as the web
/// "Complete Safari" button does. Needs POD and offloaded tonnes on record.
Future<bool> endTrip(BuildContext context, WidgetRef ref, Json trip) async {
  final tr = ref.read(trProvider);
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      icon: const Icon(Iconsax.flag, size: 32),
      title: Text('${tr('End trip')} ${trip.str('number') ?? ''}?'),
      content: Text(tr('Use this when the driver delivered but did not close the trip. The truck goes to the post-trip condition check and the driver becomes available.')),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
        FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(tr('End trip'))),
      ],
    ),
  );
  if (ok != true) return false;
  try {
    await ref.read(apiProvider).post('/fleet/trips/${trip.str('id')}/transition', {'toStatus': 'COMPLETED', 'reason': 'Closed by coordinator from mobile'});
    unawaited(reloadAfterChange(ref, myFleetResource, myFleetProvider));
    ref.invalidate(pendingChecklistsProvider);
    if (context.mounted) showMessage(context, tr('Trip ended — the truck now waits for its post-trip checklist'));
    return true;
  } catch (e) {
    if (context.mounted) {
      showMessage(context, '$e\n${tr('If proof of delivery is missing, record "Delivered" for the driver first.')}', error: true);
    }
    return false;
  }
}

// ── Driver password ─────────────────────────────────────────────────────────

/// Gives a driver a new temporary password (POST /fleet/drivers/:id/reset-password).
Future<void> resetDriverPassword(BuildContext context, WidgetRef ref, Json driver) async {
  final tr = ref.read(trProvider);
  final name = driver.str('displayName') ?? '';
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      icon: const Icon(Iconsax.key, size: 32),
      title: Text('${tr('Reset password for')} $name?'),
      content: Text(tr('The driver gets a new temporary password and must change it at next sign-in. They are signed out on other phones.')),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
        FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(tr('Reset'))),
      ],
    ),
  );
  if (ok != true) return;
  try {
    final result = asJson(await ref.read(apiProvider).post('/fleet/drivers/${driver.str('id')}/reset-password', {}));
    final text = '${result.str('username') ?? ''} / ${result.str('temporaryPassword') ?? ''}';
    if (!context.mounted) return;
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        icon: const Icon(Iconsax.tick_circle, color: Accents.green, size: 32),
        title: Text(tr('New sign-in details')),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(tr('Give these to the driver:')),
          const SizedBox(height: 12),
          InfoTile(label: tr('Username'), value: result.str('username') ?? '—', icon: Iconsax.user),
          const SizedBox(height: 8),
          InfoTile(label: tr('Temporary password'), value: result.str('temporaryPassword') ?? '—', icon: Iconsax.key),
        ]),
        actions: [
          TextButton(onPressed: () => Clipboard.setData(ClipboardData(text: text)), child: Text(tr('Copy'))),
          FilledButton(onPressed: () => Navigator.pop(ctx), child: Text(tr('Done'))),
        ],
      ),
    );
  } catch (e) {
    if (context.mounted) showMessage(context, e.toString(), error: true);
  }
}

// ── Overstay ────────────────────────────────────────────────────────────────

const overstayCategories = ['BORDER', 'LOADING', 'OFFLOADING', 'DESTINATION', 'WORKSHOP', 'DOCUMENTS', 'CUSTOMER_DELAY', 'IDLE_NO_MOVEMENT', 'OTHER'];

/// TC overstay records (GET /fleet/my-fleet/overstay-records). TCs only.
final overstayRecordsProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/fleet/my-fleet/overstay-records', query: {'status': 'OPEN'}));
});

/// Log why a truck is standing (border, loading, workshop…).
Future<void> logOverstay(BuildContext context, WidgetRef ref, {required String vehicleId, String? tripId, String? truck, String? suggestedCategory}) async {
  final tr = ref.read(trProvider);
  final saved = await showActionSheet<bool>(
    context,
    title: '${tr('Log overstay')}${truck == null ? '' : ' · $truck'}',
    builder: (_) => _OverstayForm(vehicleId: vehicleId, tripId: tripId, category: suggestedCategory),
  );
  if (saved == true) ref.invalidate(overstayRecordsProvider);
}

class _OverstayForm extends ConsumerStatefulWidget {
  const _OverstayForm({required this.vehicleId, this.tripId, this.category});
  final String vehicleId;
  final String? tripId;
  final String? category;

  @override
  ConsumerState<_OverstayForm> createState() => _OverstayFormState();
}

class _OverstayFormState extends ConsumerState<_OverstayForm> {
  late String _category = widget.category ?? 'BORDER';
  final _reason = TextEditingController();
  final _location = TextEditingController();
  DateTime? _clearBy;
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _reason.dispose();
    _location.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    if (_reason.text.trim().length < 3) return setState(() => _error = tr('Give a short reason'));
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await ref.read(apiProvider).post('/fleet/my-fleet/overstay-records', {
        'vehicleId': widget.vehicleId,
        'tripId': ?widget.tripId,
        'category': _category,
        'reason': _reason.text.trim(),
        if (_location.text.trim().isNotEmpty) 'location': _location.text.trim(),
        if (_clearBy != null) 'expectedClearAt': _clearBy!.toUtc().toIso8601String(),
      });
      if (!mounted) return;
      Navigator.of(context).pop(true);
      showMessage(context, tr('Overstay logged'));
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(tr('Where is the truck held?'), style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 8),
      Wrap(spacing: 8, runSpacing: 8, children: [
        for (final c in overstayCategories) ChoiceChip(label: Text(tr.code(c)), selected: _category == c, onSelected: (_) => setState(() => _category = c)),
      ]),
      const SizedBox(height: 14),
      TextField(controller: _reason, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: '${tr('Reason')} *')),
      const SizedBox(height: 10),
      TextField(controller: _location, decoration: InputDecoration(labelText: tr('Location / landmark'), prefixIcon: const Icon(Iconsax.location))),
      const SizedBox(height: 10),
      OutlinedButton.icon(
        onPressed: () async {
          final now = DateTime.now();
          final d = await showDatePicker(context: context, firstDate: DateTime(now.year, now.month, now.day), lastDate: now.add(const Duration(days: 60)), initialDate: _clearBy ?? now);
          if (d != null) setState(() => _clearBy = d.add(const Duration(hours: 17)));
        },
        icon: const Icon(Iconsax.calendar_1),
        label: Text(_clearBy == null ? tr('Expected to clear (optional)') : '${tr('Expected to clear')}: ${fmtDateTime(_clearBy, lang: tr.lang).split(',').first}'),
      ),
      if (_error != null) ...[const SizedBox(height: 12), AlertStrip(message: _error!, tone: AlertTone.error)],
      const SizedBox(height: 14),
      FilledButton(onPressed: _saving ? null : _save, child: Text(_saving ? tr('Saving…') : tr('Log overstay'))),
    ]);
  }
}

Future<void> resolveOverstay(BuildContext context, WidgetRef ref, Json record) async {
  final tr = ref.read(trProvider);
  final note = await askText(context, title: tr('How was it resolved?'), confirm: tr('Resolve'));
  if (note == null) return;
  try {
    await ref.read(apiProvider).post('/fleet/my-fleet/overstay-records/${record.str('id')}/resolve', {if (note.trim().isNotEmpty) 'resolutionNotes': note.trim()});
    ref.invalidate(overstayRecordsProvider);
    if (context.mounted) showMessage(context, tr('Overstay resolved'));
  } catch (e) {
    if (context.mounted) showMessage(context, e.toString(), error: true);
  }
}

// ── Close a trip the driver forgot to close ─────────────────────────────────

/// After departure a coordinator may close the trip for the driver: delivery
/// (POD + offloaded tonnes) is recorded on their behalf first if needed.
const forgottenCloseStatuses = {'DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING', 'DELIVERED', 'RETURN_JOURNEY'};

bool canCloseForDriver(Session s) => s.canAny(['fleet.tc.trip.update_on_behalf', 'fleet.trip.update']);

/// Records Delivered (POD + tonnes) and then Close trip, both on behalf of
/// the driver (POST /fleet/trips/:id/updates/on-behalf). Needs a connection
/// because the second step reuses the POD uploaded in the first.
Future<bool> closeTripForDriver(BuildContext context, WidgetRef ref, Json trip) async {
  final tr = ref.read(trProvider);
  final done = await showActionSheet<bool>(
    context,
    title: '${tr('Close trip for driver')} · ${trip.str('number') ?? ''}',
    builder: (_) => _CloseForDriverForm(trip: trip),
  );
  if (done == true) {
    unawaited(reloadAfterChange(ref, myFleetResource, myFleetProvider));
    ref.invalidate(pendingChecklistsProvider);
    if (context.mounted) showMessage(context, tr('Trip closed — the truck now waits for its post-trip checklist'));
  }
  return done == true;
}

class _CloseForDriverForm extends ConsumerStatefulWidget {
  const _CloseForDriverForm({required this.trip});
  final Json trip;

  @override
  ConsumerState<_CloseForDriverForm> createState() => _CloseForDriverFormState();
}

class _CloseForDriverFormState extends ConsumerState<_CloseForDriverForm> {
  late final _tonnes = TextEditingController(text: widget.trip.number('offloadedTonnes')?.toString() ?? '');
  final _reason = TextEditingController(text: 'Driver did not close the trip after delivery');
  XFile? _pod;
  String? _existingPod;
  bool _loadingPod = true;
  bool _busy = false;
  String? _error;

  /// Delivery is already on record; only the closing step is left.
  bool get _delivered => const {'DELIVERED', 'RETURN_JOURNEY'}.contains(widget.trip.str('status'));

  @override
  void initState() {
    super.initState();
    _findPod();
  }

  Future<void> _findPod() async {
    try {
      final updates = asJsonList(await ref.read(apiProvider).get('/fleet/trips/${widget.trip.str('id')}/updates', cache: false));
      final withPod = updates.where((u) => u.str('proofOfDeliveryKey') != null || u.str('documentKey') != null);
      if (withPod.isNotEmpty) _existingPod = withPod.first.str('proofOfDeliveryKey') ?? withPod.first.str('documentKey');
    } catch (_) {
      // The coordinator can still attach the POD photo the driver sent.
    } finally {
      if (mounted) setState(() => _loadingPod = false);
    }
  }

  @override
  void dispose() {
    _tonnes.dispose();
    _reason.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final tr = ref.read(trProvider);
    final api = ref.read(apiProvider);
    final tonnes = double.tryParse(_tonnes.text.replaceAll(',', '.').trim());
    if (!_delivered && (tonnes == null || tonnes <= 0)) return setState(() => _error = tr('Enter the actual offloaded tonnes'));
    if (_pod == null && _existingPod == null) return setState(() => _error = tr('Attach the proof of delivery the driver sent you'));
    if (_reason.text.trim().length < 3) return setState(() => _error = tr('Give a reason'));
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final pod = _pod != null ? (await api.upload(_pod!))['key'] as String? : _existingPod;
      final id = widget.trip.str('id');
      Map<String, dynamic> body(String status) => {
            'status': status,
            'onBehalfReason': _reason.text.trim(),
            'source': 'PHONE_CALL',
            'recordedAt': DateTime.now().toUtc().toIso8601String(),
            'proofOfDeliveryKey': pod,
          };
      if (!_delivered) await api.post('/fleet/trips/$id/updates/on-behalf', {...body('DELIVERY_COMPLETED'), 'offloadedTonnes': tonnes});
      await api.post('/fleet/trips/$id/updates/on-behalf', body('TRIP_COMPLETED'));
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      AlertStrip(
        tone: AlertTone.info,
        message: _delivered
            ? tr('Delivery is recorded. Closing ends the trip, frees the driver and starts the post-trip check.')
            : tr('This records delivery for the driver (proof of delivery and tonnes), then closes the trip.'),
      ),
      const SizedBox(height: 12),
      if (!_delivered) ...[
        TextField(
          controller: _tonnes,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          decoration: InputDecoration(labelText: tr('Offloaded tonnes'), suffixText: 't'),
        ),
        const SizedBox(height: 12),
      ],
      if (_loadingPod)
        const LinearProgressIndicator()
      else
        DocumentField(
          label: 'Proof of delivery',
          file: _pod,
          required: _existingPod == null,
          existingLabel: _existingPod == null ? null : tr('Proof of delivery already on record'),
          onChanged: (f) => setState(() => _pod = f),
        ),
      const SizedBox(height: 12),
      TextField(controller: _reason, maxLines: 2, decoration: InputDecoration(labelText: tr('Reason'))),
      if (_error != null) ...[const SizedBox(height: 12), AlertStrip(message: _error!, tone: AlertTone.error)],
      const SizedBox(height: 16),
      GradientButton(label: _busy ? tr('Closing…') : tr('Close trip'), colors: const [Accents.green], onPressed: _busy || _loadingPod ? null : _submit),
    ]);
  }
}
