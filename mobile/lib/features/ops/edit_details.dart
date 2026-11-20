// Edit the details of a truck, trailer or driver from the phone — for
// Compliance (and anyone who may edit them on the web): make, model, year,
// chassis, ownership, payload… for an asset; name, phone, email, date of birth,
// gender, nationality, licence class for a driver.
//   truck   GET /fleet/vehicles/:id          PATCH /fleet/vehicles/:id
//   trailer GET /fleet/trailers/:id/360      PATCH /fleet/trailers/:id
//   driver  GET /fleet/drivers/:id           PATCH /fleet/drivers/:id
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../widgets/common.dart';
import 'add_driver_form.dart' show normalisePhone;

/// May edit truck / trailer / driver details.
bool canEditDetails(Session s, String ownerType) => s.canAny([
      'fleet.compliance.manage',
      if (ownerType == 'VEHICLE') 'fleet.vehicle.update',
      if (ownerType == 'TRAILER') 'fleet.trailer.update',
      if (ownerType == 'DRIVER') ...['fleet.driver.manage', 'fleet.driver.pool.manage'],
    ]);

/// Opens the edit sheet. Returns true when something was saved.
Future<bool> openEditDetails(BuildContext context, WidgetRef ref, {required String ownerType, required String id}) async {
  final tr = ref.read(trProvider);
  final api = ref.read(apiProvider);
  Json? current;
  try {
    final r = switch (ownerType) {
      'TRAILER' => await api.get('/fleet/trailers/$id/360', cache: false),
      'DRIVER' => await api.get('/fleet/drivers/$id', cache: false),
      _ => await api.get('/fleet/vehicles/$id', cache: false),
    };
    if (r is Map) current = ownerType == 'TRAILER' ? Map<String, dynamic>.from(r['trailer'] as Map? ?? {}) : Map<String, dynamic>.from(r);
  } catch (e) {
    if (context.mounted) showMessage(context, e.toString(), error: true);
    return false;
  }
  if (!context.mounted || current == null) return false;
  final title = switch (ownerType) { 'TRAILER' => tr('Edit trailer details'), 'DRIVER' => tr('Edit driver details'), _ => tr('Edit truck details') };
  return await showActionSheet<bool>(context, title: title, builder: (_) => _EditForm(ownerType: ownerType, id: id, current: current!)) == true;
}

class _EditForm extends ConsumerStatefulWidget {
  const _EditForm({required this.ownerType, required this.id, required this.current});
  final String ownerType;
  final String id;
  final Json current;

  @override
  ConsumerState<_EditForm> createState() => _EditFormState();
}

const _ownership = ['OWNED', 'LEASED', 'RENTED', 'CONTRACTED'];
const _nationalities = ['Tanzanian', 'Kenyan', 'Ugandan', 'Rwandan', 'Burundian', 'Zambian', 'Malawian', 'Congolese (DRC)', 'Mozambican', 'Other'];

class _EditFormState extends ConsumerState<_EditForm> {
  late final bool _driver = widget.ownerType == 'DRIVER';
  late final bool _trailer = widget.ownerType == 'TRAILER';
  late final bool _external = _driver && widget.current.str('employeeId') == null;
  late final Map<String, TextEditingController> _c = {
    for (final k in _driver
        ? ['externalName', 'externalPhone', 'email', 'licenceClass', 'operationalName']
        : ['make', 'model', 'year', 'chassisNumber', 'payloadCapacity', 'ownerName', if (_trailer) ...['trailerType', 'axles'] else ...['engineNumber', 'colour']])
      k: TextEditingController(text: widget.current[k]?.toString() ?? ''),
  };
  late String _ownershipType = widget.current.str('ownershipType') ?? 'OWNED';
  late String _gender = widget.current.str('gender') ?? '';
  late String _nationality = widget.current.str('nationality') ?? '';
  late DateTime? _dob = widget.current.date('dateOfBirth');
  bool _saving = false;

  @override
  void dispose() {
    for (final c in _c.values) {
      c.dispose();
    }
    super.dispose();
  }

