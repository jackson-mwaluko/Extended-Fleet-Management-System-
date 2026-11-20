// Add a driver from the phone, as on the web form:
//   • who: an employee in HR, or an external driver (name and phone); email,
//     date of birth, gender, nationality and licence class are optional; the
//     Driver ID (DRV-0001…) is given by the system
//   • photo, and the licence and passport — each with its number, expiry and a
//     picture or PDF (camera, gallery or Files); Transit needs a valid passport
//   • a truck (its trailer and TC come with it) or the reserve pool
// POST /fleet/drivers, then POST /fleet/vehicles/:id/assign-driver.
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../widgets/common.dart';
import '../../widgets/document_field.dart';
import '../../widgets/photo_field.dart';

/// 0754… or 754… become +255754…; a number with + is kept.
String normalisePhone(String v) {
  final s = v.replaceAll(RegExp(r'[\s-]'), '');
  if (s.isEmpty) return '';
  if (s.startsWith('+')) return s;
  if (s.startsWith('255')) return '+$s';
  return '+255${s.replaceFirst(RegExp('^0'), '')}';
}

const _nationalities = ['Tanzanian', 'Kenyan', 'Ugandan', 'Rwandan', 'Burundian', 'Zambian', 'Malawian', 'Congolese (DRC)', 'Mozambican', 'Other'];

/// The add-driver form. Returns true when a driver was added.
Future<bool> openAddDriverForm(BuildContext context, {required String title}) async =>
    await showActionSheet<bool>(context, title: title, builder: (_) => const AddDriverForm()) == true;

class AddDriverForm extends ConsumerStatefulWidget {
  const AddDriverForm({super.key});

  @override
  ConsumerState<AddDriverForm> createState() => _AddDriverFormState();
}

class _AddDriverFormState extends ConsumerState<AddDriverForm> {
  final _name = TextEditingController();
  final _phone = TextEditingController();
  final _email = TextEditingController();
  final _licenceClass = TextEditingController();
  final _licence = TextEditingController();
  final _passport = TextEditingController();
  final _reason = TextEditingController();
  final _tcReason = TextEditingController();
  // The TC the truck goes to, when changed here (null = it stays with its TC).
  Json? _newTc;
  DateTime? _dob;
  DateTime? _licenceExpiry;
  DateTime? _passportExpiry;
  String _gender = '';
  String _nationality = 'Tanzanian';
  String _work = 'LOCAL';
  Json? _employee;
  XFile? _photo;
  XFile? _licenceFile;
  XFile? _passportFile;
  bool _hasTruck = false;
  Json? _truck;
  String? _nextCode;
  bool _saving = false;

  String? _licenceTaken;
  String? _passportTaken;
  Timer? _checkTimer;

  @override
  void initState() {
    super.initState();
    _licence.addListener(_scheduleCheck);
    _passport.addListener(_scheduleCheck);
    ref.read(apiProvider).get('/fleet/drivers/next-code', cache: false).then((r) {
      if (mounted && r is Map) setState(() => _nextCode = r['code']?.toString());
    }).catchError((_) {});
  }

  void _scheduleCheck() {
    _checkTimer?.cancel();
    _checkTimer = Timer(const Duration(milliseconds: 500), () async {
      Future<String?> check(String param, String value) async {
        final v = value.trim().toUpperCase().replaceAll(RegExp('[^A-Z0-9]'), '');
        if (v.length < 4 || const {'TBA', 'TBD', 'NONE', 'NULL', 'UNKNOWN', 'PENDING'}.contains(v)) return null;
        try {
          final r = await ref.read(apiProvider).get('/fleet/drivers/duplicate-check', query: {param: value.trim()}, cache: false);
          return r is Map ? r['message']?.toString() : null;
        } catch (_) {
          return null;
        }
      }
      final licence = await check('licenceNumber', _licence.text);
      final passport = await check('passportNumber', _passport.text);
      if (mounted) setState(() { _licenceTaken = licence; _passportTaken = passport; });
    });
  }

  @override
  void dispose() {
    _checkTimer?.cancel();
    for (final c in [_name, _phone, _email, _licenceClass, _licence, _passport, _reason, _tcReason]) {
      c.dispose();
    }
    super.dispose();
  }

