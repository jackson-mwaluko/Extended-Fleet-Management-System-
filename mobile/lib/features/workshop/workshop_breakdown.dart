import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/resource.dart';
import '../../widgets/common.dart';
import 'workshop_data.dart';

/// Roles that may report a breakdown (server: workshopCreate on POST /workshop/breakdowns).
const breakdownRoles = {
  'SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'TRANSPORT_COORDINATOR',
  'DEPARTMENT_MANAGER', 'WORKSHOP_MANAGER',
};

final workshopTrucksProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/workshop/vehicles'));
});

/// A breakdown on a trip: opens a grounded job card linked to the truck's current
/// trip; a roadside repair cost raises an emergency purchase requisition.
class BreakdownSheet extends ConsumerStatefulWidget {
  const BreakdownSheet({super.key});

  @override
  ConsumerState<BreakdownSheet> createState() => _BreakdownSheetState();
}

class _BreakdownSheetState extends ConsumerState<BreakdownSheet> {
  final _location = TextEditingController();
  final _description = TextEditingController();
  final _garage = TextEditingController();
  final _cost = TextEditingController();
  Json? _truck;
  bool _safety = false;
  bool _roadside = false;
  bool _busy = false;

  @override
  void dispose() {
    _location.dispose();
    _description.dispose();
    _garage.dispose();
    _cost.dispose();
    super.dispose();
  }

  bool get _ready => _truck != null && _location.text.trim().isNotEmpty && _description.text.trim().isNotEmpty;

  Future<void> _send() async {
    final tr = ref.read(trProvider);
    setState(() => _busy = true);
    try {
      final cost = double.tryParse(_cost.text.replaceAll(',', '').trim());
      final res = asJson(await ref.read(apiProvider).post('/workshop/breakdowns', {
        'vehicleId': _truck!.str('id'),
        'companyId': _truck!.str('companyId'),
        'location': _location.text.trim(),
        'description': _description.text.trim(),
        'safetyCritical': _safety,
        'roadside': _roadside,
        if (_roadside && _garage.text.trim().isNotEmpty) 'garage': _garage.text.trim(),
        if (_roadside && cost != null) 'estimatedCost': cost,
      }));
      unawaited(reloadAfterChange(ref, workshopQueueResource, workshopQueueProvider));
      if (!mounted) return;
      final job = res.obj('job');
      final purchase = res.obj('purchase');
      Navigator.of(context).pop();
      showMessage(context, purchase != null
          ? '${job?.str('jobNumber') ?? ''} ${tr('opened')} · ${tr('emergency purchase')} ${purchase.str('number') ?? ''}'
          : '${job?.str('jobNumber') ?? ''} ${tr('opened')}');
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final trucks = ref.watch(workshopTrucksProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      trucks.when(
        loading: () => const LinearProgressIndicator(),
        error: (e, _) => AlertStrip(message: e.toString(), tone: AlertTone.error),
        data: (list) => DropdownButtonFormField<String>(
          initialValue: _truck?.str('id'),
          isExpanded: true,
          decoration: InputDecoration(labelText: tr('Truck'), helperText: tr('Its current trip is linked automatically')),
          items: [for (final t in list) DropdownMenuItem(value: t.str('id'), child: Text(t.str('registrationNumber') ?? ''))],
          onChanged: (id) => setState(() => _truck = list.firstWhere((t) => t.str('id') == id)),
        ),
      ),
      const SizedBox(height: 12),
      TextField(controller: _location, decoration: InputDecoration(labelText: tr('Where is the truck?')), onChanged: (_) => setState(() {})),
      const SizedBox(height: 12),
      TextField(controller: _description, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: tr('What happened?')), onChanged: (_) => setState(() {})),
      SwitchListTile(contentPadding: EdgeInsets.zero, value: _safety, onChanged: (v) => setState(() => _safety = v), title: Text(tr('Safety critical (brakes, steering, fire…)'))),
      SwitchListTile(contentPadding: EdgeInsets.zero, value: _roadside, onChanged: (v) => setState(() => _roadside = v), title: Text(tr('A roadside garage will repair it'))),
      if (_roadside) ...[
        TextField(controller: _garage, decoration: InputDecoration(labelText: tr('Garage'))),
        const SizedBox(height: 12),
        TextField(controller: _cost, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: tr('Expected cost'))),
        const SizedBox(height: 8),
        AlertStrip(message: tr('An emergency purchase requisition is raised for the repair cost.'), tone: AlertTone.info),
      ],
      const SizedBox(height: 16),
      if (_busy)
        const Center(child: CircularProgressIndicator())
      else
        FilledButton.icon(
          style: FilledButton.styleFrom(backgroundColor: Theme.of(context).colorScheme.error),
          onPressed: _ready ? _send : null,
          icon: const Icon(Iconsax.danger),
          label: Text(tr('Report breakdown')),
        ),
    ]);
  }
}