  String _t(String k) => _c[k]!.text.trim();

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    if (_external && _t('externalName').length < 3) {
      showMessage(context, tr('The driver needs a name'), error: true);
      return;
    }
    setState(() => _saving = true);
    try {
      final Map<String, Object?> body;
      if (_driver) {
        body = {
          if (_external) 'externalName': _t('externalName'),
          if (_external) 'externalPhone': normalisePhone(_t('externalPhone')),
          'email': _t('email'),
          'licenceClass': _t('licenceClass').isEmpty ? null : _t('licenceClass'),
          'operationalName': _t('operationalName'),
          'gender': _gender,
          'nationality': _nationality.isEmpty ? null : _nationality,
          'dateOfBirth': _dob?.toIso8601String().substring(0, 10),
        };
      } else {
        body = {
          'make': _t('make').isEmpty ? null : _t('make'),
          'model': _t('model').isEmpty ? null : _t('model'),
          'year': int.tryParse(_t('year')),
          'chassisNumber': _t('chassisNumber').isEmpty ? null : _t('chassisNumber'),
          'payloadCapacity': num.tryParse(_t('payloadCapacity')),
          'ownershipType': _ownershipType,
          'ownerName': _ownershipType == 'OWNED' || _t('ownerName').isEmpty ? null : _t('ownerName'),
          if (_trailer) 'trailerType': _t('trailerType').isEmpty ? null : _t('trailerType'),
          if (_trailer) 'axles': int.tryParse(_t('axles')),
          if (!_trailer) 'engineNumber': _t('engineNumber').isEmpty ? null : _t('engineNumber'),
          if (!_trailer) 'colour': _t('colour').isEmpty ? null : _t('colour'),
        };
      }
      final path = switch (widget.ownerType) { 'TRAILER' => '/fleet/trailers/${widget.id}', 'DRIVER' => '/fleet/drivers/${widget.id}', _ => '/fleet/vehicles/${widget.id}' };
      await ref.read(apiProvider).patch(path, body);
      if (!mounted) return;
      showMessage(context, tr('Details saved'));
      Navigator.pop(context, true);
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    Widget field(String k, String label, {bool number = false, bool caps = false, TextInputType? type}) => Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: TextField(
            controller: _c[k],
            keyboardType: type ?? (number ? TextInputType.number : TextInputType.text),
            textCapitalization: caps ? TextCapitalization.characters : TextCapitalization.words,
            decoration: InputDecoration(labelText: tr(label), isDense: true),
          ),
        );
    final children = <Widget>[];
    if (_driver) {
      if (_external) {
        children.addAll([field('externalName', 'Full name'), field('externalPhone', 'Phone number', type: TextInputType.phone)]);
      } else {
        children.add(Padding(padding: const EdgeInsets.only(bottom: 10), child: Text(tr('The name and phone of an employee come from HR and are changed there.'), style: TextStyle(fontSize: 12.5, color: Theme.of(context).colorScheme.onSurfaceVariant))));
      }
      children.addAll([
        field('email', 'Email', type: TextInputType.emailAddress),
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: OutlinedButton.icon(
            onPressed: () async {
              final d = await showDatePicker(context: context, firstDate: DateTime(1940), lastDate: DateTime.now(), initialDate: _dob ?? DateTime(1990));
              if (d != null) setState(() => _dob = d);
            },
            icon: const Icon(Iconsax.calendar_1),
            label: Text(_dob == null ? tr('Date of birth') : '${tr('Date of birth')}: ${fmtDateTime(_dob, lang: tr.lang).split(',').first}'),
          ),
        ),
        Row(children: [
          Expanded(
            child: DropdownButtonFormField<String>(
              initialValue: const {'', 'MALE', 'FEMALE'}.contains(_gender) ? _gender : '',
              decoration: InputDecoration(labelText: tr('Gender'), isDense: true),
              items: [DropdownMenuItem(value: '', child: Text(tr('Not set'))), DropdownMenuItem(value: 'MALE', child: Text(tr('Male'))), DropdownMenuItem(value: 'FEMALE', child: Text(tr('Female')))],
              onChanged: (v) => setState(() => _gender = v ?? ''),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: DropdownButtonFormField<String>(
              initialValue: _nationalities.contains(_nationality) ? _nationality : '',
              decoration: InputDecoration(labelText: tr('Nationality'), isDense: true),
              items: [DropdownMenuItem(value: '', child: Text(tr('Not set'))), for (final n in _nationalities) DropdownMenuItem(value: n, child: Text(tr(n)))],
              onChanged: (v) => setState(() => _nationality = v ?? ''),
            ),
          ),
        ]),
        const SizedBox(height: 10),
        field('licenceClass', 'Licence class'),
        field('operationalName', 'Operational name'),
      ]);
    } else {
      children.addAll([
        Row(children: [Expanded(child: field('make', 'Make')), const SizedBox(width: 8), Expanded(child: field('model', 'Model'))]),
        Row(children: [Expanded(child: field('year', 'Year', number: true)), const SizedBox(width: 8), Expanded(flex: 2, child: field('chassisNumber', 'Chassis number', caps: true))]),
        if (_trailer)
          Row(children: [Expanded(flex: 2, child: field('trailerType', 'Trailer type')), const SizedBox(width: 8), Expanded(child: field('axles', 'Axles', number: true))])
        else
          Row(children: [Expanded(flex: 2, child: field('engineNumber', 'Engine number', caps: true)), const SizedBox(width: 8), Expanded(child: field('colour', 'Colour'))]),
        field('payloadCapacity', 'Payload capacity (tonnes)', number: true),
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: DropdownButtonFormField<String>(
            initialValue: _ownership.contains(_ownershipType) ? _ownershipType : 'OWNED',
            decoration: InputDecoration(labelText: tr('Ownership'), isDense: true),
            items: [for (final o in _ownership) DropdownMenuItem(value: o, child: Text(tr.code(o)))],
            onChanged: (v) => setState(() => _ownershipType = v ?? 'OWNED'),
          ),
        ),
        if (_ownershipType != 'OWNED') field('ownerName', 'Owner / leasing company'),
      ]);
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      ...children,
      const SizedBox(height: 6),
      FilledButton.icon(
        onPressed: _saving ? null : _save,
        icon: _saving ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.tick_circle),
        label: Text(_saving ? tr('Saving…') : tr('Save details')),
      ),
    ]);
  }
}
