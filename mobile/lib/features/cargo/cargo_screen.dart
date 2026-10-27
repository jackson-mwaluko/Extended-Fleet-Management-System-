import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/photo_field.dart';
import '../../widgets/settings.dart';
import '../../widgets/ui.dart';

/// Cargo shipments for loading / offloading officers (GET /fleet/cargo/shipments).
/// The server already narrows the list: loading officers see ALLOCATED
/// shipments, offloading officers see LOADED / IN_TRANSIT / OFFLOADED.
final _shipmentsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/fleet/cargo/shipments', query: {'limit': 200}, timeout: const Duration(seconds: 60)));
});

enum _Stage { load, offload }

class CargoScreen extends ConsumerStatefulWidget {
  const CargoScreen({super.key});

  @override
  ConsumerState<CargoScreen> createState() => _CargoScreenState();
}

class _CargoScreenState extends ConsumerState<CargoScreen> {
  late _Stage _stage = ref.read(sessionProvider).can('fleet.cargo.loading.all') ? _Stage.load : _Stage.offload;
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final canLoad = session.can('fleet.cargo.loading.all');
    final canOffload = session.can('fleet.cargo.offloading.all');
    return Scaffold(
      appBar: AppBar(title: Text(tr('Cargo'))),
      body: AsyncBody<List<Json>>(
        value: ref.watch(_shipmentsProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(_shipmentsProvider.future).then((_) {}),
        builder: (all) {
          final toLoad = all.where((s) => s.str('status') == 'ALLOCATED').toList();
          final toOffload = all.where((s) => const {'LOADED', 'IN_TRANSIT'}.contains(s.str('status'))).toList();
          final q = _query.toLowerCase();
          final visible = (_stage == _Stage.load ? toLoad : toOffload).where((s) {
            if (q.isEmpty) return true;
            return [s.str('shipmentNumber'), s.str('number'), s.str('truckNumber'), s.str('destination'), s.str('cargoDescription')]
                .whereType<String>()
                .any((v) => v.toLowerCase().contains(q));
          }).toList();
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            KpiGrid(children: [
              KpiTile(label: tr('Waiting to load'), value: toLoad.length, icon: Iconsax.box_add, color: Accents.blue, onTap: canLoad ? () => setState(() => _stage = _Stage.load) : null),
              KpiTile(label: tr('Waiting to offload'), value: toOffload.length, icon: Iconsax.box_remove, color: Accents.teal, onTap: canOffload ? () => setState(() => _stage = _Stage.offload) : null),
            ]),
            const SizedBox(height: 14),
            if (canLoad && canOffload)
              SegmentedButton<_Stage>(
                segments: [
                  ButtonSegment(value: _Stage.load, label: Text(tr('Loading')), icon: const Icon(Iconsax.box_add, size: 18)),
                  ButtonSegment(value: _Stage.offload, label: Text(tr('Offloading')), icon: const Icon(Iconsax.box_remove, size: 18)),
                ],
                selected: {_stage},
                showSelectedIcon: false,
                onSelectionChanged: (s) => setState(() => _stage = s.first),
              ),
            const SizedBox(height: 12),
            SearchField(hint: tr('Search shipment, truck, destination…'), onChanged: (v) => setState(() => _query = v.trim())),
            const SizedBox(height: 12),
            if (visible.isEmpty) EmptyView(title: tr('Nothing waiting'), icon: Iconsax.box_tick),
            for (final s in visible)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: TileCard(
                  icon: _stage == _Stage.load ? Iconsax.box_add : Iconsax.box_remove,
                  iconColor: _stage == _Stage.load ? Accents.blue : Accents.teal,
                  title: '${s.str('shipmentNumber') ?? s.str('number') ?? ''} · ${s.str('truckNumber') ?? ''}',
                  subtitle: [
                    '${s.str('origin') ?? '—'} → ${s.str('destination') ?? '—'}',
                    s.str('cargoDescription'),
                    if (s.number('loadedTonnes') != null) '${fmtNum(s.number('loadedTonnes'), decimals: 2)} t',
                  ].whereType<String>().join(' · '),
                  trailing: StatusChip(s.str('status')),
                  footer: Align(
                    alignment: Alignment.centerRight,
                    child: FilledButton.tonalIcon(
                      style: FilledButton.styleFrom(minimumSize: const Size(0, 40)),
                      onPressed: () async {
                        final done = await showActionSheet<bool>(
                          context,
                          title: '${_stage == _Stage.load ? tr('Record loading') : tr('Record offloading')} · ${s.str('shipmentNumber') ?? s.str('number') ?? ''}',
                          builder: (_) => _CargoForm(shipment: s, stage: _stage),
                        );
                        if (done == true) ref.invalidate(_shipmentsProvider);
                      },
                      icon: const Icon(Iconsax.edit_2, size: 18),
                      label: Text(_stage == _Stage.load ? tr('Record loading') : tr('Record offloading')),
                    ),
                  ),
                ).animateIn(i++),
              ),
          ]);
        },
      ),
    );
  }
}

