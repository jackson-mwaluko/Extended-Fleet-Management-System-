import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';

import '../../../core/format.dart';
import '../../../core/i18n.dart';
import '../../../core/json.dart';
import '../../../widgets/common.dart';
import '../../../widgets/photo_field.dart';
import '../driver_data.dart';
import 'form_scaffold.dart';

// Claims a driver makes during an active trip: mileage (ongoing, return,
// additional), trip expenses (parking, weighbridge, tolls…) and fines. Each
// goes straight to the TC / Operations Manager approval queue and is saved
// on the phone when there is no signal.

double? _amountOf(TextEditingController c) => double.tryParse(c.text.replaceAll(',', '').trim());

// ── Mileage ─────────────────────────────────────────────────────────────────

const mileageKinds = ['ONGOING_MILEAGE', 'RETURN_MILEAGE', 'ADDITIONAL_MILEAGE'];

Future<void> openMileageForm(BuildContext context, WidgetRef ref, Json trip, {String kind = 'ONGOING_MILEAGE'}) async {
  final tr = ref.read(trProvider);
  final saved = await showActionSheet<bool>(context, title: tr('Mileage request'), builder: (_) => _MileageForm(trip: trip, kind: kind));
  if (saved == true) ref.invalidate(driverHomeProvider);
}

class _MileageForm extends ConsumerStatefulWidget {
  const _MileageForm({required this.trip, required this.kind});
  final Json trip;
  final String kind;

  @override
  ConsumerState<_MileageForm> createState() => _MileageFormState();
}

class _MileageFormState extends ConsumerState<_MileageForm> with SheetSubmit {
  late String _kind = widget.kind;
  final _amount = TextEditingController();
  final _km = TextEditingController();
  final _note = TextEditingController();

  /// The allowance the office set on the trip for this kind, if any.
  num? get _planned => switch (_kind) {
        'ONGOING_MILEAGE' => widget.trip.number('mileageAllowance'),
        'RETURN_MILEAGE' => widget.trip.number('returnMileageAllowance'),
        _ => null,
      };

  @override
  void initState() {
    super.initState();
    _prefill();
  }

  void _prefill() {
    final planned = _planned;
    _amount.text = planned == null ? '' : planned.round().toString();
  }

  @override
  void dispose() {
    _amount.dispose();
    _km.dispose();
    _note.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final planned = _planned;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      InfoTile(label: tr('Trip'), value: '${widget.trip.str('number') ?? ''} · ${widget.trip.str('origin') ?? ''} → ${widget.trip.str('destination') ?? ''}', icon: Iconsax.routing),
      const SizedBox(height: 14),
      ChoicePills<String>(
        options: mileageKinds,
        value: _kind,
        label: (k) => tr(switch (k) { 'ONGOING_MILEAGE' => 'Ongoing mileage', 'RETURN_MILEAGE' => 'Return mileage', _ => 'Additional mileage' }),
        onChanged: (k) => setState(() {
          _kind = k;
          _prefill();
        }),
      ),
      if (planned != null) ...[
        const SizedBox(height: 10),
        AlertStrip(tone: AlertTone.info, message: '${tr('Allowance set for this trip')}: ${fmtMoney(planned)}'),
      ],
      const SizedBox(height: 12),
      TextField(
        controller: _amount,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800),
        decoration: InputDecoration(labelText: tr('Amount'), suffixText: 'TZS'),
      ),
      const SizedBox(height: 12),
      TextField(controller: _km, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: tr('Distance (km, optional)'), suffixText: 'km')),
      const SizedBox(height: 12),
      TextField(
        controller: _note,
        minLines: 1,
        maxLines: 3,
        decoration: InputDecoration(labelText: _kind == 'ADDITIONAL_MILEAGE' ? tr('Why is extra mileage needed? *') : tr('Note (optional)')),
      ),
      const SizedBox(height: 14),
      submitArea(tr('Send mileage request'), () {
        final amount = _amountOf(_amount);
        if (amount == null || amount <= 0) return fail(tr('Enter the amount'));
        if (_kind == 'ADDITIONAL_MILEAGE' && _note.text.trim().isEmpty) return fail(tr('Say why extra mileage is needed'));
        submitWith(
          () => ref.read(driverRepositoryProvider).requestMileage({
            'tripId': widget.trip.str('id'),
            'kind': _kind,
            'amount': amount,
            'currency': 'TZS',
            'distanceKm': ?double.tryParse(_km.text.replaceAll(',', '').trim()),
            if (_note.text.trim().isNotEmpty) 'notes': _note.text.trim(),
          }),
          successMessage: tr('Mileage request sent'),
        );
      }),
    ]);
  }
}

// ── Trip expenses: parking, weighbridge, tolls, facilitation… ───────────────

const driverExpenseCategories = ['PARKING', 'WEIGHBRIDGE', 'TOLL', 'BORDER_FEE', 'ROAD_PERMIT', 'CUSTOMS', 'LOADING', 'OFFLOADING', 'ACCOMMODATION', 'MEALS', 'COMMUNICATION', 'OTHER'];

Future<void> openExpenseForm(BuildContext context, WidgetRef ref, Json trip, {String category = 'PARKING'}) async {
  final tr = ref.read(trProvider);
  final saved = await showActionSheet<bool>(context, title: tr('Trip expense'), builder: (_) => _ExpenseForm(trip: trip, category: category));
  if (saved == true) ref.invalidate(driverHomeProvider);
}

class _ExpenseForm extends ConsumerStatefulWidget {
  const _ExpenseForm({required this.trip, required this.category});
  final Json trip;
  final String category;

  @override
  ConsumerState<_ExpenseForm> createState() => _ExpenseFormState();
}

