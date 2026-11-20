import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/contact_actions.dart';
import '../../widgets/ui.dart';
import '../ops/allocation.dart';
import '../ops/driver_pool.dart';
import '../ops/tc_tools.dart';
import '../ops/fleet_documents.dart';
import '../ops/pool_requests.dart';
import '../ops/edit_details.dart';

/// Terminated, inactive or removed drivers stay out unless asked for (`former`).
final _allDriversProvider = FutureProvider.autoDispose.family<List<Json>, bool>((ref, former) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/fleet/drivers', query: former ? {'includeFormer': '1'} : null, timeout: const Duration(seconds: 60)));
});

String _name(Json d) =>
    d.str('displayName') ?? d.str('operationalName') ?? [d.obj('employee')?.str('firstName'), d.obj('employee')?.str('lastName')].whereType<String>().join(' ');

/// Every driver in scope (GET /fleet/drivers): status, truck, coordinator.
class DriversScreen extends ConsumerStatefulWidget {
  const DriversScreen({super.key});

  @override
  ConsumerState<DriversScreen> createState() => _DriversScreenState();
}

class _DriversScreenState extends ConsumerState<DriversScreen> {
  String _status = 'ALL';
  String _query = '';
  bool _former = false;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Drivers')), actions: [
        IconButton(tooltip: tr('Driver exchange history'), onPressed: () => openDriverHistory(context), icon: const Icon(Iconsax.arrow_swap_horizontal)),
        PopupMenuButton<String>(
          onSelected: (v) {
            if (v == 'former') setState(() => _former = !_former);
          },
          itemBuilder: (_) => [
            CheckedPopupMenuItem(value: 'former', checked: _former, child: Text(tr('Show former drivers'))),
          ],
        ),
      ]),
      floatingActionButton: canKeepDriverPool(ref.watch(sessionProvider))
          ? FloatingActionButton.extended(
              onPressed: () async {
                if (await addDriver(context, title: tr('Add driver'))) ref.invalidate(_allDriversProvider);
              },
              icon: const Icon(Iconsax.user_add),
              label: Text(tr('Add driver')),
            )
          : null,
      body: AsyncBody<List<Json>>(
        value: ref.watch(_allDriversProvider(_former)),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(_allDriversProvider(_former).future).then((_) {}),
        builder: (drivers) {
          bool inPool(Json d) => d['inReservePool'] == true;
          final counts = <String, int>{'ALL': drivers.length, 'NO_TRUCK': drivers.where((d) => d.str('assignedVehicleId') == null && !inPool(d)).length, 'POOL': drivers.where(inPool).length};
          for (final d in drivers) {
            counts[d.str('opStatus') ?? 'UNKNOWN'] = (counts[d.str('opStatus') ?? 'UNKNOWN'] ?? 0) + 1;
          }
          final statuses = ['ALL', 'ON_TRIP', 'AVAILABLE', 'ASSIGNED', 'NO_TRUCK', 'POOL', ...counts.keys.where((k) => !const {'ALL', 'ON_TRIP', 'AVAILABLE', 'ASSIGNED', 'NO_TRUCK', 'POOL'}.contains(k))]
              .where((s) => s == 'ALL' || (counts[s] ?? 0) > 0)
              .toList();
          final q = _query.toLowerCase();
          final rows = drivers.where((d) {
            if (_status == 'NO_TRUCK' && (d.str('assignedVehicleId') != null || inPool(d))) return false;
            if (_status == 'POOL' && !inPool(d)) return false;
            if (_status != 'ALL' && _status != 'NO_TRUCK' && _status != 'POOL' && d.str('opStatus') != _status) return false;
            if (q.isEmpty) return true;
            return [_name(d), d.str('displayPhone'), d.str('licenceNumber'), d.obj('assignedVehicle')?.str('registrationNumber'), d.obj('employee')?.str('employeeNo')]
                .whereType<String>()
                .any((s) => s.toLowerCase().contains(q));
          }).toList()
            ..sort((a, b) => _name(a).compareTo(_name(b)));
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            KpiGrid(children: [
              KpiTile(label: tr('On trip'), value: counts['ON_TRIP'] ?? 0, icon: Iconsax.routing, color: Accents.blue, onTap: () => setState(() => _status = 'ON_TRIP')),
              KpiTile(label: tr('Available'), value: counts['AVAILABLE'] ?? 0, icon: Iconsax.tick_circle, color: Accents.green, onTap: () => setState(() => _status = 'AVAILABLE')),
            ]),
            const SizedBox(height: 14),
            SearchField(hint: tr('Search driver, truck, phone, licence…'), onChanged: (v) => setState(() => _query = v.trim())),
            const SizedBox(height: 12),
            FilterPills<String>(
              options: statuses,
              value: statuses.contains(_status) ? _status : 'ALL',
              counts: counts,
              label: (s) => s == 'ALL' ? tr('All') : s == 'NO_TRUCK' ? tr('No truck') : s == 'POOL' ? tr('Reserve pool') : tr.code(s),
              onChanged: (s) => setState(() => _status = s),
            ),
            const SizedBox(height: 12),
            if (rows.isEmpty) EmptyView(title: tr('No drivers match'), icon: Iconsax.driving),
            for (var i = 0; i < rows.length; i++) Padding(padding: const EdgeInsets.only(bottom: 8), child: _DriverRow(driver: rows[i]).animateIn(i % 12)),
          ]);
        },
      ),
    );
  }
}

