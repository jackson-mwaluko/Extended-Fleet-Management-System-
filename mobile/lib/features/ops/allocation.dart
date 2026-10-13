import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../core/resource.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import 'ops_data.dart';

final _driversProvider = FutureProvider.autoDispose<List<Json>>((ref) async => asJsonList(await ref.watch(apiProvider).get('/fleet/drivers')));
final _coordinatorsProvider = FutureProvider.autoDispose<List<Json>>((ref) async => asJsonList(await ref.watch(apiProvider).get('/fleet/staff/coordinators')));

String driverName(Json d) =>
    d.str('displayName') ?? d.str('operationalName') ?? [d.obj('employee')?.str('firstName'), d.obj('employee')?.str('lastName')].whereType<String>().join(' ');

/// Allocate a driver to a truck (POST /fleet/vehicles/:id/assign-driver).
/// Pass `null` to take the current driver off the truck.
Future<void> pickDriverForTruck(BuildContext context, WidgetRef ref, {required String vehicleId, required String truck, String? currentDriverId}) async {
  final tr = ref.read(trProvider);
  final picked = await showActionSheet<_Pick>(context, title: '${tr('Driver for')} $truck', builder: (_) => _DriverPicker(currentId: currentDriverId));
  if (picked == null || !context.mounted) return;
  try {
    await ref.read(apiProvider).post('/fleet/vehicles/$vehicleId/assign-driver', {'driverId': picked.id});
    unawaited(reloadAfterChange(ref, myFleetResource, myFleetProvider));
    if (context.mounted) showMessage(context, picked.id == null ? tr('Driver removed from truck') : '${picked.name} → $truck');
  } catch (e) {
    if (context.mounted) showMessage(context, e.toString(), error: true);
  }
}

/// Put a truck (and its driver and open trips) under a coordinator
/// (POST /fleet/vehicles/:id/assign-coordinator). Managers only.
Future<void> pickCoordinatorForTruck(BuildContext context, WidgetRef ref, {required String vehicleId, required String truck}) async {
  final tr = ref.read(trProvider);
  final picked = await chooseCoordinator(context, ref, title: '${tr('Coordinator for')} $truck');
  if (picked == null || !context.mounted) return;
  try {
    await ref.read(apiProvider).post('/fleet/vehicles/$vehicleId/assign-coordinator', {'coordinatorId': picked.id});
    unawaited(reloadAfterChange(ref, myFleetResource, myFleetProvider));
    if (context.mounted) showMessage(context, picked.id == null ? tr('Coordinator removed') : '$truck → ${picked.name}');
  } catch (e) {
    if (context.mounted) showMessage(context, e.toString(), error: true);
  }
}

/// Lets a manager choose a Transport Coordinator (or none). Returns null if dismissed.
Future<({String? id, String name})?> chooseCoordinator(BuildContext context, WidgetRef ref, {required String title}) async {
  final picked = await showActionSheet<_Pick>(context, title: title, builder: (_) => const _CoordinatorPicker());
  return picked == null ? null : (id: picked.id, name: picked.name);
}

class _Pick {
  const _Pick(this.id, this.name);
  final String? id;
  final String name;
}

class _DriverPicker extends ConsumerStatefulWidget {
  const _DriverPicker({this.currentId});
  final String? currentId;

  @override
  ConsumerState<_DriverPicker> createState() => _DriverPickerState();
}

