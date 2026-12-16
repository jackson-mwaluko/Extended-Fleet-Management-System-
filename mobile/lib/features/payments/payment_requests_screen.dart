import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../approvals/chain_widgets.dart';

/// Payment requests on the phone: follow my requests and the ones waiting for
/// my approval, open one to see its beneficiaries, what Treasury paid or
/// failed on each line, the approval steps and amendments, and approve,
/// return or reject when it is my turn. Raising and amending requests is done
/// on the web (it needs documents and long forms).

const prTabs = ['mine', 'approve', 'returned', 'partial', 'paid'];
const prTabLabels = {'mine': 'My requests', 'approve': 'Awaiting my approval', 'returned': 'Returned', 'partial': 'Partly paid', 'paid': 'Paid'};
const prStatusLabels = {
  'DRAFT': 'Draft', 'SUBMITTED': 'In approval', 'APPROVED': 'Pending Finance verification', 'READY_FOR_PAYMENT': 'Awaiting Treasury',
  'PARTIALLY_PAID': 'Partly paid', 'PAID': 'Paid', 'RETURNED': 'Returned', 'REJECTED': 'Rejected', 'CANCELLED': 'Cancelled',
};
const prLineStates = {'PAID': 'Paid', 'PARTIALLY_PAID': 'Partly paid', 'FAILED': 'Failed', 'SCHEDULED': 'With Treasury', 'PROCESSING': 'At the bank', 'AWAITING_TREASURY': 'Awaiting Treasury'};

Color prStatusColor(String? s) => switch (s) {
      'PAID' => Accents.green,
      'REJECTED' || 'CANCELLED' => Accents.red,
      'RETURNED' || 'SUBMITTED' || 'PARTIALLY_PAID' => Accents.amber,
      _ => Accents.blue,
    };
Color prLineColor(String? s) => switch (s) { 'PAID' => Accents.green, 'FAILED' => Accents.red, 'PARTIALLY_PAID' || 'AWAITING_TREASURY' => Accents.amber, _ => Accents.blue };

/// GET /payment-requests/hub?tab=: the rows and the count of each tab.
final paymentRequestsProvider = FutureProvider.autoDispose.family<Json, String>((ref, tab) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/payment-requests/hub', query: {'tab': tab}, cache: false));
});

/// GET /payment-requests/hub/:id: one request with its lines and history.
final paymentRequestProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  return asJson(await ref.watch(apiProvider).get('/payment-requests/hub/$id', cache: false));
});

class PaymentRequestsScreen extends ConsumerStatefulWidget {
  const PaymentRequestsScreen({super.key, this.initialTab = 'mine', this.openId});
  final String initialTab;
  final String? openId;
  @override
  ConsumerState<PaymentRequestsScreen> createState() => _PaymentRequestsScreenState();
}

class _PaymentRequestsScreenState extends ConsumerState<PaymentRequestsScreen> {
  late String tab = prTabs.contains(widget.initialTab) ? widget.initialTab : 'mine';

  @override
  void initState() {
    super.initState();
    final id = widget.openId;
    if (id != null) WidgetsBinding.instance.addPostFrameCallback((_) => _open(id));
  }

