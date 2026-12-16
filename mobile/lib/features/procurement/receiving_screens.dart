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
import '../fuel/fuel_form.dart';
import 'procurement_data.dart';
import 'procurement_screens.dart' show procurementPage;

/// Goods receiving with inspection, at the store: open orders, then for one order
/// what was delivered and what was rejected (with the reason and a photo). Only
/// what passes inspection goes into stock and can be billed; rejected goods stay
/// due on the order and wait to go back to the supplier. Online only: the server
/// checks every receipt against the order as it stands (POST /stores/purchase-orders/:id/receive).
class GoodsReceivingScreen extends ConsumerStatefulWidget {
  const GoodsReceivingScreen({super.key, this.asTab = false});
  final bool asTab;

  @override
  ConsumerState<GoodsReceivingScreen> createState() => _GoodsReceivingScreenState();
}

class _GoodsReceivingScreenState extends ConsumerState<GoodsReceivingScreen> {
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(openOrdersProvider);
    Future<void> refresh() async => ref.invalidate(openOrdersProvider);
    final today = DateUtils.dateOnly(DateTime.now());
    return procurementPage(
      context,
      asTab: widget.asTab,
      title: tr('Receive goods'),
      subtitle: widget.asTab ? tr('Inspect deliveries at the store: accept, reject and return') : null,
      body: RefreshIndicator(
        onRefresh: refresh,
        child: value.when(
          loading: () => const SkeletonList(),
          error: (e, _) => ErrorView(message: '$e', onRetry: refresh),
          data: (rows) {
            final q = _q.trim().toLowerCase();
            final shown = rows.where((o) => q.isEmpty || '${o.str('number')} ${o.str('supplierName')}'.toLowerCase().contains(q)).toList();
            return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
              TextField(
                decoration: InputDecoration(prefixIcon: const Icon(Iconsax.search_normal), hintText: tr('Order number or supplier')),
                onChanged: (v) => setState(() => _q = v),
              ),
              const SizedBox(height: 12),
              if (shown.isEmpty)
                EmptyView(title: rows.isEmpty ? tr('No goods are expected') : tr('Nothing here'), icon: Iconsax.box_tick)
              else
                for (final (i, o) in shown.indexed)
                  Builder(builder: (_) {
                    final expected = o.date('expectedAt');
                    final late = expected != null && expected.isBefore(today);
                    final due = o.list('lines').where((l) => (l.number('due') ?? 0) > 0).length;
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: TileCard(
                        icon: Iconsax.truck_fast,
                        iconColor: late ? Accents.red : Accents.blue,
                        title: '${o.str('number') ?? ''} · ${o.str('supplierName') ?? ''}',
                        subtitle: [
                          '$due ${due == 1 ? tr('line due') : tr('lines due')}',
                          fmtMoney(o.number('outstandingValue'), o.str('currency')),
                          if (o.obj('warehouse')?.str('name') != null) o.obj('warehouse')!.str('name')!,
                        ].join(' · '),
                        trailing: Tag(expected == null ? tr('No date') : late ? '${tr('Late')} · ${fmtDate(expected, lang: tr.lang)}' : fmtDate(expected, lang: tr.lang), color: late ? Accents.red : Accents.slate),
                        onTap: () async {
                          await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ReceiveOrderScreen(id: o.str('id') ?? '')));
                          await refresh();
                        },
                      ).animateIn(i),
                    );
                  }),
            ]);
          },
        ),
      ),
    );
  }
}

/// One order at the store: inspect and receive what came, and follow returns.
class ReceiveOrderScreen extends ConsumerStatefulWidget {
  const ReceiveOrderScreen({super.key, required this.id});
  final String id;

  @override
  ConsumerState<ReceiveOrderScreen> createState() => _ReceiveOrderScreenState();
}

