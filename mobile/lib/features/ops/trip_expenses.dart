import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import 'route_charges.dart';

/// Add a shipment's trip expenses from the phone, as on the web: quick
/// buttons (weighbridge, road toll, toll gate, border fee, parking, police,
/// other), one line per expense with its receipt photo, then date paid, paid
/// by and paid to for all of them. Each line is a trip expense linked to the
/// shipment, its truck and driver, and goes for approval (or is kept as a
/// draft). Planned route charges are paid from the route-charges card instead.
/// POST /fleet/expenses per line · GET /fleet/expense-categories

bool canAddTripExpenses(Session s) => s.role != 'DRIVER' && s.can('fleet.expense.submit');

const _quick = [
  ('WEIGHBRIDGE', 'Weighbridge', Iconsax.weight),
  ('TOLL', 'Road toll', Iconsax.money_send),
  ('TOLL_GATE', 'Toll gate', Iconsax.money_send),
  ('BORDER_FEE', 'Border fee', Iconsax.flag),
  ('PARKING', 'Parking', Iconsax.car),
  ('POLICE_CHARGE', 'Police charge', Iconsax.shield),
  ('OTHER', 'Other', Iconsax.more),
];
const _currencies = ['TZS', 'USD', 'ZMW', 'KES', 'CDF', 'MWK', 'UGX'];
const _methods = [('CASH', 'Cash'), ('MOBILE_MONEY', 'Mobile money'), ('CARD', 'Card'), ('BANK', 'Bank'), ('VOUCHER', 'Voucher'), ('COMPANY_ACCOUNT', 'Company account')];

Future<bool> openTripExpenses(BuildContext context, Json trip) async =>
    await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => TripExpensesScreen(trip: trip))) == true;

class _Line {
  _Line(this.code);
  String code;
  final place = TextEditingController();
  final amount = TextEditingController();
  String currency = 'TZS';
  XFile? receipt;
  String? error;
  double? get value => double.tryParse(amount.text.replaceAll(',', ''));
  void dispose() {
    place.dispose();
    amount.dispose();
  }
}

class TripExpensesScreen extends ConsumerStatefulWidget {
  const TripExpensesScreen({super.key, required this.trip});
  final Json trip;

  @override
  ConsumerState<TripExpensesScreen> createState() => _TripExpensesScreenState();
}

class _TripExpensesScreenState extends ConsumerState<TripExpensesScreen> {
  List<Json> _categories = const [];
  final List<_Line> _lines = [];
  DateTime _paidOn = DateTime.now();
  String _method = 'CASH';
  final _payee = TextEditingController();
  bool _emergency = false;
  bool _saving = false;
  bool _savedAny = false;

  @override
  void initState() {
    super.initState();
    ref.read(apiProvider).get('/fleet/expense-categories').then((rows) {
      if (mounted) setState(() => _categories = (rows is List ? rows : const []).map(asJson).where((c) => c['isActive'] != false).toList());
    }).catchError((_) {});
  }

  @override
  void dispose() {
    for (final l in _lines) {
      l.dispose();
    }
    _payee.dispose();
    super.dispose();
  }

  // A category the company has switched off falls back to "Other".
  String _codeFor(String code) => _categories.isEmpty || _categories.any((c) => c.str('code') == code) ? code : 'OTHER';
  String _labelFor(String code, Tr tr) => _categories.firstWhere((c) => c.str('code') == code, orElse: () => const {}).str('label') ?? tr(_quick.firstWhere((q) => q.$1 == code, orElse: () => (code, code, Iconsax.more)).$2);
  bool _needsReceipt(String code) => _categories.firstWhere((c) => c.str('code') == code, orElse: () => const {})['requiresReceipt'] == true;

  void _add(String code) => setState(() => _lines.add(_Line(_codeFor(code))));

  Map<String, double> get _totals {
    final m = <String, double>{};
    for (final l in _lines) {
      final v = l.value;
      if (v != null && v > 0) m[l.currency] = (m[l.currency] ?? 0) + v;
    }
    return m;
  }

