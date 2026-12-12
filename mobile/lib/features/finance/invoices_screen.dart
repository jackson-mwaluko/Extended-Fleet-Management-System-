import 'dart:typed_data';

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

/// Customer invoices on the phone: find one and send it. Each invoice opens as
/// the same PDF as the web (company letterhead, trucks, totals, QR code,
/// signature and stamp), to print / save or share on WhatsApp or email.
/// GET /finance/invoices · GET /finance/invoices/:id/pdf

const _financeViewRoles = {'SUPER_ADMIN', 'GCFO', 'GCEO', 'GENERAL_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY'};

bool canSeeInvoices(Session s) => _financeViewRoles.contains(s.role) && (s.user?['modules'] as Map?)?['finance'] != false;

/// Header button that opens the invoices list.
class InvoicesHeroAction extends ConsumerWidget {
  const InvoicesHeroAction({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (!canSeeInvoices(ref.watch(sessionProvider))) return const SizedBox.shrink();
    return HeroAction(
      icon: Iconsax.receipt_text,
      tooltip: ref.watch(trProvider)('Invoices'),
      onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const InvoicesScreen())),
    );
  }
}

const _views = [('OPEN', 'Unpaid'), ('OVERDUE', 'Overdue'), ('DRAFT', 'Draft'), ('', 'All')];

class InvoicesScreen extends ConsumerStatefulWidget {
  const InvoicesScreen({super.key, this.initialView = 'OPEN'});

  /// OPEN (unpaid), OVERDUE, DRAFT, or '' for all.
  final String initialView;

  @override
  ConsumerState<InvoicesScreen> createState() => _InvoicesScreenState();
}

class _InvoicesScreenState extends ConsumerState<InvoicesScreen> {
  late String _view = widget.initialView;
  String _q = '';
  List<Json>? _rows;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final rows = await ref.read(apiProvider).get('/finance/invoices', query: {if (_view.isNotEmpty) 'status': _view}, cache: false);
      if (mounted) setState(() => _rows = (rows is List ? rows : const []).map(asJson).toList());
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final needle = _q.trim().toLowerCase();
    final rows = (_rows ?? const <Json>[]).where((r) => needle.isEmpty || '${r.str('number')} ${r.str('customerName')}'.toLowerCase().contains(needle)).toList();
    return Scaffold(
      appBar: AppBar(title: Text(tr('Invoices'))),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 24), children: [
          TextField(
            decoration: InputDecoration(prefixIcon: const Icon(Iconsax.search_normal_1), hintText: tr('Search invoice or customer')),
            onChanged: (v) => setState(() => _q = v),
          ),
          const SizedBox(height: 10),
          Wrap(spacing: 6, runSpacing: 6, children: [
            for (final (v, l) in _views)
              ChoiceChip(
                label: Text(tr(l)),
                selected: _view == v,
                onSelected: (_) {
                  setState(() {
                    _view = v;
                    _rows = null;
                  });
                  _load();
                },
              ),
          ]),
          const SizedBox(height: 12),
          if (_error != null) AlertStrip(message: _error!, tone: AlertTone.error),
          if (_rows == null && _error == null) const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator())),
          if (_rows != null && rows.isEmpty) Padding(padding: const EdgeInsets.all(32), child: Center(child: Text(tr('No invoices here.')))),
          for (final r in rows)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: TileCard(
                icon: Iconsax.receipt_text,
                iconColor: _statusColor(r),
                title: '${r.str('number') ?? ''} · ${r.str('customerName') ?? ''}',
                subtitle: [
                  _statusText(tr, r),
                  '${tr('due')} ${fmtDate(r.date('dueDate'), lang: tr.lang)}',
                  if ((r.number('outstanding') ?? 0) > 0 && r.str('status') != 'CANCELLED' && r.str('status') != 'DRAFT') '${tr('owing')} ${fmtMoney(r.number('outstanding'), r.str('currency'))}',
                ].join(' · '),
                trailing: Text(fmtMoney(r.number('total'), r.str('currency')), style: const TextStyle(fontWeight: FontWeight.w900)),
                onTap: () => showActionSheet<void>(context, title: '${tr('Invoice')} ${r.str('number') ?? ''}', builder: (_) => _InvoiceActions(invoice: r)),
              ),
            ),
        ]),
      ),
    );
  }

  Color _statusColor(Json r) => switch (r.str('status')) {
        'PAID' => Accents.green,
        'DRAFT' => Accents.slate,
        'CANCELLED' => Accents.red,
        _ => (r.number('daysOverdue') ?? 0) > 0 ? Accents.red : Accents.amber,
      };

  String _statusText(Tr tr, Json r) {
    final s = r.str('status');
    if (s != null && {'ISSUED', 'PARTIALLY_PAID'}.contains(s) && (r.number('daysOverdue') ?? 0) > 0) return '${tr('Overdue')} ${fmtNum(r.number('daysOverdue'), decimals: 0)} d';
    return tr(switch (s) {
      'DRAFT' => 'Draft',
      'APPROVED' => 'Approved',
      'ISSUED' => 'Issued',
      'PARTIALLY_PAID' => 'Partially paid',
      'PAID' => 'Paid',
      'CANCELLED' => 'Cancelled',
      _ => s ?? '',
    });
  }
}