class _DriverRow extends ConsumerWidget {
  const _DriverRow({required this.driver});
  final Json driver;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final name = _name(driver);
    final phone = driver.str('displayPhone') ?? driver.str('operationalPhone') ?? driver.obj('employee')?.str('personalPhone');
    final coordinator = driver.obj('coordinator');
    final licence = driver.date('licenceExpiry');
    final licenceSoon = licence != null && licence.isBefore(DateTime.now().add(const Duration(days: 30)));
    return TileCard(
      title: name.isEmpty ? '—' : name,
      subtitle: [
        driver.obj('assignedVehicle')?.str('registrationNumber') ?? lastTruckLine(driver, tr) ?? tr('No truck'),
        if (coordinator != null) 'TC ${[coordinator.str('firstName'), coordinator.str('lastName')].whereType<String>().join(' ')}',
      ].join(' · '),
      icon: Iconsax.user,
      onTap: () => showActionSheet<void>(context, title: name.isEmpty ? tr('Driver') : name, builder: (_) => _DriverSheet(driver: driver)),
      trailing: Row(mainAxisSize: MainAxisSize.min, children: [
        StatusChip(driver.str('opStatus')),
        if (phone != null) IconButton(onPressed: () => launchUrl(Uri(scheme: 'tel', path: phone)), icon: const Icon(Iconsax.call, size: 20)),
      ]),
      footer: (licence != null || driver.obj('activeRestriction') != null || driver.str('category') == 'RESERVE')
          ? Wrap(spacing: 6, runSpacing: 6, children: [
              if (driver.str('category') == 'RESERVE') Tag(driver['inReservePool'] == true ? tr('Reserve pool') : tr('Reserve'), color: Accents.teal, icon: Iconsax.people),
              if (licence != null)
                Tag('${tr('Licence')} ${fmtDateTime(licence, lang: tr.lang).split(',').first}', color: licenceSoon ? Accents.red : Accents.slate, icon: Iconsax.personalcard),
              if (driver.obj('activeRestriction') != null) Tag(tr.code(driver.obj('activeRestriction')!.str('newStatus')), color: Accents.red, icon: Iconsax.danger),
            ])
          : null,
    );
  }
}