  Future<void> _save({required bool submit}) async {
    final tr = ref.read(trProvider);
    if (_lines.isEmpty) return showMessage(context, tr('Add at least one expense'), error: true);
    var bad = false;
    for (final l in _lines) {
      l.error = (l.value ?? 0) > 0 ? null : tr('Enter the amount');
      bad = bad || l.error != null;
    }
    if (bad) return setState(() {});
    setState(() => _saving = true);
    final api = ref.read(apiProvider);
    final failed = <_Line>[];
    var done = 0;
    for (final l in List.of(_lines)) {
      try {
        String? receiptKey;
        if (l.receipt != null) receiptKey = (await api.upload(l.receipt!)).str('key');
        await api.post('/fleet/expenses', {
          'tripId': widget.trip.str('id'),
          'categoryCode': l.code,
          'description': l.place.text.trim().isEmpty ? _labelFor(l.code, tr) : l.place.text.trim(),
          'amount': l.value,
          'currency': l.currency,
          'expenseDate': DateTime(_paidOn.year, _paidOn.month, _paidOn.day, 12).toUtc().toIso8601String(),
          'paymentMethod': _method,
          if (_payee.text.trim().isNotEmpty) 'payee': _payee.text.trim(),
          'receiptKey': ?receiptKey,
          if (_emergency) 'isEmergency': true,
          'submit': submit,
        });
        done++;
      } catch (e) {
        l.error = e.toString();
        failed.add(l);
      }
    }
    if (!mounted) return;
    setState(() {
      _saving = false;
      _savedAny = _savedAny || done > 0;
      // Keep only the lines that failed, so they can be fixed and sent again.
      for (final l in _lines.where((l) => !failed.contains(l))) {
        l.dispose();
      }
      _lines.removeWhere((l) => !failed.contains(l));
    });
    if (done > 0) showMessage(context, '$done ${tr(submit ? 'sent for approval' : 'saved as draft')}');
    if (failed.isEmpty) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final trip = widget.trip;
    final totals = _totals;
    final title = [trip.str('shipmentNumber') ?? trip.str('number'), trip.obj('vehicle')?.str('registrationNumber') ?? trip.str('truckNumber')].whereType<String>().join(' · ');
    return PopScope(
      canPop: !_saving,
      onPopInvokedWithResult: (didPop, _) {},
      child: Scaffold(
        appBar: AppBar(
          title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(tr('Add trip expenses')),
            if (title.isNotEmpty) Text(title, style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
          ]),
          leading: BackButton(onPressed: () => Navigator.of(context).pop(_savedAny)),
        ),
        body: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 120), children: [
          if (trip.str('routeId') != null) RouteChargesCard(trip: trip, onChanged: () => _savedAny = true),
          const SizedBox(height: 14),
          Text(tr('Add an expense'), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final (code, label, icon) in _quick)
              OutlinedButton.icon(onPressed: () => _add(code), icon: Icon(icon, size: 18), label: Text(tr(label))),
          ]),
          const SizedBox(height: 12),
          if (_lines.isEmpty)
            Container(
              padding: const EdgeInsets.all(24),
              decoration: BoxDecoration(borderRadius: BorderRadius.circular(12), border: Border.all(color: Theme.of(context).dividerColor)),
              child: Text(tr('Pick an expense type above to add a line.'), textAlign: TextAlign.center, style: TextStyle(color: scheme.onSurfaceVariant)),
            ),
          for (final (i, l) in _lines.indexed) _lineCard(i, l, tr),
          if (_lines.isNotEmpty) ...[
            const SizedBox(height: 6),
            Row(children: [
              Expanded(
                child: InkWell(
                  onTap: () async {
                    final now = DateTime.now();
                    final d = await showDatePicker(context: context, initialDate: _paidOn, firstDate: now.subtract(const Duration(days: 60)), lastDate: now);
                    if (d != null) setState(() => _paidOn = d);
                  },
                  child: InputDecorator(decoration: InputDecoration(labelText: tr('Date paid')), child: Text(fmtDate(_paidOn, lang: tr.lang))),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: DropdownButtonFormField<String>(
                  isExpanded: true,
                  initialValue: _method,
                  decoration: InputDecoration(labelText: tr('Paid by')),
                  items: [for (final (v, l) in _methods) DropdownMenuItem(value: v, child: Text(tr(l)))],
                  onChanged: (v) => setState(() => _method = v ?? 'CASH'),
                ),
              ),
            ]),
            const SizedBox(height: 10),
            TextField(controller: _payee, decoration: InputDecoration(labelText: tr('Paid to (optional)'))),
            SwitchListTile.adaptive(
              contentPadding: EdgeInsets.zero,
              value: _emergency,
              onChanged: (v) => setState(() => _emergency = v),
              title: Text(tr('Emergency'), style: const TextStyle(fontWeight: FontWeight.w800)),
              subtitle: Text(tr('Sent straight to the emergency approvers, who can approve it at once.')),
            ),
            const SizedBox(height: 10),
            Text(tr('Each line is linked to this shipment, its truck and driver, and counts as a cost once Finance approves it.'), style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
          ],
        ]),
        bottomNavigationBar: _lines.isEmpty
            ? null
            : SafeArea(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                  child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    if (totals.isNotEmpty)
                      Text('${tr('Total')}: ${totals.entries.map((e) => fmtMoney(e.value, e.key)).join(' + ')}', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
                    const SizedBox(height: 8),
                    Row(children: [
                      Expanded(child: OutlinedButton(onPressed: _saving ? null : () => _save(submit: false), child: Text(tr('Save as draft')))),
                      const SizedBox(width: 10),
                      Expanded(
                        flex: 2,
                        child: FilledButton(
                          onPressed: _saving ? null : () => _save(submit: true),
                          child: Text(_saving ? tr('Saving…') : '${tr('Submit')} ${_lines.length} ${tr('for approval')}'),
                        ),
                      ),
                    ]),
                  ]),
                ),
              ),
      ),
    );
  }

  Widget _lineCard(int i, _Line l, Tr tr) {
    final options = _categories.isNotEmpty ? [for (final c in _categories) (c.str('code')!, c.str('label') ?? c.str('code')!)] : [for (final q in _quick) (q.$1, tr(q.$2))];
    final needsReceipt = _needsReceipt(l.code);
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: SectionCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Expanded(
              child: DropdownButtonFormField<String>(
                isExpanded: true,
                initialValue: options.any((o) => o.$1 == l.code) ? l.code : options.first.$1,
                decoration: InputDecoration(labelText: '${tr('Type')} ${i + 1}'),
                items: [for (final (v, label) in options) DropdownMenuItem(value: v, child: Text(label, overflow: TextOverflow.ellipsis))],
                onChanged: (v) => setState(() => l.code = v ?? l.code),
              ),
            ),
            IconButton(
              tooltip: tr('Remove'),
              onPressed: _saving ? null : () => setState(() { l.dispose(); _lines.remove(l); }),
              icon: const Icon(Iconsax.trash),
            ),
          ]),
          const SizedBox(height: 8),
          TextField(controller: l.place, decoration: InputDecoration(labelText: tr('Place / detail'), hintText: tr('e.g. Mikese weighbridge'))),
          const SizedBox(height: 8),
          Row(children: [
            Expanded(
              flex: 3,
              child: TextField(
                controller: l.amount,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 18),
                decoration: InputDecoration(labelText: '${tr('Amount')} *'),
                onChanged: (_) => setState(() => l.error = null),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              flex: 2,
              child: DropdownButtonFormField<String>(
                isExpanded: true,
                initialValue: l.currency,
                decoration: InputDecoration(labelText: tr('Currency')),
                items: [for (final c in _currencies) DropdownMenuItem(value: c, child: Text(c))],
                onChanged: (v) => setState(() => l.currency = v ?? 'TZS'),
              ),
            ),
          ]),
          const SizedBox(height: 8),
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(foregroundColor: l.receipt != null ? Accents.green : needsReceipt ? Accents.amber : null),
            onPressed: _saving
                ? null
                : () async {
                    final source = await showModalBottomSheet<ImageSource>(
                      context: context,
                      builder: (ctx) => SafeArea(
                        child: Column(mainAxisSize: MainAxisSize.min, children: [
                          ListTile(leading: const Icon(Iconsax.camera), title: Text(tr('Take a photo')), onTap: () => Navigator.pop(ctx, ImageSource.camera)),
                          ListTile(leading: const Icon(Iconsax.gallery), title: Text(tr('Choose from gallery')), onTap: () => Navigator.pop(ctx, ImageSource.gallery)),
                        ]),
                      ),
                    );
                    if (source == null) return;
                    final f = await ImagePicker().pickImage(source: source, imageQuality: 70, maxWidth: 1600);
                    if (f != null) setState(() => l.receipt = f);
                  },
            icon: Icon(l.receipt != null ? Iconsax.tick_circle : Iconsax.receipt_add, size: 18),
            label: Text(l.receipt != null ? tr('Receipt attached') : needsReceipt ? tr('Receipt (required for this type)') : tr('Attach receipt')),
          ),
          if (l.error != null) ...[const SizedBox(height: 6), Text(l.error!, style: const TextStyle(color: Accents.red, fontSize: 12, fontWeight: FontWeight.w700))],
        ]),
      ),
    );
  }
}
