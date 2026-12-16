import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:printing/printing.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import 'procurement_data.dart';
import 'receiving_screens.dart';

class PurchaseOrdersScreen extends ConsumerStatefulWidget {
  const PurchaseOrdersScreen({super.key, this.localDocuments = false});
  final bool localDocuments;

  @override
  ConsumerState<PurchaseOrdersScreen> createState() => _PurchaseOrdersScreenState();
}

class _PurchaseOrdersScreenState extends ConsumerState<PurchaseOrdersScreen> {
  String _filter = 'all';
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final local = widget.localDocuments;
    final value = ref.watch(purchaseOrdersProvider);
    final validDays = local ? ref.watch(storesProcurementProvider).value?.obj('settings')?.number('lpoValidDays') : null;
    return Scaffold(
      appBar: AppBar(title: Text(tr(local ? 'Local purchase orders (LPO)' : 'Purchase orders (PO)'))),
      body: AsyncBody<List<Json>>(
        value: value,
        skeletonHeader: false,
        onRefresh: () async {
          if (local) ref.invalidate(storesProcurementProvider);
          await ref.refresh(purchaseOrdersProvider.future);
        },
        builder: (orders) {
          final query = _query.trim().toLowerCase();
          final today = DateUtils.dateOnly(DateTime.now());
          bool late(Json order) {
            final expected = order.date('expectedAt')?.toLocal();
            return purchaseOrderOpen(order) && expected != null && DateUtils.dateOnly(expected).isBefore(today);
          }
          final shown = orders.where((order) {
            final matchesFilter = switch (_filter) {
              'open' => purchaseOrderOpen(order),
              'late' => late(order),
              'received' => const {'RECEIVED', 'CLOSED'}.contains(order.str('status')),
              _ => true,
            };
            final terms = [
              purchaseOrderNumber(order),
              purchaseOrderNumber(order, local: true),
              order.str('supplierName'),
              order.obj('requisition')?.str('number'),
            ].whereType<String>().join(' ').toLowerCase();
            return matchesFilter && terms.contains(query);
          });
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
            if (local)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Text([
                  tr('LPO documents for existing purchase orders'),
                  if (validDays != null) '${tr('Validity')}: ${validDays.toInt()} ${tr('days')}',
                ].join(' · '), style: Theme.of(context).textTheme.bodySmall),
              ),
            SearchField(hint: tr('Order number or supplier'), onChanged: (value) => setState(() => _query = value)),
            const SizedBox(height: 12),
            FilterPills<String>(
              options: const ['all', 'open', 'late', 'received'],
              value: _filter,
              label: (filter) => tr(const {'all': 'All', 'open': 'Open', 'late': 'Late', 'received': 'Received'}[filter]!),
              onChanged: (filter) => setState(() => _filter = filter),
            ),
            const SizedBox(height: 12),
            if (shown.isEmpty) EmptyView(title: tr('No purchase orders match'), icon: Iconsax.document),
            for (final order in shown)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: TileCard(
                  icon: Iconsax.document,
                  iconColor: late(order) ? Accents.red : Accents.blue,
                  title: purchaseOrderNumber(order, local: local),
                  subtitle: [
                    order.str('supplierName'),
                    if (order.number('total') != null) fmtMoneyCents(order.number('total'), order.str('currency')),
                  ].whereType<String>().join(' · '),
                  trailing: StatusChip(order.str('status') ?? ''),
                  onTap: () => Navigator.of(context).push(MaterialPageRoute(
                    builder: (_) => _PurchaseOrderDetails(order: order, localDocument: local),
                  )),
                ),
              ),
          ]);
        },
      ),
    );
  }
}

class _PurchaseOrderDetails extends ConsumerStatefulWidget {
  const _PurchaseOrderDetails({required this.order, required this.localDocument});
  final Json order;
  final bool localDocument;

  @override
  ConsumerState<_PurchaseOrderDetails> createState() => _PurchaseOrderDetailsState();
}

class _PurchaseOrderDetailsState extends ConsumerState<_PurchaseOrderDetails> {
  bool _openingPdf = false;
  String get _orderId => widget.order.str('id') ?? '';