  /// What still has to be filled in, or null.
  String? _problem(Tr tr) {
    if (_employee == null && _name.text.trim().length < 3) return tr('Type the driver\'s full name, or link an employee');
    if (_employee == null && _phone.text.replaceAll(RegExp(r'\D'), '').length < 9) return tr('Type the driver\'s phone number');
    if (_licence.text.trim().isEmpty) return tr('Type the driving licence number');
    if (_licenceTaken != null) return _licenceTaken;
    if (_passportTaken != null) return _passportTaken;
    if (_work == 'CROSS_BORDER') {
      if (_passport.text.trim().isEmpty) return tr('Transit drivers need a passport number');
      if (_passportExpiry == null) return tr('Transit drivers need the passport expiry date');
      if (!_passportExpiry!.isAfter(DateTime.now())) return tr('This passport has expired; a transit driver needs a valid one');
    }
    if (_hasTruck && _truck == null) return tr('Pick the truck, or turn off "This driver has a truck"');
    if (_truck?.obj('assignedDriver') != null && _reason.text.trim().length < 5) return tr('Say why the current driver is coming off the truck');
    // Replacing a truck's TC needs a reason; giving a truck with no TC its first one does not.
    if (_newTc != null && _truck?.str('assignedCoordinatorId') != null && _tcReason.text.trim().length < 5) return tr('Say why the truck is changing TC');
    return null;
  }