class _CargoForm extends ConsumerStatefulWidget {
  const _CargoForm({required this.shipment, required this.stage});
  final Json shipment;
  final _Stage stage;

  @override
  ConsumerState<_CargoForm> createState() => _CargoFormState();
}

/// "10000000" → "10,000,000" while typing a rate.
String _withCommas(String digits) => digits.replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => ',');

class _ThousandsFormatter extends TextInputFormatter {
  @override
  TextEditingValue formatEditUpdate(TextEditingValue oldValue, TextEditingValue newValue) {
    final raw = newValue.text.replaceAll(RegExp(r'[^0-9.]'), '');
    final dot = raw.indexOf('.');
    final whole = dot < 0 ? raw : raw.substring(0, dot);
    final dec = dot < 0 ? '' : '.${raw.substring(dot + 1).replaceAll('.', '')}';
    final text = _withCommas(whole) + dec;
    return TextEditingValue(text: text, selection: TextSelection.collapsed(offset: text.length));
  }
}

String _rateText(num? rate) {
  if (rate == null) return '';
  return rate == rate.roundToDouble() ? _withCommas(rate.toInt().toString()) : rate.toString();
}

class _CargoFormState extends ConsumerState<_CargoForm> {
  final _tonnes = TextEditingController();
  final _seal = TextEditingController();
  final _remarks = TextEditingController();
  late final _rate = TextEditingController(text: _rateText(widget.shipment.number('rate')));
  final _rateReason = TextEditingController();
  late String _currency = widget.shipment.str('currency') ?? 'USD';
  // Loose cargo: PER_TON (rate × tonnes) or PER_CONTAINER (one flat amount for the truck).
  late String _basis = _agreedBasis;
  bool _changingRate = false;
  XFile? _pod;
  bool _saving = false;
  String? _error;

  bool get _load => widget.stage == _Stage.load;
  num? get _agreedRate => widget.shipment.number('rate');
  bool get _loose => widget.shipment.str('containerSize') == 'LOOSE';
  String get _agreedBasis => widget.shipment.str('rateBasis') ?? (_loose ? 'PER_TON' : 'PER_CONTAINER');
  bool get _perTon => _loose && _basis == 'PER_TON';
  double? get _rateValue => double.tryParse(_rate.text.replaceAll(',', '').trim());
  bool get _rateChanged =>
      _agreedRate != null && ((_rateValue != null && _rateValue != _agreedRate!.toDouble()) || _basis != _agreedBasis);

  /// Revenue for a tonnage at the rate in the form (rate × tonnes, or the flat
  /// amount for the truck/container), or null without a rate.
  double? _revenueFor(double? tonnes) {
    final rate = _rateValue;
    if (rate == null) return null;
    if (!_perTon) return rate;
    return tonnes == null ? null : rate * tonnes;
  }

  @override
  void dispose() {
    _tonnes.dispose();
    _seal.dispose();
    _remarks.dispose();
    _rate.dispose();
    _rateReason.dispose();
    super.dispose();
  }