  Future<void> _openPdf(Json order, {required bool local}) async {
    final tr = ref.read(trProvider);
    setState(() => _openingPdf = true);
    try {
      final bytes = await ref.read(apiProvider).getBytes('/stores/purchase-orders/$_orderId/pdf', query: {'kind': local ? 'LPO' : 'PO'});
      if (!mounted) return;
      await Printing.layoutPdf(name: '${purchaseOrderNumber(order, local: local)}.pdf', onLayout: (_) async => bytes);
    } catch (error) {
      if (mounted) showMessage(context, '${tr('Could not open the order PDF')}: $error', error: true);
    } finally {
      if (mounted) setState(() => _openingPdf = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final details = ref.watch(purchaseOrderProvider(_orderId));
    final order = details.value ?? widget.order;
    final local = widget.localDocument;
    return Scaffold(
      appBar: AppBar(title: Text(purchaseOrderNumber(order, local: local))),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 32), children: [
        SectionCard(
          title: order.str('supplierName'),
          icon: Iconsax.shop,
          trailing: StatusChip(order.str('status') ?? ''),
          child: Column(children: [
            InfoTile(label: tr('Order total'), value: fmtMoneyCents(order.number('total'), order.str('currency'))),
            if (purchaseOrderOpen(order))
              InfoTile(label: tr('Outstanding value'), value: fmtMoneyCents(order.number('outstandingValue'), order.str('currency'))),
            if (order.date('issuedAt') case final date?)
              InfoTile(label: tr('Issued'), value: fmtDate(date, lang: tr.lang)),
            if (order.date('expectedAt') case final date?)
              InfoTile(label: tr('Expected delivery'), value: fmtDate(date, lang: tr.lang)),
            if (order.str('paymentTerms') case final terms?)
              InfoTile(label: tr('Payment terms'), value: terms),
          ]),
        ),
        const SizedBox(height: 12),
        Wrap(spacing: 8, runSpacing: 8, children: [
          FilledButton.tonalIcon(
            onPressed: _openingPdf ? null : () => _openPdf(order, local: local),
            icon: const Icon(Iconsax.document_download),
            label: Text(tr(local ? 'Open LPO PDF' : 'Open PO PDF')),
          ),
          OutlinedButton(
            onPressed: _openingPdf ? null : () => _openPdf(order, local: !local),
            child: Text(tr(local ? 'Open PO PDF' : 'Open LPO PDF')),
          ),
          if (session.goodsReceiving && purchaseOrderOpen(order))
            TextButton.icon(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ReceiveOrderScreen(id: _orderId))),
              icon: const Icon(Iconsax.box_tick),
              label: Text(tr('Receive goods')),
            ),
        ]),
        if (order.list('lines').isNotEmpty) ...[
          SectionHeader(tr('Order lines')),
          SectionCard(child: Column(children: [
            for (final line in order.list('lines'))
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(line.str('description') ?? '—'),
                subtitle: Text('${fmtNum(line.number('receivedQty'))} / ${fmtNum(line.number('quantity'))} ${tr('received')}'),
              ),
          ])),
        ],
      ]),
    );
  }
}

class ProcurementSuppliersScreen extends ConsumerStatefulWidget {
  const ProcurementSuppliersScreen({super.key});

  @override
  ConsumerState<ProcurementSuppliersScreen> createState() => _ProcurementSuppliersScreenState();
}

class _ProcurementSuppliersScreenState extends ConsumerState<ProcurementSuppliersScreen> {
  String _status = 'all';
  String _query = '';

  static const _labels = {
    'all': 'All',
    'ACTIVE': 'Active',
    'ON_HOLD': 'On hold',
    'BLOCKED': 'Blocked',
  };

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Suppliers'))),
      body: AsyncBody<Json>(
        value: ref.watch(procurementSuppliersProvider),
        skeletonHeader: false,
        onRefresh: () async { await ref.refresh(procurementSuppliersProvider.future); },
        builder: (data) {
          final suppliers = data.list('suppliers');
          final query = _query.trim().toLowerCase();
          final shown = suppliers.where((supplier) =>
              (_status == 'all' || supplier.str('status') == _status) &&
              (supplier.str('name') ?? '').toLowerCase().contains(query));
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
            SearchField(hint: tr('Search suppliers'), onChanged: (value) => setState(() => _query = value)),
            const SizedBox(height: 12),
            FilterPills<String>(
              options: _labels.keys.toList(),
              value: _status,
              label: (status) => tr(_labels[status]!),
              counts: {
                'all': suppliers.length,
                for (final status in _labels.keys.skip(1))
                  status: suppliers.where((supplier) => supplier.str('status') == status).length,
              },
              onChanged: (status) => setState(() => _status = status),
            ),
            const SizedBox(height: 12),
            if (shown.isEmpty) EmptyView(title: tr('No suppliers match'), icon: Iconsax.shop),
            for (final supplier in shown)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: _SupplierRow(supplier: supplier, registered: true),
              ),
            if (_status == 'all' && data.list('unregistered').any((supplier) => (supplier.str('name') ?? '').toLowerCase().contains(query))) ...[
              SectionHeader(tr('Suppliers outside the register')),
              for (final supplier in data.list('unregistered'))
                if ((supplier.str('name') ?? '').toLowerCase().contains(query))
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: _SupplierRow(supplier: supplier, registered: false),
                  ),
            ],
          ]);
        },
      ),
    );
  }
}

class _SupplierRow extends ConsumerWidget {
  const _SupplierRow({required this.supplier, required this.registered});
  final Json supplier;
  final bool registered;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final name = supplier.str('name') ?? '—';
    final status = supplier.str('status') ?? 'ACTIVE';
    final profile = supplier.obj('profile');
    final performance = supplier.obj('performance');
    final orders = performance?.number('orders') ?? 0;
    return TileCard(
      icon: Iconsax.shop,
      iconColor: Accents.teal,
      title: name,
      subtitle: '${fmtNum(orders, decimals: 0)} ${tr('purchase orders')}',
      trailing: registered ? StatusChip(status) : const Icon(Iconsax.arrow_right_3, size: 16),
      onTap: () => showActionSheet<void>(context, title: name, builder: (_) => Column(children: [
        if (supplier.str('phone') case final phone?) InfoTile(label: tr('Phone'), value: phone),
        if (supplier.str('email') case final email?) InfoTile(label: tr('Email'), value: email),
        if (supplier.str('address') case final address?) InfoTile(label: tr('Address'), value: address),
        if (profile?.str('paymentTerms') case final terms?) InfoTile(label: tr('Payment terms'), value: terms),
        if (profile?.str('statusReason') case final reason?) InfoTile(label: tr('Reason'), value: reason),
        InfoTile(label: tr('Purchase orders (PO)'), value: fmtNum(orders, decimals: 0)),
        if (performance?.number('openOrders') case final open?)
          InfoTile(label: tr('Open orders'), value: fmtNum(open, decimals: 0)),
        if (performance?.number('onTimePct') case final onTime?)
          InfoTile(label: tr('On-time delivery'), value: '${fmtNum(onTime, decimals: 0)}%'),
      ])),
    );
  }
}