class _ExpenseFormState extends ConsumerState<_ExpenseForm> with SheetSubmit {
  late String _category = widget.category;
  final _amount = TextEditingController();
  final _desc = TextEditingController();
  XFile? _receipt;
  // An emergency on the road (breakdown, accident…): the emergency approvers hear at once.
  bool _emergency = false;

  @override
  void dispose() {
    _amount.dispose();
    _desc.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      ChoicePills<String>(options: driverExpenseCategories, value: _category, label: tr.code, onChanged: (c) => setState(() => _category = c)),
      const SizedBox(height: 12),
      TextField(
        controller: _amount,
        autofocus: true,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800),
        decoration: InputDecoration(labelText: tr('Amount paid'), suffixText: 'TZS'),
      ),
      const SizedBox(height: 12),
      TextField(controller: _desc, minLines: 1, maxLines: 3, decoration: InputDecoration(labelText: tr('Where / what for'))),
      const SizedBox(height: 12),
      PhotoField(label: 'Receipt photo', file: _receipt, onChanged: (f) => setState(() => _receipt = f)),
      const SizedBox(height: 4),
      SwitchListTile.adaptive(
        key: const ValueKey('expense-emergency'),
        contentPadding: EdgeInsets.zero,
        value: _emergency,
        onChanged: (v) => setState(() => _emergency = v),
        title: Text(tr('Emergency'), style: const TextStyle(fontWeight: FontWeight.w800)),
        subtitle: Text(tr('Sent straight to the emergency approvers, who can approve it at once.')),
      ),
      const SizedBox(height: 10),
      submitArea(tr('Send expense'), () {
        final amount = _amountOf(_amount);
        if (amount == null || amount <= 0) return fail(tr('Enter the amount'));
        submitWith(
          () => ref.read(driverRepositoryProvider).submitExpense({
            'tripId': widget.trip.str('id'),
            'category': _category,
            'amount': amount,
            'currency': 'TZS',
            if (_desc.text.trim().isNotEmpty) 'description': _desc.text.trim(),
            if (_emergency) 'isEmergency': true,
          }, receipt: _receipt),
          successMessage: tr('Expense sent for approval'),
        );
      }),
    ]);
  }
}

// ── Fines ───────────────────────────────────────────────────────────────────

const driverFineCategories = ['OVERSPEEDING', 'OVERLOADING', 'PARKING', 'DOCUMENTATION', 'DANGEROUS_DRIVING', 'WEIGHBRIDGE', 'PERMIT', 'OTHER'];

Future<void> openDriverFineForm(BuildContext context, WidgetRef ref, Json trip, {String? vehicleId}) async {
  final tr = ref.read(trProvider);
  final saved = await showActionSheet<bool>(context, title: tr('Record fine'), builder: (_) => _DriverFineForm(trip: trip, vehicleId: vehicleId));
  if (saved == true) ref.invalidate(driverHomeProvider);
}

class _DriverFineForm extends ConsumerStatefulWidget {
  const _DriverFineForm({required this.trip, this.vehicleId});
  final Json trip;
  final String? vehicleId;

  @override
  ConsumerState<_DriverFineForm> createState() => _DriverFineFormState();
}

class _DriverFineFormState extends ConsumerState<_DriverFineForm> with SheetSubmit {
  String _category = 'OVERSPEEDING';
  final _amount = TextEditingController();
  final _authority = TextEditingController();
  final _control = TextEditingController();
  final _location = TextEditingController();
  final _explanation = TextEditingController();
  XFile? _ticket;

  @override
  void dispose() {
    for (final c in [_amount, _authority, _control, _location, _explanation]) {
      c.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      ChoicePills<String>(options: driverFineCategories, value: _category, label: tr.code, onChanged: (c) => setState(() => _category = c)),
      const SizedBox(height: 12),
      TextField(
        controller: _amount,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800),
        decoration: InputDecoration(labelText: tr('Fine amount'), suffixText: 'TZS'),
      ),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(child: TextField(controller: _authority, decoration: InputDecoration(labelText: tr('Authority')))),
        const SizedBox(width: 10),
        Expanded(child: TextField(controller: _control, decoration: InputDecoration(labelText: tr('Control number')))),
      ]),
      const SizedBox(height: 12),
      TextField(controller: _location, decoration: InputDecoration(labelText: tr('Location'), prefixIcon: const Icon(Iconsax.location))),
      const SizedBox(height: 12),
      TextField(controller: _explanation, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: tr('What happened?'))),
      const SizedBox(height: 12),
      PhotoField(label: 'Fine evidence (photo of the ticket)', file: _ticket, onChanged: (f) => setState(() => _ticket = f)),
      const SizedBox(height: 14),
      submitArea(tr('Send fine'), () {
        final amount = _amountOf(_amount);
        if (amount == null || amount <= 0) return fail(tr('Enter the amount'));
        String? text(TextEditingController c) => c.text.trim().isEmpty ? null : c.text.trim();
        final now = DateTime.now();
        submitWith(
          () => ref.read(driverRepositoryProvider).recordFine({
            'tripId': widget.trip.str('id'),
            'vehicleId': widget.vehicleId ?? widget.trip.str('vehicleId'),
            'trailerId': widget.trip.str('trailerId'),
            'category': _category,
            'amount': amount,
            'currency': 'TZS',
            'authority': text(_authority),
            'controlNumber': text(_control),
            'location': text(_location),
            'driverExplanation': text(_explanation),
            'responsibleParty': 'DRIVER',
            'fineDate': DateTime.utc(now.year, now.month, now.day).toIso8601String(),
          }, ticket: _ticket),
          successMessage: tr('Fine sent to your coordinator'),
        );
      }),
    ]);
  }
}