  Future<void> _open(String id) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => PaymentRequestScreen(id: id)));
    ref.invalidate(paymentRequestsProvider(tab));
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(paymentRequestsProvider(tab));
    final counts = value.value?.obj('counts') ?? const <String, dynamic>{};
    return Scaffold(
      appBar: AppBar(title: Text(tr('Payment requests'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
          child: ChoicePills<String>(
            options: prTabs, value: tab,
            label: (t) => '${tr(prTabLabels[t]!)}${(counts.number(t) ?? 0) > 0 ? ' · ${counts.number(t)!.toInt()}' : ''}',
            onChanged: (t) => setState(() => tab = t),
          ),
        ),
        Expanded(
          child: AsyncBody<Json>(
            value: value,
            onRefresh: () async => ref.invalidate(paymentRequestsProvider(tab)),
            builder: (data) {
              final rows = data.list('rows');
              if (rows.isEmpty) return ListView(children: [EmptyView(title: tab == 'approve' ? tr('Nothing is waiting for your approval.') : tr('No requests here.'), icon: Iconsax.receipt_2)]);
              return ListView.separated(
                padding: const EdgeInsets.all(16),
                itemCount: rows.length,
                separatorBuilder: (_, _) => const SizedBox(height: 10),
                itemBuilder: (_, i) {
                  final r = rows[i];
                  final status = r.str('status');
                  final waiting = r.obj('waitingFor');
                  return TileCard(
                    icon: (r.number('lines') ?? 0) > 1 ? Iconsax.people : Iconsax.receipt_2,
                    iconColor: prStatusColor(status),
                    title: '${r.str('number') ?? ''} · ${fmtMoney(r.number('amount'), r.str('currency'))}',
                    subtitle: [
                      [r.str('payee'), r.str('description')].whereType<String>().join(' · '),
                      r['canAct'] == true ? tr('Your turn') : waiting != null ? '${tr('Waiting for')} ${waiting.str('label') ?? ''}' : tr(prStatusLabels[status] ?? status ?? ''),
                    ].where((s) => s.isNotEmpty).join('\n'),
                    trailing: Tag(tr(prStatusLabels[status] ?? status ?? ''), color: prStatusColor(status)),
                    onTap: () async {
                      // My turn: decide from the same sheet as the approvals inbox.
                      if (r['canAct'] == true) {
                        if (await showChainCase(context, r)) ref.invalidate(paymentRequestsProvider(tab));
                        return;
                      }
                      await _open(r.str('id') ?? '');
                    },
                  );
                },
              );
            },
          ),
        ),
      ]),
    );
  }
}