  Future<void> _pickEmployee() async {
    final tr = ref.read(trProvider);
    final list = asJsonList(await ref.read(apiProvider).get('/fleet/staff/driver-candidates'));
    if (!mounted) return;
    final picked = await showActionSheet<Json>(context, title: tr('Link to employee'), builder: (ctx) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (list.isEmpty) EmptyView(title: tr('No unlinked driver employees'), icon: Iconsax.user),
      for (final e in list)
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: const CircleAvatar(child: Icon(Iconsax.user, size: 18)),
          title: Text([e.str('firstName'), e.str('lastName')].whereType<String>().join(' '), style: const TextStyle(fontWeight: FontWeight.w700)),
          subtitle: Text(e.str('employeeNo') ?? ''),
          onTap: () => Navigator.pop(ctx, e),
        ),
    ]));
    if (picked != null) setState(() => _employee = picked);
  }

  Future<void> _pickTruck() async {
    final tr = ref.read(trProvider);
    final list = asJsonList(await ref.read(apiProvider).get('/fleet/vehicles/picker', cache: false));
    if (!mounted) return;
    final picked = await showActionSheet<Json>(context, title: tr('Pick the truck'), builder: (_) => _TruckPicker(trucks: list));
    if (picked != null) setState(() { _truck = picked; _reason.clear(); _newTc = null; _tcReason.clear(); });
  }

  /// May hand the truck to another TC here (assign coordinators, or the Driver Pool duty).
  bool get _canChangeTc => ref.read(sessionProvider).canAny(['fleet.coordinator.assign', 'fleet.driver.pool.manage']);

  Future<void> _pickTc() async {
    final tr = ref.read(trProvider);
    final me = ref.read(sessionProvider).user?['id']?.toString();
    final list = asJsonList(await ref.read(apiProvider).get('/fleet/staff/coordinators', cache: false))
        .where((c) => c.str('id') != _truck?.str('assignedCoordinatorId'))
        .toList();
    if (!mounted) return;
    String nameOf(Json c) => [c.str('firstName'), c.str('lastName')].whereType<String>().join(' ');
    final picked = await showActionSheet<Json>(context, title: tr('New transport coordinator'), builder: (ctx) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (list.isEmpty) EmptyView(title: tr('No other Transport Coordinators'), icon: Iconsax.user),
      for (final c in list)
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: CircleAvatar(child: Text(nameOf(c).isEmpty ? '?' : nameOf(c)[0])),
          title: Text('${nameOf(c)}${c.obj('user')?.str('id') == me ? ' (${tr('you')})' : ''}', style: const TextStyle(fontWeight: FontWeight.w700)),
          subtitle: Text([c.str('employeeNo'), c.str('personalPhone')].whereType<String>().join(' · ')),
          onTap: () => Navigator.pop(ctx, {...c, 'name': nameOf(c)}),
        ),
    ]));
    if (picked != null) setState(() => _newTc = picked);
  }

  Future<DateTime?> _date(DateTime? current, {bool past = false}) => showDatePicker(
        context: context,
        firstDate: DateTime(past ? 1940 : 2000),
        lastDate: DateTime(2100),
        initialDate: current ?? (past ? DateTime(1990) : DateTime.now().add(const Duration(days: 365))),
      );

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    final problem = _problem(tr);
    if (problem != null) {
      showMessage(context, problem, error: true);
      return;
    }
    setState(() => _saving = true);
    final api = ref.read(apiProvider);
    String day(DateTime d) => d.toIso8601String().substring(0, 10);
    try {
      Map<String, dynamic>? photo;
      Map<String, dynamic>? licenceUp;
      Map<String, dynamic>? passportUp;
      if (_photo != null) photo = await api.upload(_photo!, path: '/fleet/uploads/driver-photo');
      if (_licenceFile != null) licenceUp = await api.upload(_licenceFile!);
      if (_passportFile != null) passportUp = await api.upload(_passportFile!);
      final created = await api.post('/fleet/drivers', {
        if (_employee != null) 'employeeId': _employee!.str('id') else ...{
          'externalName': _name.text.trim(),
          'externalPhone': normalisePhone(_phone.text),
          if (_email.text.trim().isNotEmpty) 'email': _email.text.trim(),
          if (_dob != null) 'dateOfBirth': day(_dob!),
          if (_gender.isNotEmpty) 'gender': _gender,
        },
        'nationality': _nationality,
        if (_licenceClass.text.trim().isNotEmpty) 'licenceClass': _licenceClass.text.trim(),
        'category': _work,
        'licenceNumber': _licence.text.trim(),
        if (_licenceExpiry != null) 'licenceExpiry': day(_licenceExpiry!),
        if (_passport.text.trim().isNotEmpty) 'passportNumber': _passport.text.trim(),
        if (_passportExpiry != null) 'passportExpiry': day(_passportExpiry!),
        if (photo != null) 'profilePhotoUrl': photo['url'],
        if (photo != null) 'profilePhotoKey': photo['key'],
        'documents': [
          {'type': 'DRIVING_LICENCE', 'number': _licence.text.trim(), if (_licenceExpiry != null) 'expiryDate': day(_licenceExpiry!), if (licenceUp != null) 'fileUrl': licenceUp['url'], if (licenceUp != null) 'fileKey': licenceUp['key']},
          if (_passport.text.trim().isNotEmpty || passportUp != null)
            {'type': 'PASSPORT', 'number': _passport.text.trim(), if (_passportExpiry != null) 'expiryDate': day(_passportExpiry!), if (passportUp != null) 'fileUrl': passportUp['url'], if (passportUp != null) 'fileKey': passportUp['key']},
        ],
        // No truck: the driver goes to the reserve pool for any TC to pick.
        'reservePool': !_hasTruck,
      });
      final driverId = created is Map ? created['id']?.toString() : null;
      String message = _hasTruck ? tr('Driver added') : tr('Driver added to the reserve pool');
      if (_hasTruck && _truck != null && driverId != null) {
        final truckId = _truck!.str('id');
        final hadTc = _truck!.str('assignedCoordinatorId') != null;
        final failed = <String>[];
        Future<void> putDriverOn() async {
          try {
            await api.post('/fleet/vehicles/$truckId/assign-driver', {
              'driverId': driverId,
              'reason': _truck!.obj('assignedDriver') != null ? _reason.text.trim() : 'New driver added',
            });
          } catch (e) {
            failed.add('${tr('Truck')}: $e');
          }
        }
        Future<void> moveTc() async {
          if (_newTc == null) return;
          try {
            await api.post('/fleet/vehicles/$truckId/assign-coordinator', {
              'coordinatorId': _newTc!.str('id'),
              'reason': hadTc ? _tcReason.text.trim() : 'New truck given a TC with its new driver',
            });
          } catch (e) {
            failed.add('${tr('TC')}: $e');
          }
        }
        if (hadTc) {
          await putDriverOn();
          await moveTc();
        } else {
          await moveTc();
          await putDriverOn();
        }
        message = failed.isEmpty
            ? '${tr('Driver added and put on')} ${_truck!.str('registrationNumber')}${_newTc != null ? ' · ${tr('TC')}: ${_newTc!.str('name')}' : ''}'
            : '${tr('Driver saved, but not everything went through')}: ${failed.join(' · ')}';
      }
      if (mounted) {
        showMessage(context, message);
        Navigator.pop(context, true);
      }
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
    String show(DateTime? d, String empty) => d == null ? empty : fmtDateTime(d, lang: tr.lang).split(',').first;
    Widget section(String title, IconData icon, Color colour) => Padding(
          padding: const EdgeInsets.only(top: 18, bottom: 10),
          child: Row(children: [
            Container(width: 30, height: 30, decoration: BoxDecoration(color: colour.withValues(alpha: .12), borderRadius: BorderRadius.circular(9)), child: Icon(icon, size: 17, color: colour)),
            const SizedBox(width: 10),
            Text(tr(title), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15.5)),
          ]),
        );
    Widget dateButton(String label, DateTime? value, VoidCallback onTap) =>
        OutlinedButton.icon(onPressed: onTap, icon: const Icon(Iconsax.calendar_1, size: 18), label: Align(alignment: Alignment.centerLeft, child: Text(show(value, label), overflow: TextOverflow.ellipsis)));
    final truck = _truck;
    final problem = _problem(tr);

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      // ── Who ──
      section('Who', Iconsax.user, const Color(0xFF2563EB)),
      Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(color: scheme.primary.withValues(alpha: .06), borderRadius: BorderRadius.circular(12)),
        child: Row(children: [
          Icon(Iconsax.personalcard, size: 18, color: scheme.primary),
          const SizedBox(width: 8),
          Expanded(child: Text('${tr('Driver ID')}: ${_nextCode ?? tr('given on save')}', style: const TextStyle(fontWeight: FontWeight.w800))),
        ]),
      ),
      const SizedBox(height: 10),
      OutlinedButton.icon(
        onPressed: _pickEmployee,
        icon: const Icon(Iconsax.personalcard),
        label: Text(_employee == null ? tr('An employee already in HR? Link them') : [_employee!.str('firstName'), _employee!.str('lastName')].whereType<String>().join(' ')),
      ),
      if (_employee != null) TextButton(onPressed: () => setState(() => _employee = null), child: Text(tr('Not an employee: type the name instead'))),
      if (_employee == null) ...[
        const SizedBox(height: 10),
        TextField(controller: _name, onChanged: (_) => setState(() {}), textCapitalization: TextCapitalization.words, decoration: InputDecoration(labelText: '${tr('Full name')} *')),
        const SizedBox(height: 10),
        TextField(controller: _phone, onChanged: (_) => setState(() {}), keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: '${tr('Phone number')} *', prefixText: '+255 ')),
        const SizedBox(height: 10),
        TextField(controller: _email, keyboardType: TextInputType.emailAddress, decoration: InputDecoration(labelText: tr('Email (optional)'))),
        const SizedBox(height: 10),
        Row(children: [
          Expanded(child: dateButton(tr('Date of birth (optional)'), _dob, () async { final d = await _date(_dob, past: true); if (d != null) setState(() => _dob = d); })),
          const SizedBox(width: 8),
          Expanded(
            child: DropdownButtonFormField<String>(
              initialValue: _gender,
              decoration: InputDecoration(labelText: tr('Gender'), isDense: true),
              items: [DropdownMenuItem(value: '', child: Text(tr('Not set'))), DropdownMenuItem(value: 'MALE', child: Text(tr('Male'))), DropdownMenuItem(value: 'FEMALE', child: Text(tr('Female')))],
              onChanged: (v) => setState(() => _gender = v ?? ''),
            ),
          ),
        ]),
      ],
      const SizedBox(height: 10),
      Row(children: [
        Expanded(
          child: DropdownButtonFormField<String>(
            initialValue: _nationality,
            decoration: InputDecoration(labelText: tr('Nationality'), isDense: true),
            items: [for (final n in _nationalities) DropdownMenuItem(value: n, child: Text(tr(n)))],
            onChanged: (v) => setState(() => _nationality = v ?? 'Tanzanian'),
          ),
        ),
        const SizedBox(width: 8),
        Expanded(child: TextField(controller: _licenceClass, decoration: InputDecoration(labelText: tr('Licence class (optional)'), isDense: true))),
      ]),
      const SizedBox(height: 12),
      PhotoField(label: 'Driver photo (optional)', file: _photo, onChanged: (f) => setState(() => _photo = f)),

      // ── Documents ──
      section('Documents', Iconsax.document_text, const Color(0xFF7C3AED)),
      SegmentedButton<String>(
        segments: [ButtonSegment(value: 'LOCAL', label: Text(tr('Local'))), ButtonSegment(value: 'CROSS_BORDER', label: Text(tr('Transit')))],
        selected: {_work},
        onSelectionChanged: (v) => setState(() => _work = v.first),
      ),
      const SizedBox(height: 4),
      Text(_work == 'CROSS_BORDER' ? tr('Transit drivers cross borders: a valid passport is required.') : tr('Local work: the passport is optional.'), style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
      const SizedBox(height: 12),
      _DocCard(colour: const Color(0xFF2563EB), title: tr('Driving licence'), children: [
        TextField(controller: _licence, onChanged: (_) => setState(() {}), decoration: InputDecoration(labelText: '${tr('Licence number')} *', errorText: _licenceTaken, errorMaxLines: 3)),
        const SizedBox(height: 10),
        dateButton(tr('Licence expiry (optional)'), _licenceExpiry, () async { final d = await _date(_licenceExpiry); if (d != null) setState(() => _licenceExpiry = d); }),
        const SizedBox(height: 10),
        DocumentField(label: 'Licence (photo or PDF)', file: _licenceFile, onChanged: (f) => setState(() => _licenceFile = f)),
      ]),
      const SizedBox(height: 12),
      _DocCard(colour: const Color(0xFF7C3AED), title: tr('Passport'), children: [
        TextField(controller: _passport, onChanged: (_) => setState(() {}), decoration: InputDecoration(labelText: _work == 'CROSS_BORDER' ? '${tr('Passport number')} *' : tr('Passport number (optional)'), errorText: _passportTaken, errorMaxLines: 3)),
        const SizedBox(height: 10),
        dateButton(_work == 'CROSS_BORDER' ? '${tr('Passport expiry')} *' : tr('Passport expiry (optional)'), _passportExpiry, () async { final d = await _date(_passportExpiry); if (d != null) setState(() => _passportExpiry = d); }),
        const SizedBox(height: 10),
        DocumentField(label: 'Passport (photo or PDF)', file: _passportFile, onChanged: (f) => setState(() => _passportFile = f)),
      ]),

      // ── Assignment ──
      section('Assignment', Iconsax.truck, const Color(0xFF0D9488)),
      SwitchListTile(
        contentPadding: EdgeInsets.zero,
        value: _hasTruck,
        onChanged: (v) => setState(() { _hasTruck = v; if (!v) _truck = null; }),
        title: Text(tr('This driver has a truck'), style: const TextStyle(fontWeight: FontWeight.w800)),
        subtitle: Text(_hasTruck ? tr('Pick the truck: its trailer and TC come with it.') : tr('Off: the driver goes to the reserve pool, for any TC to pick.')),
      ),
      if (_hasTruck) ...[
        OutlinedButton.icon(onPressed: _pickTruck, icon: const Icon(Iconsax.search_normal), label: Text(truck == null ? tr('Pick the truck') : truck.str('registrationNumber') ?? '')),
        if (truck != null) ...[
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(border: Border.all(color: scheme.outlineVariant), borderRadius: BorderRadius.circular(12)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('${tr('Trailer')}: ${truck.obj('hookedTrailer')?.str('registrationNumber') ?? tr('None')}'),
              Text('${tr('Transport coordinator')}: ${truck.obj('coordinator')?.str('name') ?? tr('None yet')}${_newTc != null ? ' → ${_newTc!.str('name')}' : ''}', style: TextStyle(fontWeight: _newTc != null ? FontWeight.w800 : null)),
              if ({'UNDER_MAINTENANCE', 'BREAKDOWN', 'ACCIDENT', 'OUT_OF_SERVICE', 'SUSPENDED'}.contains(truck.str('status')))
                Padding(padding: const EdgeInsets.only(top: 6), child: Text('${tr('Warning')}: ${tr.code(truck.str('status') ?? '')}', style: const TextStyle(color: Colors.red, fontWeight: FontWeight.w800))),
            ]),
          ),
          if (_canChangeTc) ...[
            const SizedBox(height: 8),
            Row(children: [
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: _pickTc,
                  icon: const Icon(Iconsax.user_edit),
                  label: Text(_newTc != null ? tr('Pick another TC') : truck.str('assignedCoordinatorId') != null ? tr('Change TC') : tr('Pick a TC')),
                ),
              ),
              if (_newTc != null) ...[
                const SizedBox(width: 8),
                TextButton(onPressed: () => setState(() { _newTc = null; _tcReason.clear(); }), child: Text(truck.str('assignedCoordinatorId') != null ? tr('Keep the TC') : tr('No TC'))),
              ],
            ]),
            if (_newTc != null && truck.str('assignedCoordinatorId') != null) ...[
              const SizedBox(height: 6),
              TextField(controller: _tcReason, onChanged: (_) => setState(() {}), maxLines: 2, decoration: InputDecoration(labelText: '${tr('Why is the truck changing TC?')} *', helperText: tr('Kept in the audit log; both TCs are told.'))),
            ],
          ],
          if (truck.obj('assignedDriver') != null) ...[
            const SizedBox(height: 8),
            Text('${truck.obj('assignedDriver')!.str('name')} ${tr('drives this truck now and will come off it.')}', style: const TextStyle(color: Colors.orange, fontWeight: FontWeight.w700)),
            const SizedBox(height: 6),
            TextField(controller: _reason, onChanged: (_) => setState(() {}), maxLines: 2, decoration: InputDecoration(labelText: '${tr('Why is the current driver coming off?')} *')),
          ],
        ],
      ] else
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(color: const Color(0xFF0D9488).withValues(alpha: .08), borderRadius: BorderRadius.circular(12)),
          child: Row(children: [
            const Icon(Iconsax.people, color: Color(0xFF0D9488)),
            const SizedBox(width: 10),
            Expanded(child: Text(tr('Reserve pool: no TC and no truck yet. Any Transport Coordinator can pick or request this driver.'))),
          ]),
        ),
      const SizedBox(height: 14),
      if (problem != null) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(problem, style: TextStyle(color: scheme.error, fontWeight: FontWeight.w700, fontSize: 12.5))),
      FilledButton.icon(
        onPressed: _saving || problem != null ? null : _save,
        icon: _saving ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.user_add),
        label: Text(_saving ? tr('Saving…') : _hasTruck && truck != null ? '${tr('Save and put on')} ${truck.str('registrationNumber')}' : tr('Save driver')),
      ),
    ]);
  }
}