/// Driver details with the actions the viewer is allowed to take.
class _DriverSheet extends ConsumerWidget {
  const _DriverSheet({required this.driver});
  final Json driver;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final coordinator = driver.obj('coordinator');
    final phone = driver.str('displayPhone') ?? driver.str('operationalPhone') ?? driver.obj('employee')?.str('personalPhone');
    String date(String key) => driver.date(key) == null ? '—' : fmtDateTime(driver.date(key), lang: tr.lang).split(',').first;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      InfoGrid(children: [
        InfoTile(label: tr('Status'), value: tr.code(driver.str('opStatus')), icon: Iconsax.activity),
        InfoTile(label: tr('Truck'), value: driver.obj('assignedVehicle')?.str('registrationNumber') ?? lastTruckLine(driver, tr) ?? tr('No truck'), icon: Iconsax.truck),
        InfoTile(label: tr('Coordinator'), value: coordinator == null ? tr('Not assigned') : [coordinator.str('firstName'), coordinator.str('lastName')].whereType<String>().join(' '), icon: Iconsax.headphone),
        InfoTile(label: tr('Phone number'), value: phone ?? '—', icon: Iconsax.call),
        InfoTile(label: tr('Licence'), value: driver.str('licenceNumber') ?? '—', icon: Iconsax.personalcard),
        InfoTile(label: tr('Licence expiry'), value: date('licenceExpiry'), icon: Iconsax.calendar_1),
        InfoTile(label: tr('Passport'), value: driver.str('passportNumber') ?? '—', icon: Iconsax.global),
        InfoTile(label: tr('Passport expiry'), value: date('passportExpiry'), icon: Iconsax.calendar_1),
      ]),
      if (driver.obj('activeRestriction') != null) ...[
        const SizedBox(height: 12),
        AlertStrip(tone: AlertTone.error, message: '${tr.code(driver.obj('activeRestriction')!.str('newStatus'))}: ${driver.obj('activeRestriction')!.str('reason') ?? ''}'),
      ],
      const SizedBox(height: 16),
      if (phone != null) ...[
        FilledButton.icon(onPressed: () => callNumber(phone), icon: const Icon(Iconsax.call), label: Text(tr('Call'))),
        const SizedBox(height: 10),
        OutlinedButton.icon(
          onPressed: () => saveToContacts(context, tr, name: _name(driver), phone: phone, role: tr('Driver')),
          icon: const Icon(Iconsax.user_add),
          label: Text(tr('Save to contacts')),
        ),
      ],
      if (driver['inReservePool'] == true)
        FutureBuilder<Json>(
          future: poolMode(ref),
          builder: (_, snap) {
            final label = poolActionLabel(snap.data?.str('action'), tr);
            if (label == null) return const SizedBox.shrink();
            return Padding(
              padding: const EdgeInsets.only(top: 10),
              child: FilledButton.icon(
                onPressed: () async {
                  if (await reservePoolAction(context, ref, driver: driver)) {
                    ref.invalidate(_allDriversProvider);
                    if (context.mounted) Navigator.of(context).pop();
                  }
                },
                icon: const Icon(Iconsax.user_tick),
                label: Text(label),
              ),
            );
          },
        ),
      if (driver.str('id') != null && canEditDetails(session, 'DRIVER'))
        Padding(
          padding: const EdgeInsets.only(top: 10),
          child: OutlinedButton.icon(
            onPressed: () async {
              if (await openEditDetails(context, ref, ownerType: 'DRIVER', id: driver.str('id')!)) {
                ref.invalidate(_allDriversProvider);
                if (context.mounted) Navigator.of(context).pop();
              }
            },
            icon: const Icon(Iconsax.edit_2),
            label: Text(tr('Edit details')),
          ),
        ),
      if (driver.str('id') != null) DriverDocsSection(driverId: driver.str('id')!),
      const SizedBox(height: 10),
      OutlinedButton.icon(
        onPressed: () => openDriverHistory(context, driverId: driver.str('id'), title: _name(driver)),
        icon: const Icon(Iconsax.arrow_swap_horizontal),
        label: Text(tr('Truck history')),
      ),
      if (driver.obj('employee')?.obj('user') == null && canCreateDriverLogin(session)) ...[
        const SizedBox(height: 10),
        OutlinedButton.icon(
          onPressed: () async {
            if (await createDriverLogin(context, ref, driver)) {
              ref.invalidate(_allDriversProvider);
              if (context.mounted) Navigator.of(context).pop();
            }
          },
          icon: const Icon(Iconsax.user_add),
          label: Text(tr('Create login')),
        ),
      ],
      if (canKeepDriverPool(session) && (driver['inReservePool'] == true || (driver.str('assignedVehicleId') == null && driver['former'] != true))) ...[
        const SizedBox(height: 10),
        OutlinedButton.icon(
          onPressed: () async {
            if (await setDriverReserve(context, ref, driver, reserve: driver['inReservePool'] != true)) {
              ref.invalidate(_allDriversProvider);
              if (context.mounted) Navigator.of(context).pop();
            }
          },
          icon: Icon(driver['inReservePool'] == true ? Iconsax.user_remove : Iconsax.people, color: Accents.teal),
          label: Text(driver['inReservePool'] == true ? tr('Take out of the reserve pool') : tr('Put in the reserve pool')),
        ),
      ],
      if (session.can('fleet.coordinator.assign') && session.role != 'TRANSPORT_COORDINATOR') ...[
        const SizedBox(height: 10),
        OutlinedButton.icon(
          onPressed: () async {
            final picked = await chooseCoordinator(context, ref, title: tr('Coordinator'));
            if (picked == null || !context.mounted) return;
            try {
              await ref.read(apiProvider).post('/fleet/drivers/${driver.str('id')}/assign-coordinator', {'coordinatorId': picked.id});
              ref.invalidate(_allDriversProvider);
              if (context.mounted) {
                Navigator.of(context).pop();
                showMessage(context, picked.id == null ? tr('Coordinator removed') : picked.name);
              }
            } catch (e) {
              if (context.mounted) showMessage(context, e.toString(), error: true);
            }
          },
          icon: const Icon(Iconsax.headphone),
          label: Text(tr('Change coordinator')),
        ),
      ],
      if (session.can('fleet.driver.password.reset')) ...[
        const SizedBox(height: 10),
        OutlinedButton.icon(onPressed: () => resetDriverPassword(context, ref, driver), icon: const Icon(Iconsax.key), label: Text(tr('Reset password'))),
      ],
      // HR / TM / OM for any driver; a TC for their own drivers (the server checks).
      if ((_statusManagers.contains(session.role) || session.role == 'TRANSPORT_COORDINATOR') && session.canAny(['fleet.driver.manage', 'fleet.driver.assign'])) ...[
        const SizedBox(height: 10),
        OutlinedButton.icon(
          onPressed: () async {
            final done = await showActionSheet<bool>(context, title: '${tr('Driver status')} · ${_name(driver)}', builder: (_) => _StatusForm(driver: driver));
            if (done == true) {
              ref.invalidate(_allDriversProvider);
              if (context.mounted) Navigator.of(context).pop();
            }
          },
          icon: const Icon(Iconsax.status),
          label: Text(tr('Change status / suspend')),
        ),
        if (driver.obj('activeRestriction') != null) ...[
          const SizedBox(height: 10),
          OutlinedButton.icon(
            onPressed: () async {
              final note = await askText(context, title: tr('Progress on this restriction'), confirm: tr('Save'));
              if (note == null || note.trim().length < 3 || !context.mounted) return;
              try {
                await ref.read(apiProvider).post('/fleet/drivers/${driver.str('id')}/status-progress', {'progressNote': note.trim()});
                if (context.mounted) showMessage(context, tr('Progress note saved'));
              } catch (e) {
                if (context.mounted) showMessage(context, e.toString(), error: true);
              }
            },
            icon: const Icon(Iconsax.note_2),
            label: Text(tr('Add progress note')),
          ),
        ],
      ],
    ]);
  }
}

