// Record a sub route, as on the web: the client changed the offloading point
// after the truck left. Shows what it does to the trip (distance, revenue,
// fuel) before saving; saving changes the trip at once and tells the managers
// and the driver. POST /fleet/trips/:id/sub-routes → { subRoute, plan }.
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

const subRouteChargeModes = {
  'EXTRA_KM': 'Extra km × rate',
  'FIXED': 'Fixed amount',
  'RERATE': 'Re-rate whole trip',
  'NONE': 'No charge',
};

/// Trip statuses after which the offloading point can no longer change.
const subRouteClosedStatuses = {'COMPLETED', 'CANCELLED', 'CLOSED', 'OFFLOADED', 'DELIVERED'};

/// The same sums as the server, for the preview.
({num? newKm, num? extraKm, num charge, num? newRevenue, num? fuel}) previewSubRoute({
  num? distanceKm, num? revenue, num? kmPerLitre,
  num? kmDone, num? kmToNewPoint, num? newTotalKm,
  required String mode, num? ratePerKm, num? fixed, num? rerate, num? extraFuel,
}) {
  final newKm = kmDone != null && kmToNewPoint != null ? kmDone + kmToNewPoint : newTotalKm;
  final extraKm = newKm == null || distanceKm == null ? null : ((newKm - distanceKm) * 10).round() / 10;
  num charge = 0;
  num? newRevenue = revenue;
  if (mode == 'EXTRA_KM') {
    charge = (extraKm != null && extraKm > 0 ? extraKm : 0) * (ratePerKm ?? 0);
    newRevenue = (revenue ?? 0) + charge;
  } else if (mode == 'FIXED') {
    charge = fixed ?? 0;
    newRevenue = (revenue ?? 0) + charge;
  } else if (mode == 'RERATE') {
    newRevenue = rerate;
    charge = rerate == null ? 0 : rerate - (revenue ?? 0);
  }
  final fuel = extraFuel ?? (extraKm != null && kmPerLitre != null && kmPerLitre > 0 ? (extraKm / kmPerLitre).round() : null);
  return (newKm: newKm, extraKm: extraKm, charge: charge, newRevenue: newRevenue, fuel: fuel);
}

/// Opens the form; returns the refreshed trip plan when a sub route was recorded.
Future<Json?> recordSubRoute(BuildContext context, {required String title, required Json trip, num? distanceKm}) =>
    showActionSheet<Json>(context, title: title, builder: (_) => _SubRouteForm(trip: trip, distanceKm: distanceKm));

class _SubRouteForm extends ConsumerStatefulWidget {
  const _SubRouteForm({required this.trip, this.distanceKm});
  final Json trip;
  final num? distanceKm;

  @override
  ConsumerState<_SubRouteForm> createState() => _SubRouteFormState();
}