  /// Rate/currency for the request: a rate only when the shipment had none or
  /// it was changed (with a reason), and the currency when it differs.
  Map<String, dynamic> _ratePayload() => {
        if (_rateValue != null && (_agreedRate == null || _rateChanged)) 'rate': _rateValue,
        if (_loose && _basis != _agreedBasis) 'rateBasis': _basis,
        if (_currency != widget.shipment.str('currency')) 'currency': _currency,
        if (_rateChanged) 'rateOverrideReason': _rateReason.text.trim(),
      };

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    final tonnes = double.tryParse(_tonnes.text.replaceAll(',', '.'));
    if (tonnes == null || tonnes <= 0) return setState(() => _error = tr(_load ? 'Enter the loaded tonnes before marking the truck loaded' : 'Enter the actual offloaded tonnes'));
    if (tonnes > 200) return setState(() => _error = tr('Enter the load in tonnes, not kilograms'));
    if (_rateChanged && _rateReason.text.trim().isEmpty) return setState(() => _error = tr('Say why the rate is changing'));
    setState(() {
      _saving = true;
      _error = null;
    });
    final api = ref.read(apiProvider);
    final id = widget.shipment.str('id');
    try {
      if (_load) {
        await api.post('/fleet/cargo/shipments/$id/load', {
          'loadingDate': DateTime.now().toUtc().toIso8601String(),
          'actualTonnage': tonnes,
          if (_seal.text.trim().isNotEmpty) 'sealNumber': _seal.text.trim(),
          if (_remarks.text.trim().isNotEmpty) 'remarks': _remarks.text.trim(),
          ..._ratePayload(),
        });
      } else {
        final podKey = _pod == null ? null : (await api.upload(_pod!))['key'];
        final rec = asJson(await api.post('/fleet/cargo/shipments/$id/offload', {
          'offloadedDate': DateTime.now().toUtc().toIso8601String(),
          'deliveredTonnage': tonnes,
          'podKey': ?podKey,
          if (_remarks.text.trim().isNotEmpty) 'remarks': _remarks.text.trim(),
          ..._ratePayload(),
        }));
        if (!mounted) return;
        Navigator.of(context).pop(true);
        showMessage(context, _offloadSummary(rec, tr));
        return;
      }
      if (!mounted) return;
      Navigator.of(context).pop(true);
      showMessage(context, tr('Loading recorded'));
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  /// "Offloading recorded · Revenue USD 2,993 · −47.50 vs expected (tonnage short)".
  String _offloadSummary(Json rec, Tr tr) {
    final ccy = rec.str('currency') ?? _currency;
    final actual = rec.number('actualRevenue');
    final diff = rec.number('revenueVariance');
    final reason = rec.str('revenueVarianceReason');
    final parts = <String>[tr('Offloading recorded')];
    if (!ref.read(sessionProvider).moduleOn('finance')) return parts.first;
    if (actual == null) {
      parts.add(tr('no rate — revenue not recorded'));
    } else {
      parts.add('${tr('Revenue')} $ccy ${fmtNum(actual, decimals: 0)}');
      if (diff != null && diff != 0) parts.add('${diff > 0 ? '+' : ''}${fmtNum(diff, decimals: 2)} ${tr('vs expected')} (${tr.code(reason)})');
    }
    return parts.join(' · ');
  }

  Widget _rateSection(Tr tr) {
    final canOverride = ref.watch(sessionProvider).can('fleet.cargo.rate.override');
    final editable = _agreedRate == null || _changingRate;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (!editable)
        Row(children: [
          Expanded(
            child: InfoTile(
              label: tr('Agreed rate'),
              value: '$_currency ${fmtNum(_agreedRate, decimals: 2)} ${!_loose ? tr('per container') : _perTon ? tr('per tonne') : tr('flat per truck')}',
              icon: Iconsax.money_4,
            ),
          ),
          if (canOverride) TextButton(onPressed: () => setState(() => _changingRate = true), child: Text(tr('Change'))),
        ])
      else ...[
        if (_loose) ...[
          SlidingToggle<String>(
            options: const ['PER_TON', 'PER_CONTAINER'],
            value: _basis,
            label: (b) => b == 'PER_TON' ? tr('Per tonne') : tr('Flat — whole truck'),
            onChanged: (b) => setState(() => _basis = b),
          ),
          const SizedBox(height: 12),
        ],
        Row(children: [
          Expanded(
            child: TextField(
              controller: _rate,
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              inputFormatters: [_ThousandsFormatter()],
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(
                labelText: _agreedRate == null ? tr('Rate (not set yet)') : tr('New rate'),
                prefixIcon: const Icon(Iconsax.money_4),
                helperText: !_loose ? tr('Per container') : _perTon ? tr('Multiplied by tonnes') : tr('Total for the truck — not multiplied by tonnes'),
              ),
            ),
          ),
          const SizedBox(width: 10),
          SizedBox(
            width: 110,
            child: DropdownButtonFormField<String>(
              initialValue: _currency,
              decoration: InputDecoration(labelText: tr('Currency')),
              items: [for (final c in const ['USD', 'TZS', 'KES', 'UGX', 'RWF', 'ZMW', 'CDF', 'MWK', 'MZN', 'ZAR', 'EUR']) DropdownMenuItem(value: c, child: Text(c))],
              onChanged: (v) => setState(() => _currency = v ?? _currency),
            ),
          ),
        ]),
        if (_rateChanged) ...[
          const SizedBox(height: 10),
          TextField(controller: _rateReason, decoration: InputDecoration(labelText: tr('Why is the rate changing?'))),
        ],
      ],
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final loaded = widget.shipment.number('loadedTonnes');
    final entered = double.tryParse(_tonnes.text.replaceAll(',', '.'));
    final expected = widget.shipment.number('expectedRevenue');
    final revenueNow = _revenueFor(entered);
    // Revenue figures only while the Finance module is switched on.
    final showRevenue = ref.watch(sessionProvider).moduleOn('finance');
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      InfoTile(label: tr('Truck'), value: '${widget.shipment.str('truckNumber') ?? ''} · ${widget.shipment.str('destination') ?? ''}', icon: Iconsax.truck),
      const SizedBox(height: 14),
      TextField(
        controller: _tonnes,
        autofocus: true,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        onChanged: (_) => setState(() {}),
        style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800),
        decoration: InputDecoration(labelText: tr(_load ? 'Loaded tonnes' : 'Offloaded tonnes'), suffixText: 't'),
      ),
      if (!_load && loaded != null && entered != null) ...[
        const SizedBox(height: 6),
        Text('${tr('Loaded')}: ${fmtNum(loaded, decimals: 2)} t · ${tr('difference')} ${(loaded - entered).toStringAsFixed(2)} t',
            style: TextStyle(color: (loaded - entered).abs() > 0.5 ? Accents.red : Theme.of(context).colorScheme.onSurfaceVariant)),
      ],
      const SizedBox(height: 12),
      _rateSection(tr),
      const SizedBox(height: 8),
      if (!showRevenue)
        const SizedBox.shrink()
      else if (_rateValue == null)
        AlertStrip(message: tr('No rate yet — revenue will not be recorded until a rate is entered.'), tone: AlertTone.warning)
      else if (_load && revenueNow != null)
        AlertStrip(message: '${tr('Expected revenue')} $_currency ${fmtNum(revenueNow, decimals: 0)}', tone: AlertTone.info)
      else if (!_load && revenueNow != null)
        AlertStrip(
          tone: expected != null && revenueNow < expected ? AlertTone.warning : AlertTone.info,
          message: [
            '${tr('Expected')} ${expected == null ? '—' : '$_currency ${fmtNum(expected, decimals: 0)}'}',
            '${tr('Actual')} $_currency ${fmtNum(revenueNow, decimals: 0)}',
            if (expected != null) '${tr('Difference')} ${revenueNow - expected > 0 ? '+' : ''}${fmtNum(revenueNow - expected, decimals: 2)}',
          ].join(' · '),
        ),
      if (_load) ...[
        const SizedBox(height: 12),
        TextField(controller: _seal, decoration: InputDecoration(labelText: tr('Seal number'), prefixIcon: const Icon(Iconsax.lock))),
      ] else ...[
        const SizedBox(height: 14),
        PhotoField(label: 'Proof of Delivery photo', file: _pod, onChanged: (f) => setState(() => _pod = f)),
      ],
      const SizedBox(height: 12),
      TextField(controller: _remarks, minLines: 1, maxLines: 3, decoration: InputDecoration(labelText: tr('Note (optional)'))),
      if (_error != null) ...[const SizedBox(height: 12), AlertStrip(message: _error!, tone: AlertTone.error)],
      const SizedBox(height: 16),
      FilledButton(onPressed: _saving ? null : _save, child: Text(_saving ? tr('Saving…') : (_load ? tr('Record loading') : tr('Record offloading')))),
    ]);
  }
}
