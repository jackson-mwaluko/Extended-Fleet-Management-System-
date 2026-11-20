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
  if (picked.id == currentDriverId) return;
  // A reserve-pool driver when the admin chose "request": ask a manager instead of picking.
  if (picked.inPool && picked.id != null && _sessionOf(ref).role == 'TRANSPORT_COORDINATOR') {
    final mode = await poolMode(ref);
    if (!context.mounted) return;
    if (mode['action'] == 'REQUEST') {
      await requestPoolDriver(context, ref, driverId: picked.id!, driverName: picked.name, vehicleId: vehicleId, truck: truck, truckHasDriver: currentDriverId != null);
      return;
    }
  }
  // A driver on another truck is a move: ask first.
  final moving = picked.fromTruck != null;
  if (moving) {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        icon: const Icon(Iconsax.arrow_swap_horizontal, size: 30),
        title: Text('${tr('Move')} ${picked.name} ${tr('from')} ${picked.fromTruck} ${tr('to')} $truck?'),
        content: Text('${picked.fromTruck} ${tr('will be left without a driver.')}'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(tr('Yes, move them'))),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;
  }
  // Moving, replacing or removing a driver needs a reason (kept in the driver exchange history).
  String? reason;
  if (currentDriverId != null || moving) {
    reason = (await askText(
      context,
      title: moving
          ? '${tr('Why are you moving')} ${picked.name} ${tr('from')} ${picked.fromTruck} ${tr('to')} $truck?'
          : picked.id == null ? tr('Why are you taking the driver off this truck?') : tr('Why are you changing this driver?'),
      confirm: tr('Save'),
    ))?.trim();
    if (reason == null || !context.mounted) return;
    if (reason.length < 5) {
      showMessage(context, tr('Give a reason of at least 5 characters'), error: true);
      return;
    }
  }
  try {
    await ref.read(apiProvider).post('/fleet/vehicles/$vehicleId/assign-driver', {'driverId': picked.id, 'reason': ?reason});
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
    try {
      await ref.read(apiProvider).post('/fleet/vehicles/$vehicleId/assign-coordinator', {'coordinatorId': picked.id});
    } catch (e) {
      // Replacing or removing a truck's TC needs a reason (kept in the audit log): ask, then try again.
      if (!e.toString().contains('Say why') || !context.mounted) rethrow;
      final reason = (await askText(context, title: picked.id == null ? tr('Why is this truck losing its TC?') : '${tr('Why is')} $truck ${tr('moving to')} ${picked.name}?', confirm: tr('Save')))?.trim();
      if (reason == null || !context.mounted) return;
      if (reason.length < 5) {
        showMessage(context, tr('Give a reason of at least 5 characters'), error: true);
        return;
      }
      await ref.read(apiProvider).post('/fleet/vehicles/$vehicleId/assign-coordinator', {'coordinatorId': picked.id, 'reason': reason});
    }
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
  const _Pick(this.id, this.name, {this.fromTruck, this.inPool = false});
  final String? id;
  final String name;

  /// A reserve-pool driver: picked or requested, as the admin set it.
  final bool inPool;

  /// The truck the driver is on now, when picking them is a move.
  final String? fromTruck;
}

/// Statuses that may never be put on a truck: terminated, suspended, on leave…
const _cannotDrive = {'TERMINATED', 'INACTIVE', 'SUSPENDED', 'ON_LEAVE', 'MEDICAL_RESTRICTION', 'LICENCE_EXPIRED', 'ON_TRIP'};

