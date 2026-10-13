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
import '../../widgets/photo_field.dart';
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

class _CargoFormState extends ConsumerState<_CargoForm> {
  final _tonnes = TextEditingController();
  final _seal = TextEditingController();
  final _remarks = TextEditingController();
  XFile? _pod;
  bool _saving = false;
  String? _error;

  bool get _load => widget.stage == _Stage.load;

  @override
  void dispose() {
    _tonnes.dispose();
    _seal.dispose();
    _remarks.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    final tonnes = double.tryParse(_tonnes.text.replaceAll(',', '.'));
    if (tonnes == null || tonnes <= 0) return setState(() => _error = tr(_load ? 'Enter the loaded tonnes before marking the truck loaded' : 'Enter the actual offloaded tonnes'));
    if (tonnes > 200) return setState(() => _error = tr('Enter the load in tonnes, not kilograms'));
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
        });
      } else {
        final podKey = _pod == null ? null : (await api.upload(_pod!))['key'];
        await api.post('/fleet/cargo/shipments/$id/offload', {
          'offloadedDate': DateTime.now().toUtc().toIso8601String(),
          'deliveredTonnage': tonnes,
          'podKey': ?podKey,
          if (_remarks.text.trim().isNotEmpty) 'remarks': _remarks.text.trim(),
        });
      }
      if (!mounted) return;
      Navigator.of(context).pop(true);
      showMessage(context, _load ? tr('Loading recorded') : tr('Offloading recorded'));
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final loaded = widget.shipment.number('loadedTonnes');
    final entered = double.tryParse(_tonnes.text.replaceAll(',', '.'));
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