class _ReceiveOrderScreenState extends ConsumerState<ReceiveOrderScreen> {
  List<DeliveryLine>? _lines;
  final _ref = TextEditingController();
  final _notes = TextEditingController();
  XFile? _photo;
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _ref.dispose();
    _notes.dispose();
    super.dispose();
  }

  void _start(Json order) {
    _lines = [
      for (final l in order.list('lines'))
        if ((l.number('due') ?? 0) > 0) DeliveryLine(orderLineId: l.str('id') ?? '', due: l.number('due') ?? 0, delivered: l.number('due') ?? 0),
    ];
  }

  Future<void> _submit(Json order) async {
    final tr = ref.read(trProvider);
    final lines = _lines ?? const <DeliveryLine>[];
    final problem = lines.map((l) => l.problem).whereType<String>().firstOrNull;
    if (problem != null) return setState(() => _error = tr(problem));
    final body = lines.map((l) => l.toBody()).whereType<Json>().toList();
    if (body.isEmpty) return setState(() => _error = tr('Enter what was delivered'));
    final rejecting = lines.any((l) => l.rejected > 0);
    setState(() {
      _saving = true;
      _error = null;
    });
    final api = ref.read(apiProvider);
    final messenger = ScaffoldMessenger.of(context);
    final navigator = Navigator.of(context);
    try {
      final res = asJson(await api.post('/stores/purchase-orders/${widget.id}/receive', {
        'lines': body,
        if (_ref.text.trim().isNotEmpty) 'supplierRef': _ref.text.trim(),
        if (_notes.text.trim().isNotEmpty) 'inspectionNotes': _notes.text.trim(),
      }));
      final grn = res.obj('receipt') ?? res;
      var photoNote = '';
      // The photo goes on the purchase request's timeline, so Procurement and the department see it.
      final prId = order.obj('requisition')?.str('id') ?? order.str('requisitionId');
      if (_photo != null && prId != null) {
        try {
          await api.upload(_photo!, path: '/procurement/requests/$prId/documents', fields: {
            'docType': 'OTHER',
            'note': '${grn.str('number') ?? ''}: ${rejecting ? tr('goods rejected at inspection') : tr('photo at delivery')}',
          });
        } catch (e) {
          photoNote = ' · ${tr('Photo not attached')}: $e';
        }
      }
      ref.invalidate(purchaseOrderProvider(widget.id));
      ref.invalidate(openOrdersProvider);
      ref.invalidate(purchaseOrdersProvider);
      ref.invalidate(procurementSuppliersProvider);
      messenger.showSnackBar(SnackBar(content: Text('${grn.str('number') ?? tr('Goods received')} · ${rejecting ? tr('rejected items wait to go back to the supplier') : tr('goods received')}$photoNote')));
      navigator.pop(true);
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(purchaseOrderProvider(widget.id));
    final overview = ref.watch(storesProcurementProvider).value ?? const <String, dynamic>{};
    final reasons = overview.list('rejectReasons').isNotEmpty
        ? [for (final r in overview.list('rejectReasons')) (r.str('value') ?? '', r.str('label') ?? '')]
        : fallbackRejectReasons;
    final canReceive = overview.obj('can')?['receive'] != false;
    return Scaffold(
      appBar: AppBar(title: Text(value.value?.str('number') ?? tr('Receive goods'))),
      body: value.when(
        loading: () => const SkeletonList(),
        error: (e, _) => ErrorView(message: '$e', onRetry: () async => ref.invalidate(purchaseOrderProvider(widget.id))),
        data: (order) {
          if (_lines == null) _start(order);
          final lines = _lines!;
          final byId = {for (final l in order.list('lines')) l.str('id'): l};
          final scheme = Theme.of(context).colorScheme;
          final muted = TextStyle(color: scheme.onSurfaceVariant, fontSize: 12.5);
          final open = purchaseOrderOpen(order);
          final rejecting = lines.any((l) => l.rejected > 0);
          final status = inspectionOf(lines);
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
            Text('${order.str('supplierName') ?? ''}${order.obj('warehouse')?.str('name') != null ? ' · ${tr('to')} ${order.obj('warehouse')!.str('name')}' : ''}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
            if (order.str('paymentTerms') != null) Text(order.str('paymentTerms')!, style: muted),
            const SizedBox(height: 12),
            if (open && canReceive && lines.isNotEmpty) ...[
              AlertStrip(icon: Iconsax.search_status, message: tr('Count and check each line. Only what passes inspection goes into stock and can be billed; rejected goods stay due on the order.')),
              const SizedBox(height: 12),
              for (final l in lines)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _LineCard(line: l, order: byId[l.orderLineId] ?? const {}, reasons: reasons, onChanged: () => setState(() {})),
                ),
              TextField(controller: _ref, decoration: InputDecoration(labelText: tr('Delivery note / supplier invoice no.'))),
              const SizedBox(height: 10),
              TextField(key: const Key('inspection-notes'), controller: _notes, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: tr('Inspection notes'), hintText: tr('What was checked: quantity, condition, specification, expiry'))),
              const SizedBox(height: 12),
              PhotoField(label: rejecting ? 'Photo of the rejected goods' : 'Photo (optional)', file: _photo, onChanged: (f) => setState(() => _photo = f)),
              const SizedBox(height: 12),
              Row(children: [
                Text('${tr('Inspection')}: ', style: const TextStyle(fontWeight: FontWeight.w700)),
                Tag(tr(inspectionLabels[status]!), color: inspectionColor(status)),
              ]),
              const SizedBox(height: 12),
              if (_error != null) ...[AlertStrip(tone: AlertTone.error, message: _error!), const SizedBox(height: 10)],
              FilledButton.icon(
                key: const Key('record-receipt'),
                icon: _saving ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.box_tick),
                label: Text(tr('Record goods received')),
                onPressed: _saving ? null : () => _submit(order),
              ),
            ] else if (!open)
              AlertStrip(message: tr('This order is no longer waiting for goods.'))
            else if (!canReceive)
              AlertStrip(message: tr('Only a buyer, or the store keeper for this store, receives goods.')),
            const SizedBox(height: 18),
            if (order.list('receipts').isNotEmpty) ...[
              Text(tr('Goods received'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5)),
              const SizedBox(height: 8),
              for (final g in order.list('receipts')) _ReceiptCard(receipt: g, order: order, onChanged: () async => ref.invalidate(purchaseOrderProvider(widget.id))),
            ],
          ]);
        },
      ),
    );
  }
}