/// Reserve pool first, then drivers without a truck, then drivers on another truck.
int _rank(Json d) => d['inReservePool'] == true ? 0 : d.str('assignedVehicleId') == null ? 1 : 2;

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
              // Never terminated, suspended, on leave or on a trip.
              if (_cannotDrive.contains(d.str('opStatus')) || d['former'] == true || d.obj('activeRestriction') != null) return false;
              if (_freeOnly && d.str('assignedVehicleId') != null && d.str('id') != widget.currentId) return false;
              if (q.isEmpty) return true;
              return [driverName(d), d.str('licenceNumber'), d.obj('employee')?.str('employeeNo')].whereType<String>().any((s) => s.toLowerCase().contains(q));
            }).toList()
              ..sort((a, b) => _rank(a) != _rank(b) ? _rank(a) - _rank(b) : driverName(a).compareTo(driverName(b)));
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
                          const groups = ['Reserve pool', 'Drivers without a truck', 'On another truck'];
                          final header = i == 0 || _rank(rows[i - 1]) != _rank(d);
                          final pool = d['inReservePool'] == true;
                          final tile = ListTile(
                            contentPadding: EdgeInsets.zero,
                            leading: CircleAvatar(
                              backgroundColor: pool ? Accents.teal.withValues(alpha: .15) : null,
                              child: Text(driverName(d).isEmpty ? '?' : driverName(d)[0], style: TextStyle(color: pool ? Accents.teal : null, fontWeight: FontWeight.w800)),
                            ),
                            title: Text(driverName(d), style: const TextStyle(fontWeight: FontWeight.w700)),
                            subtitle: Text([
                              d.obj('assignedVehicle')?.str('registrationNumber') ?? (d['inReservePool'] == true ? tr('Reserve pool') : tr('No truck')),
                              tr.code(d.str('opStatus')),
                              if (d.obj('assignedVehicle') == null && d.obj('lastTruck')?.str('registrationNumber') != null) '${tr('Last truck')}: ${d.obj('lastTruck')!.str('registrationNumber')}',
                            ].join(' · ')),
                            trailing: d.str('id') == widget.currentId ? const Icon(Iconsax.tick_circle, color: Accents.green) : null,
                            onTap: () => Navigator.pop(context, _Pick(d.str('id'), driverName(d), fromTruck: d.str('id') == widget.currentId ? null : d.obj('assignedVehicle')?.str('registrationNumber'), inPool: d['inReservePool'] == true)),
                          );
                          if (!header) return tile;
                          return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Padding(
                              padding: EdgeInsets.only(top: i == 0 ? 0 : 10, bottom: 2),
                              child: Text(tr(groups[_rank(d)]).toUpperCase(), style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, letterSpacing: .4, color: pool ? Accents.teal : Theme.of(context).colorScheme.onSurfaceVariant)),
                            ),
                            tile,
                          ]);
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


Session _sessionOf(WidgetRef ref) => ref.read(sessionProvider);

/// What the reserve-pool button does for this person: {mode, canApprove, action: ALLOCATE|PICK|REQUEST|NONE}.
Future<Json> poolMode(WidgetRef ref) async {
  try {
    final r = await ref.read(apiProvider).get('/fleet/reserve-pool/mode', cache: false);
    return r is Map ? Map<String, dynamic>.from(r) : <String, dynamic>{};
  } catch (_) {
    return <String, dynamic>{};
  }
}

/// Ask for a reserve-pool driver for one of my trucks (POST /fleet/pool-requests).
/// A TM, OM or Driver Pool officer approves (the driver goes on at once) or rejects.
Future<void> requestPoolDriver(BuildContext context, WidgetRef ref, {required String driverId, required String driverName, required String vehicleId, required String truck, bool truckHasDriver = false}) async {
  final tr = ref.read(trProvider);
  String? reason;
  if (truckHasDriver) {
    reason = (await askText(context, title: '${tr('Why should the current driver come off')} $truck?', confirm: tr('Next')))?.trim();
    if (reason == null || !context.mounted) return;
    if (reason.length < 10) {
      showMessage(context, tr('Give a clear reason of at least 10 characters'), error: true);
      return;
    }
  }
  final note = (await askText(context, title: '${tr('Request')} $driverName ${tr('for')} $truck · ${tr('note for the approver (optional)')}', confirm: tr('Send request')))?.trim();
  if (note == null || !context.mounted) return;
  try {
    await ref.read(apiProvider).post('/fleet/pool-requests', {'driverId': driverId, 'vehicleId': vehicleId, 'reason': ?reason, if (note.isNotEmpty) 'note': note});
    if (context.mounted) showMessage(context, '${tr('Request sent for')} $driverName. ${tr('A manager will approve or reject it.')}');
  } catch (e) {
    if (context.mounted) showMessage(context, e.toString(), error: true);
  }
}
