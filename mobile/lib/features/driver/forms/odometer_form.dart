import 'package:flutter/material.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/format.dart';
import '../../../core/i18n.dart';
import '../../../core/json.dart';
import '../../../widgets/common.dart';
import '../driver_data.dart';
import 'form_scaffold.dart';

Future<void> openOdometerForm(BuildContext context, WidgetRef ref, DriverHome home) async {
  final tr = ref.read(trProvider);
  final saved = await showActionSheet<bool>(context, title: tr('Update dashboard mileage'), builder: (_) => _OdometerForm(home: home));
  if (saved == true) ref.invalidate(driverHomeProvider);
}

class _OdometerForm extends ConsumerStatefulWidget {
  const _OdometerForm({required this.home});
  final DriverHome home;

  @override
  ConsumerState<_OdometerForm> createState() => _OdometerFormState();
}

class _OdometerFormState extends ConsumerState<_OdometerForm> with SheetSubmit {
  final _value = TextEditingController();
  final _note = TextEditingController();

  @override
  void dispose() {
    _value.dispose();
    _note.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final current = widget.home.vehicle?.number('currentOdometer');
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      InfoTile(label: tr('Current odometer km'), value: '${fmtNum(current)} km', icon: Iconsax.speedometer),
      const SizedBox(height: 14),
      TextField(
        controller: _value,
        autofocus: true,
        keyboardType: TextInputType.number,
        style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800),
        decoration: InputDecoration(labelText: tr('Current odometer km'), suffixText: 'km'),
      ),
      const SizedBox(height: 12),
      TextField(controller: _note, decoration: InputDecoration(labelText: tr('Note / location'))),
      const SizedBox(height: 8),
      Text(tr('The odometer cannot be lower than the last Fleet value. This update is stored in the vehicle history.'), style: const TextStyle(fontSize: 12.5)),
      const SizedBox(height: 16),
      submitArea(tr('Save mileage'), () {
        final value = double.tryParse(_value.text.replaceAll(',', ''));
        if (value == null) return fail(tr('A valid odometer value is required'));
        if (current != null && value < current) return fail('${tr('The odometer cannot be lower than the last Fleet value. This update is stored in the vehicle history.')} (${fmtNum(current)} km)');
        submitWith(
          () => ref.read(driverRepositoryProvider).recordOdometer(
                widget.home.vehicle!.str('id')!,
                odometer: value,
                note: _note.text.trim().isEmpty ? null : _note.text.trim(),
                tripId: widget.home.trip?.str('id'),
              ),
          successMessage: tr('Dashboard mileage updated'),
        );
      }),
    ]);
  }
}