class _SubRouteFormState extends ConsumerState<_SubRouteForm> {
  final _c = {
    for (final k in ['toPoint', 'truckLocation', 'clientReference', 'requestedBy', 'kmDone', 'kmToNewPoint', 'newDistanceKm', 'ratePerKm', 'chargeAmount', 'newRevenue', 'extraFuelLitres', 'extraDays', 'reason'])
      k: TextEditingController(),
  };
  String _mode = 'EXTRA_KM';
  bool _total = false;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    for (final c in _c.values) {
      c.addListener(() => setState(() {}));
    }
  }

  @override
  void dispose() {
    for (final c in _c.values) {
      c.dispose();
    }
    super.dispose();
  }

  num? _n(String k) => num.tryParse(_c[k]!.text.trim());
  String _t(String k) => _c[k]!.text.trim();

  ({num? newKm, num? extraKm, num charge, num? newRevenue, num? fuel}) get _p => previewSubRoute(
        distanceKm: widget.distanceKm, revenue: widget.trip.number('expectedRevenue'), kmPerLitre: widget.trip.number('kmPerLitre'),
        kmDone: _total ? null : _n('kmDone'), kmToNewPoint: _total ? null : _n('kmToNewPoint'), newTotalKm: _total ? _n('newDistanceKm') : null,
        mode: _mode, ratePerKm: _n('ratePerKm'), fixed: _n('chargeAmount'), rerate: _n('newRevenue'), extraFuel: _n('extraFuelLitres'),
      );

  String? _missing(Tr tr) {
    if (_t('toPoint').length < 2) return tr('Enter the new offloading point');
    if (_p.newKm == null) return _total ? tr('Enter the new total distance') : tr('Enter the km already driven and the km to the new point');
    if (_mode == 'EXTRA_KM' && _t('ratePerKm').isEmpty) return tr('Enter the rate per km');
    if (_mode == 'FIXED' && _t('chargeAmount').isEmpty) return tr('Enter the amount');
    if (_mode == 'RERATE' && _t('newRevenue').isEmpty) return tr('Enter the new total');
    if (_mode == 'NONE' && _t('reason').isEmpty) return tr('Say why there is no charge');
    return null;
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    setState(() => _saving = true);
    try {
      String? v(String k) => _t(k).isEmpty ? null : _t(k);
      final body = <String, Object?>{
        'toPoint': _t('toPoint'),
        'changedAt': DateTime.now().toIso8601String(),
        'truckLocation': v('truckLocation'), 'clientReference': v('clientReference'), 'requestedBy': v('requestedBy'),
        if (_total) 'newDistanceKm': v('newDistanceKm') else ...{'kmDone': v('kmDone'), 'kmToNewPoint': v('kmToNewPoint')},
        'chargeMode': _mode, 'ratePerKm': v('ratePerKm'), 'chargeAmount': v('chargeAmount'), 'newRevenue': v('newRevenue'),
        'extraFuelLitres': v('extraFuelLitres'), 'extraDays': v('extraDays'), 'reason': v('reason'),
      };
      final res = asJson(await ref.read(apiProvider).post('/fleet/trips/${widget.trip.str('id')}/sub-routes', body));
      if (!mounted) return;
      showMessage(context, '${tr('Sub route recorded: the trip now offloads at')} ${_t('toPoint')}');
      Navigator.pop(context, res.obj('plan'));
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
    final cur = widget.trip.str('currency') ?? 'TZS';
    final p = _p;
    final missing = _missing(tr);
    String km(num? v) => v == null ? '—' : '${v > 0 ? '+' : ''}${fmtNum(v, decimals: 0)}';
    Widget field(String k, String label, {bool number = false}) => Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: TextField(controller: _c[k], keyboardType: number ? const TextInputType.numberWithOptions(decimal: true, signed: true) : TextInputType.text, decoration: InputDecoration(labelText: label, isDense: true)),
        );

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(tr('The client changed where to offload after the truck left. The trip keeps its number; this change and what it costs are kept with it.'),
          style: TextStyle(fontSize: 13, color: scheme.onSurfaceVariant)),
      const SizedBox(height: 12),
      InfoTile(label: tr('Was going to'), value: widget.trip.str('destination') ?? '—', icon: Iconsax.location),
      const SizedBox(height: 10),
      field('toPoint', '${tr('New offloading point')} *'),
      field('truckLocation', tr('Where the truck was then')),
      field('clientReference', tr('Client reference (email, letter…)')),
      field('requestedBy', tr('Asked by (client contact)')),
      Row(children: [
        Expanded(child: Text(tr('Distance'), style: const TextStyle(fontWeight: FontWeight.w800))),
        TextButton(onPressed: () => setState(() => _total = !_total), child: Text(_total ? tr('Km driven + km to go') : tr('New total instead'))),
      ]),
      if (_total)
        field('newDistanceKm', tr('New total distance (km)'), number: true)
      else
        Row(children: [
          Expanded(child: field('kmDone', tr('Km already driven'), number: true)),
          const SizedBox(width: 8),
          Expanded(child: field('kmToNewPoint', tr('Km to the new point'), number: true)),
        ]),
      Text(tr('Charge to the client'), style: const TextStyle(fontWeight: FontWeight.w800)),
      const SizedBox(height: 8),
      FilterPills<String>(options: subRouteChargeModes.keys.toList(), value: _mode, label: (k) => tr(subRouteChargeModes[k]!), onChanged: (k) => setState(() => _mode = k)),
      const SizedBox(height: 10),
      if (_mode == 'EXTRA_KM') field('ratePerKm', '${tr('Rate per extra km')} ($cur)', number: true),
      if (_mode == 'FIXED') field('chargeAmount', '${tr('Sub route charge')} ($cur)', number: true),
      if (_mode == 'RERATE') field('newRevenue', '${tr('New total for the whole trip')} ($cur)', number: true),
      field('reason', _mode == 'NONE' ? '${tr('Why no charge')} *' : tr('Notes')),
      Row(children: [
        Expanded(child: field('extraFuelLitres', p.fuel != null && _t('extraFuelLitres').isEmpty ? '${tr('Extra fuel (L)')} · ${km(p.fuel)}' : tr('Extra fuel (L)'), number: true)),
        const SizedBox(width: 8),
        Expanded(child: field('extraDays', tr('Extra days allowed'), number: true)),
      ]),
      // What changes
      Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: scheme.primary.withValues(alpha: .06), borderRadius: BorderRadius.circular(14), border: Border.all(color: scheme.primary.withValues(alpha: .2))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(tr('What this changes on the trip'), style: const TextStyle(fontWeight: FontWeight.w800)),
          const SizedBox(height: 8),
          Wrap(spacing: 6, runSpacing: 6, children: [
            Tag('${tr('Distance')} ${p.newKm == null ? '—' : fmtNum(p.newKm, decimals: 0)} km (${km(p.extraKm)})', color: Accents.blue, icon: Iconsax.routing),
            Tag(_mode == 'NONE' ? tr('No charge') : '${tr('Revenue')} $cur ${fmtNum(p.newRevenue, decimals: 0)} (${p.charge >= 0 ? '+' : ''}${fmtNum(p.charge, decimals: 0)})', color: Accents.green, icon: Iconsax.money_4),
            Tag(p.fuel == null ? tr('Fuel: no change') : '${tr('Fuel')} ${km(p.fuel)} L', color: Accents.teal, icon: Iconsax.gas_station),
          ]),
        ]),
      ),
      const SizedBox(height: 8),
      Text(tr('Saving changes the trip now. Transport and Operations Managers and the driver are told.'), style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
      const SizedBox(height: 12),
      if (missing != null) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(missing, style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 12.5))),
      FilledButton.icon(
        onPressed: _saving || missing != null ? null : _save,
        icon: const Icon(Iconsax.routing_2),
        label: Text(_saving ? tr('Saving…') : tr('Record sub route')),
      ),
    ]);
  }
}