class _DocCard extends StatelessWidget {
  const _DocCard({required this.colour, required this.title, required this.children});
  final Color colour;
  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(border: Border.all(color: Theme.of(context).colorScheme.outlineVariant), borderRadius: BorderRadius.circular(14)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [Container(width: 8, height: 8, decoration: BoxDecoration(color: colour, shape: BoxShape.circle)), const SizedBox(width: 8), Text(title, style: const TextStyle(fontWeight: FontWeight.w900))]),
          const SizedBox(height: 10),
          ...children,
        ]),
      );
}

/// The whole fleet, searchable by registration, driver or trailer.
class _TruckPicker extends ConsumerStatefulWidget {
  const _TruckPicker({required this.trucks});
  final List<Json> trucks;

  @override
  ConsumerState<_TruckPicker> createState() => _TruckPickerState();
}

class _TruckPickerState extends ConsumerState<_TruckPicker> {
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final q = _q.toLowerCase().replaceAll(' ', '');
    final shown = widget.trucks.where((t) {
      if (q.isEmpty) return true;
      final hay = [t.str('registrationNumber'), t.obj('assignedDriver')?.str('name'), t.obj('hookedTrailer')?.str('registrationNumber'), t.obj('coordinator')?.str('name')].whereType<String>().join(' ').toLowerCase().replaceAll(' ', '');
      return hay.contains(q);
    }).take(100).toList();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      TextField(autofocus: true, onChanged: (v) => setState(() => _q = v), decoration: InputDecoration(prefixIcon: const Icon(Iconsax.search_normal), hintText: tr('Search registration, driver, trailer…'))),
      const SizedBox(height: 8),
      if (shown.isEmpty) EmptyView(title: tr('No truck matches'), icon: Iconsax.truck),
      for (final t in shown)
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: const CircleAvatar(child: Icon(Iconsax.truck, size: 18)),
          title: Text(t.str('registrationNumber') ?? '', style: const TextStyle(fontWeight: FontWeight.w800)),
          subtitle: Text([
            t.obj('assignedDriver')?.str('name') != null ? '${tr('Driver')}: ${t.obj('assignedDriver')!.str('name')}' : tr('No driver'),
            if (t.obj('hookedTrailer') != null) '${tr('Trailer')}: ${t.obj('hookedTrailer')!.str('registrationNumber')}',
            tr.code(t.str('status') ?? ''),
          ].join(' · ')),
          onTap: () => Navigator.pop(context, t),
        ),
    ]);
  }
}