class _LineCard extends ConsumerStatefulWidget {
  const _LineCard({required this.line, required this.order, required this.reasons, required this.onChanged});
  final DeliveryLine line;
  final Json order;
  final List<(String, String)> reasons;
  final VoidCallback onChanged;

  @override
  ConsumerState<_LineCard> createState() => _LineCardState();
}

class _LineCardState extends ConsumerState<_LineCard> {
  late final _delivered = TextEditingController(text: _n(widget.line.delivered));
  late final _rejected = TextEditingController();
  final _note = TextEditingController();

  static String _n(double v) => v % 1 == 0 ? v.toInt().toString() : '$v';

  @override
  void dispose() {
    _delivered.dispose();
    _rejected.dispose();
    _note.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final l = widget.line;
    final unit = widget.order.str('unit') ?? '';
    final scheme = Theme.of(context).colorScheme;
    final problem = l.problem;
    return SectionCard(
      title: widget.order.str('description') ?? tr('Item'),
      icon: widget.order.str('itemId') != null ? Iconsax.box : Iconsax.setting_2,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('${tr('Due')} ${_n(l.due)} $unit · ${fmtMoney(widget.order.number('unitCost'), null)} ${tr('each')}', style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 12.5)),
        const SizedBox(height: 10),
        Row(children: [
          Expanded(
            child: TextField(
              key: Key('delivered-${l.orderLineId}'),
              controller: _delivered,
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              decoration: InputDecoration(labelText: tr('Delivered')),
              onChanged: (v) {
                l.delivered = double.tryParse(v) ?? 0;
                widget.onChanged();
              },
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: TextField(
              key: Key('rejected-${l.orderLineId}'),
              controller: _rejected,
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              decoration: InputDecoration(labelText: tr('Rejected')),
              onChanged: (v) {
                l.rejected = double.tryParse(v) ?? 0;
                widget.onChanged();
              },
            ),
          ),
        ]),
        const SizedBox(height: 6),
        Text('${tr('Accepted')} ${_n(l.accepted)} $unit', style: TextStyle(fontWeight: FontWeight.w700, color: problem == null ? Accents.green : Accents.red)),
        if (problem != null) Text(tr(problem), style: const TextStyle(color: Accents.red, fontSize: 12.5)),
        if (l.rejected > 0) ...[
          const SizedBox(height: 10),
          Text(tr('Why rejected'), style: const TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 6),
          ChoicePills<String>(
            options: widget.reasons.map((r) => r.$1).toList(),
            value: l.reason,
            label: (v) => tr(widget.reasons.firstWhere((r) => r.$1 == v).$2),
            onChanged: (v) {
              l.reason = v;
              widget.onChanged();
            },
          ),
          const SizedBox(height: 8),
          TextField(controller: _note, decoration: InputDecoration(labelText: tr('Details (optional)')), onChanged: (v) => l.note = v),
        ],
      ]),
    );
  }
}