class PaymentRequestScreen extends ConsumerWidget {
  const PaymentRequestScreen({super.key, required this.id});
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(paymentRequestProvider(id));
    final scheme = Theme.of(context).colorScheme;
    Widget caption(String text, [Color? color]) => Text(text, style: TextStyle(fontSize: 12.5, color: color ?? scheme.onSurfaceVariant));
    return Scaffold(
      appBar: AppBar(title: Text(value.value?.str('number') ?? tr('Payment request'))),
      body: AsyncBody<Json>(
        value: value,
        onRefresh: () async => ref.invalidate(paymentRequestProvider(id)),
        builder: (d) {
          final ccy = d.str('currency');
          final lines = d.list('lines');
          final summary = d.obj('lineSummary');
          final status = d.str('status');
          return ListView(padding: const EdgeInsets.all(16), children: [
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(color: scheme.primary.withValues(alpha: .08), borderRadius: BorderRadius.circular(18)),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                caption(d.str('description') ?? ''),
                const SizedBox(height: 4),
                Text(fmtMoney(d.number('amount'), ccy), style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w900)),
                const SizedBox(height: 8),
                Wrap(spacing: 6, runSpacing: 6, children: [
                  Tag(tr(prStatusLabels[status] ?? status ?? ''), color: prStatusColor(status)),
                  if (d['isEmergency'] == true) Tag(tr('Emergency'), color: Accents.red),
                  if (summary != null && (summary.number('total') ?? 0) > 1) Tag('${summary.number('paid')!.toInt()} ${tr('of')} ${summary.number('total')!.toInt()} ${tr('lines paid')}', color: Accents.green),
                  if ((summary?.number('failed') ?? 0) > 0) Tag('${summary!.number('failed')!.toInt()} ${tr('failed')}', color: Accents.red),
                ]),
                const SizedBox(height: 8),
                caption('${d.str('typeLabel') ?? ''} · ${tr('requested by')} ${d.obj('createdBy')?.str('name') ?? '—'} · ${fmtDate(d.date('createdAt'), lang: tr.lang)}'),
              ]),
            ),
            if (d['canAct'] == true) ...[
              const SizedBox(height: 12),
              FilledButton.icon(
                icon: const Icon(Iconsax.tick_circle),
                label: Text(tr('Approve, return or reject')),
                onPressed: () async {
                  if (await showChainCase(context, d)) ref.invalidate(paymentRequestProvider(id));
                },
              ),
            ],
            SectionHeader(lines.length > 1 ? '${lines.length} ${tr('beneficiaries')}' : tr('Pay to')),
            if (lines.isEmpty) Text(d.str('payee') ?? '—'),
            for (final l in lines)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(border: Border.all(color: scheme.outlineVariant), borderRadius: BorderRadius.circular(14)),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      Expanded(child: Text('${l.number('sequence')?.toInt() ?? ''}. ${l.str('beneficiaryName') ?? ''}', style: const TextStyle(fontWeight: FontWeight.w800))),
                      Text(fmtMoney(l.number('amount'), ccy), style: const TextStyle(fontWeight: FontWeight.w900)),
                    ]),
                    caption([l.str('bankName'), l.str('accountNumber'), l.str('mobileNetwork'), l.str('mobileNumber')].whereType<String>().join(' · ')),
                    if (prLineStates[l.str('state')] != null) ...[const SizedBox(height: 6), Tag(tr(prLineStates[l.str('state')]!), color: prLineColor(l.str('state')))],
                    for (final p in l.list('payments'))
                      caption('${p['reversed'] == true ? '${tr('Reversed')}: ' : '${tr('Paid')} '}${fmtMoney(p.number('amount'), ccy)} · ${fmtDate(p.date('paidAt'), lang: tr.lang)}${p.str('reference') != null ? ' · ref ${p.str('reference')}' : ''}', p['reversed'] == true ? scheme.onSurfaceVariant : Accents.green),
                    if (l.str('state') == 'FAILED' && l.list('failures').isNotEmpty) caption('${tr('Failed at the bank')}: ${l.list('failures').last.str('reason') ?? ''}', Accents.red),
                  ]),
                ),
              ),
            SectionHeader(tr('Approval')),
            for (final (i, lvl) in d.list('levels').indexed)
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                leading: Icon(lvl['done'] == true ? Iconsax.tick_circle : Iconsax.clock, color: lvl['done'] == true ? Accents.green : (d.obj('waitingFor')?.number('step') == i + 1 ? Accents.amber : scheme.outline)),
                title: Text('${i + 1}. ${lvl.str('label') ?? ''}', style: const TextStyle(fontWeight: FontWeight.w700)),
                subtitle: Text(() {
                  final a = d.list('approvals').where((x) => x.number('step') == i + 1).firstOrNull;
                  if (a != null) return '${a.obj('by')?.str('name') ?? ''} · ${fmtDate(a.date('at'), lang: tr.lang)}';
                  if (d.obj('waitingFor')?.number('step') == i + 1) return '${tr('Waiting for')} ${d.obj('waitingFor')!.list('people').map((p) => p.str('name')).whereType<String>().join(', ')}';
                  return tr('Later');
                }()),
              ),
            if (d.list('amendments').isNotEmpty) ...[
              SectionHeader(tr('Amendments')),
              for (final a in d.list('amendments'))
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: AlertStrip(
                    tone: a['reapproval'] == true ? AlertTone.warning : AlertTone.info,
                    icon: Iconsax.edit,
                    message: '${a['byFinance'] == true ? tr('Amended by Finance') : tr('Corrected by the requester')} · ${a.str('by') ?? ''}\n“${a.str('reason') ?? ''}”${a['reapproval'] == true ? '\n${tr('Back for approval')}' : ''}',
                  ),
                ),
            ],
            SectionHeader(tr('History')),
            for (final s in d.list('steps'))
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text('${s.str('label') ?? s.str('action') ?? ''}${s.str('by') != null ? ' · ${s.str('by')}' : ''}'),
                subtitle: Text([fmtDate(s.date('at'), lang: tr.lang), s.str('text')].whereType<String>().join(' · ')),
              ),
          ]);
        },
      ),
    );
  }
}
