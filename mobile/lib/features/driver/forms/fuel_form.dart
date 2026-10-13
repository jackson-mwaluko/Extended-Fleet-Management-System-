import 'package:flutter/material.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/format.dart';
import '../../../core/i18n.dart';
import '../../../core/json.dart';
import '../../../widgets/common.dart';
import '../driver_data.dart';
import 'form_scaffold.dart';

/// Fuel request for the active trip. The backend links truck, route and trip
/// from the driver's profile and computes the expected litres itself.
Future<void> openFuelForm(BuildContext context, WidgetRef ref, DriverHome home) async {
  final tr = ref.read(trProvider);
  final saved = await showActionSheet<bool>(context, title: tr('Fuel request'), builder: (_) => _FuelForm(home: home));
  if (saved == true) ref.invalidate(driverHomeProvider);
}

class _FuelForm extends ConsumerStatefulWidget {
  const _FuelForm({required this.home});
  final DriverHome home;

  @override
  ConsumerState<_FuelForm> createState() => _FuelFormState();
}

class _FuelFormState extends ConsumerState<_FuelForm> with SheetSubmit {
  final _litres = TextEditingController();
  final _odometer = TextEditingController();
  final _station = TextEditingController();
  final _reason = TextEditingController();
  String _loadState = 'LOADED';
  String? _fuelPointId;
  bool _emergency = false;

  @override
  void initState() {
    super.initState();
    final status = widget.home.trip?.str('status');
    final loaded = widget.home.trip?.number('loadedTonnes') != null;
    final emptied = widget.home.trip?.number('offloadedTonnes') != null;
    _loadState = loaded && !emptied && status != 'RETURN_JOURNEY' ? 'LOADED' : 'EMPTY';
    final odo = widget.home.vehicle?.number('currentOdometer');
    if (odo != null) _odometer.text = odo.round().toString();
  }

  @override
  void dispose() {
    _litres.dispose();
    _odometer.dispose();
    _station.dispose();
    _reason.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final fuel = widget.home.fuel;
    final points = widget.home.trip?.list('fuelPoints') ?? const <Json>[];
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      InfoTile(
        label: tr('Fuel consumption on this route'),
        value: '${fmtNum(fuel.number('issuedLitres'), decimals: 0)} / ${fmtNum(fuel.number('allocatedLitres'), decimals: 0)} L · ${fmtNum(fuel.number('remainingLitres'), decimals: 0)} L ${tr('remaining')}',
        icon: Iconsax.gas_station,
      ),
      const SizedBox(height: 14),
      TextField(
        controller: _litres,
        autofocus: true,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800),
        decoration: InputDecoration(labelText: tr('Requested litres'), suffixText: 'L'),
      ),
      const SizedBox(height: 12),
      TextField(controller: _odometer, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: tr('Current odometer km'), suffixText: 'km')),
      const SizedBox(height: 14),
      Text(tr('Truck is'), style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 8),
      ChoicePills<String>(options: const ['LOADED', 'EMPTY'], value: _loadState, label: tr.code, onChanged: (v) => setState(() => _loadState = v)),
      const SizedBox(height: 14),
      if (points.isNotEmpty) ...[
        Text(tr('My refuelling plan'), style: const TextStyle(fontWeight: FontWeight.w700)),
        const SizedBox(height: 8),
        ChoicePills<String?>(
          options: [...points.map((p) => p.str('id')), null],
          value: _fuelPointId,
          label: (id) {
            if (id == null) return tr('Other station');
            final p = points.firstWhere((x) => x.str('id') == id);
            return '${p.number('sequence')?.round() ?? ''}. ${p.str('stationName') ?? p.str('locationName') ?? ''}';
          },
          onChanged: (v) => setState(() => _fuelPointId = v),
        ),
        const SizedBox(height: 12),
      ],
      if (_fuelPointId == null) ...[
        TextField(controller: _station, decoration: InputDecoration(labelText: tr('Fuel station'), prefixIcon: const Icon(Iconsax.shop))),
        const SizedBox(height: 12),
      ],
      TextField(controller: _reason, minLines: 1, maxLines: 3, decoration: InputDecoration(labelText: tr('Note (optional)'))),
      SwitchListTile(
        contentPadding: EdgeInsets.zero,
        value: _emergency,
        onChanged: (v) => setState(() => _emergency = v),
        title: Text(tr('Emergency request'), style: const TextStyle(fontWeight: FontWeight.w700)),
      ),
      const SizedBox(height: 8),
      submitArea(tr('Send fuel request'), () {
        final litres = double.tryParse(_litres.text.replaceAll(',', '.'));
        if (litres == null || litres <= 0) return fail(tr('Enter the litres you need'));
        submitWith(
          () => ref.read(driverRepositoryProvider).requestFuel({
            'tripId': widget.home.trip?.str('id'),
            'requestedLitres': litres,
            'currentOdometer': ?double.tryParse(_odometer.text.replaceAll(',', '')),
            'loadState': _loadState,
            'fuelPointId': ?_fuelPointId,
            if (_fuelPointId == null && _station.text.trim().isNotEmpty) 'stationName': _station.text.trim(),
            if (_reason.text.trim().isNotEmpty) 'reason': _reason.text.trim(),
            'isEmergency': _emergency,
          }),
          successMessage: tr('Fuel request sent'),
        );
      }),
    ]);
  }
}