class _ReceiptCard extends ConsumerWidget {
  const _ReceiptCard({required this.receipt, required this.order, required this.onChanged});
  final Json receipt;
  final Json order;
  final Future<void> Function() onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final g = receipt;
    final names = {for (final l in order.list('lines')) l.str('id'): l.str('description')};
    final rejected = g.list('lines').where((l) => (l.number('rejectedQty') ?? 0) > 0).toList();
    final toReturn = rejected.where((l) => l.str('returnStatus') == 'TO_RETURN').toList();
    final muted = TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant, fontSize: 12.5);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: SectionCard(
        title: '${g.str('number') ?? ''} · ${fmtMoney(g.number('value'), g.str('currency'))}',
        icon: Iconsax.receipt_2,
        trailing: g.str('inspectionStatus') == null ? null : Tag(tr(inspectionLabels[g.str('inspectionStatus')] ?? ''), color: inspectionColor(g.str('inspectionStatus'))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text([fmtDate(g.date('receivedAt'), lang: tr.lang), g.str('supplierRef'), g.str('receivedByName')].whereType<String>().join(' · '), style: muted),
          for (final l in rejected)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                '${fmtNum(l.number('rejectedQty') ?? 0, decimals: 0)} ${names[l.str('orderLineId')] ?? tr('item')} ${tr('rejected')}: ${l.str('rejectReason') ?? '—'} · ${l.str('returnStatus') == 'RETURNED' ? '${tr('returned')} (${l.str('returnRef') ?? ''})' : tr('to return to the supplier')}',
              ),
            ),
          if ((g.str('inspectionNotes') ?? '').isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: Text('${tr('Inspection')}: ${g.str('inspectionNotes')}', style: muted)),
          if (toReturn.isNotEmpty) ...[
            const SizedBox(height: 8),
            OutlinedButton.icon(
              icon: const Icon(Iconsax.box_remove),
              label: Text(tr('Returned to supplier')),
              onPressed: () async {
                final done = await openFuelForm(
                  context, ref,
                  title: 'Returned to supplier',
                  intro: tr('Record the rejected goods as handed back to the supplier.'),
                  fields: const [FuelField('reference', 'Return note or collection reference', required: true)],
                  submitLabel: 'Record return',
                  successMessage: 'Recorded as returned to the supplier',
                  onSubmit: (v) => ref.read(apiProvider).post('/stores/goods-receipts/${g.str('id')}/returned', {'reference': v['reference']}),
                );
                if (done) await onChanged();
              },
            ),
          ],
        ]),
      ),
    );
  }
}