/// Print / save, or share the invoice PDF from the phone.
class _InvoiceActions extends ConsumerStatefulWidget {
  const _InvoiceActions({required this.invoice});
  final Json invoice;

  @override
  ConsumerState<_InvoiceActions> createState() => _InvoiceActionsState();
}

class _InvoiceActionsState extends ConsumerState<_InvoiceActions> {
  bool _busy = false;

  String get _fileName => '${(widget.invoice.str('number') ?? 'invoice').replaceAll(RegExp(r'[^A-Za-z0-9_-]'), '_')}.pdf';

  Future<void> _run(Future<void> Function(Uint8List bytes) use) async {
    final tr = ref.read(trProvider);
    setState(() => _busy = true);
    try {
      final bytes = await ref.read(apiProvider).getBytes('/finance/invoices/${widget.invoice.str('id')}/pdf');
      await use(bytes);
    } catch (e) {
      if (mounted) showMessage(context, '${tr('Could not get the invoice')}: $e', error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final inv = widget.invoice;
    final draft = inv.str('status') == 'DRAFT';
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      InfoTile(label: tr('Customer'), value: inv.str('customerName') ?? '', icon: Iconsax.profile_2user),
      InfoTile(label: tr('Total'), value: fmtMoney(inv.number('total'), inv.str('currency')), icon: Iconsax.money_4),
      InfoTile(label: tr('Issued · due'), value: '${fmtDate(inv.date('issueDate'), lang: tr.lang)} · ${fmtDate(inv.date('dueDate'), lang: tr.lang)}', icon: Iconsax.calendar_1),
      if (draft) ...[
        const SizedBox(height: 8),
        AlertStrip(message: tr('This invoice is a draft: the PDF is marked "Draft · not approved". Have it approved before sending it to the customer.'), tone: AlertTone.warning),
      ],
      const SizedBox(height: 14),
      FilledButton.icon(
        onPressed: _busy ? null : () => _run((b) async { await Printing.sharePdf(bytes: b, filename: _fileName); }),
        icon: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.send_2),
        label: Text(tr('Share PDF (WhatsApp, email…)')),
      ),
      const SizedBox(height: 8),
      OutlinedButton.icon(
        onPressed: _busy ? null : () => _run((b) async { await Printing.layoutPdf(name: _fileName, onLayout: (_) async => b); }),
        icon: const Icon(Iconsax.printer),
        label: Text(tr('Print or save PDF')),
      ),
    ]);
  }
}