class _DriverPickerState extends ConsumerState<_DriverPicker> {
  String _query = '';
  bool _freeOnly = true;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return ref.watch(_driversProvider).when(
          loading: () => const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator())),
          error: (e, _) => AlertStrip(message: e.toString(), tone: AlertTone.error),
          data: (drivers) {
            final q = _query.toLowerCase();
            final rows = drivers.where((d) {
              if (_freeOnly && d.str('assignedVehicleId') != null && d.str('id') != widget.currentId) return false;
              if (q.isEmpty) return true;
              return [driverName(d), d.str('licenceNumber'), d.obj('employee')?.str('employeeNo')].whereType<String>().any((s) => s.toLowerCase().contains(q));
            }).toList()
              ..sort((a, b) => driverName(a).compareTo(driverName(b)));
            return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              SearchField(hint: tr('Search driver…'), onChanged: (v) => setState(() => _query = v.trim())),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: _freeOnly,
                onChanged: (v) => setState(() => _freeOnly = v),
                title: Text(tr('Only drivers without a truck')),
              ),
              if (widget.currentId != null)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Iconsax.user_remove, color: Accents.red),
                  title: Text(tr('Remove current driver'), style: const TextStyle(color: Accents.red, fontWeight: FontWeight.w700)),
                  onTap: () => Navigator.pop(context, const _Pick(null, '')),
                ),
              SizedBox(
                height: 380,
                child: rows.isEmpty
                    ? EmptyView(title: tr('No drivers match'), icon: Iconsax.user)
                    : ListView.builder(
                        itemCount: rows.length,
                        itemBuilder: (_, i) {
                          final d = rows[i];
                          final onTrip = d.str('opStatus') == 'ON_TRIP';
                          return ListTile(
                            contentPadding: EdgeInsets.zero,
                            enabled: !onTrip,
                            leading: CircleAvatar(child: Text(driverName(d).isEmpty ? '?' : driverName(d)[0])),
                            title: Text(driverName(d), style: const TextStyle(fontWeight: FontWeight.w700)),
                            subtitle: Text([d.obj('assignedVehicle')?.str('registrationNumber') ?? tr('No truck'), tr.code(d.str('opStatus'))].join(' · ')),
                            trailing: d.str('id') == widget.currentId ? const Icon(Iconsax.tick_circle, color: Accents.green) : null,
                            onTap: () => Navigator.pop(context, _Pick(d.str('id'), driverName(d))),
                          );
                        },
                      ),
              ),
            ]);
          },
        );
  }
}

class _CoordinatorPicker extends ConsumerWidget {
  const _CoordinatorPicker();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return ref.watch(_coordinatorsProvider).when(
          loading: () => const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator())),
          error: (e, _) => AlertStrip(message: e.toString(), tone: AlertTone.error),
          data: (rows) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            for (final c in rows)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const CircleAvatar(child: Icon(Iconsax.headphone, size: 18)),
                title: Text([c.str('firstName'), c.str('lastName')].whereType<String>().join(' '), style: const TextStyle(fontWeight: FontWeight.w700)),
                subtitle: Text([c.str('employeeNo'), c.str('personalPhone')].whereType<String>().join(' · ')),
                onTap: () => Navigator.pop(context, _Pick(c.str('id'), [c.str('firstName'), c.str('lastName')].whereType<String>().join(' '))),
              ),
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: const Icon(Iconsax.user_remove, color: Accents.red),
              title: Text(tr('No coordinator'), style: const TextStyle(color: Accents.red, fontWeight: FontWeight.w700)),
              onTap: () => Navigator.pop(context, const _Pick(null, '')),
            ),
          ]),
        );
  }
}

/// Allocation buttons shown on the truck detail screen for those allowed.
class AllocationPanel extends ConsumerWidget {
  const AllocationPanel({super.key, required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final vehicle = row.obj('vehicle') ?? const {};
    final id = vehicle.str('id');
    final reg = vehicle.str('registrationNumber') ?? '';
    final canDriver = session.can('fleet.driver.assign');
    final canTc = session.can('fleet.coordinator.assign') && session.role != 'TRANSPORT_COORDINATOR';
    if (id == null || (!canDriver && !canTc)) return const SizedBox.shrink();
    return Row(children: [
      if (canDriver)
        Expanded(
          child: OutlinedButton.icon(
            onPressed: () async {
              await pickDriverForTruck(context, ref, vehicleId: id, truck: reg, currentDriverId: row.obj('driver')?.str('id'));
              if (context.mounted) Navigator.of(context).pop();
            },
            icon: const Icon(Iconsax.user_edit, size: 18),
            label: Text(row.obj('driver') == null ? tr('Assign driver') : tr('Change driver')),
          ),
        ),
      if (canDriver && canTc) const SizedBox(width: 10),
      if (canTc)
        Expanded(
          child: OutlinedButton.icon(
            onPressed: () async {
              await pickCoordinatorForTruck(context, ref, vehicleId: id, truck: reg);
              if (context.mounted) Navigator.of(context).pop();
            },
            icon: const Icon(Iconsax.headphone, size: 18),
            label: Text(tr('Assign TC')),
          ),
        ),
    ]);
  }
}