/// Roles the server lets change a driver's restriction status
/// (STATUS_MANAGERS in backend/src/controllers/fleet/registryController.js).
const _statusManagers = {'SUPER_ADMIN', 'HR_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'};

const _driverStatuses = ['AVAILABLE', 'ON_LEAVE', 'SUSPENDED', 'MEDICAL_RESTRICTION', 'LICENCE_EXPIRED', 'INACTIVE', 'TERMINATED'];

class _StatusForm extends ConsumerStatefulWidget {
  const _StatusForm({required this.driver});
  final Json driver;

  @override
  ConsumerState<_StatusForm> createState() => _StatusFormState();
}

class _StatusFormState extends ConsumerState<_StatusForm> {
  late String? _status = widget.driver.str('opStatus');
  final _reason = TextEditingController();
  DateTime? _until;
  bool _busy = false;

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  bool get _valid {
    if (_status == null || _status == widget.driver.str('opStatus')) return false;
    final reason = _reason.text.trim();
    if (_status == 'SUSPENDED') return reason.length >= 5;
    return _status == 'AVAILABLE' || reason.isNotEmpty;
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).post('/fleet/drivers/${widget.driver.str('id')}/status', {
        'status': _status,
        'reason': _reason.text.trim(),
        if (_until != null) 'effectiveTo': _until!.toUtc().toIso8601String(),
      });
      if (!mounted) return;
      showMessage(context, '${tr('Driver status')}: ${tr.code(_status)}');
      Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final restricting = _status != null && _status != 'AVAILABLE';
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      ChoicePills<String>(
        options: _driverStatuses,
        value: _status,
        label: (s) => tr.code(s),
        colorOf: (s) => s == 'AVAILABLE' ? Accents.green : s == 'SUSPENDED' || s == 'TERMINATED' ? Accents.red : Accents.amber,
        onChanged: (s) => setState(() => _status = s),
      ),
      const SizedBox(height: 12),
      TextField(
        controller: _reason,
        maxLines: 3,
        onChanged: (_) => setState(() {}),
        decoration: InputDecoration(
          labelText: _status == 'SUSPENDED' ? tr('Suspension reason *') : restricting ? tr('Reason *') : tr('Note (optional)'),
          helperText: _status == 'AVAILABLE' ? tr('A driver still on a trip returns to Available when the trip ends.') : null,
        ),
      ),
      if (restricting) ...[
        const SizedBox(height: 12),
        OutlinedButton.icon(
          onPressed: () async {
            final now = DateTime.now();
            final picked = await showDatePicker(context: context, initialDate: _until ?? now.add(const Duration(days: 7)), firstDate: now, lastDate: now.add(const Duration(days: 730)));
            if (picked != null) setState(() => _until = picked);
          },
          icon: const Icon(Iconsax.calendar_1, size: 18),
          label: Text(_until == null ? tr('Until (optional)') : '${tr('Until')} ${fmtDateTime(_until, lang: tr.lang).split(',').first}'),
        ),
      ],
      const SizedBox(height: 16),
      GradientButton(
        label: _busy ? tr('Saving…') : tr('Save status'),
        colors: _status == 'SUSPENDED' || _status == 'TERMINATED' ? const [Accents.red] : null,
        onPressed: !_valid || _busy ? null : _save,
      ),
    ]);
  }
}
