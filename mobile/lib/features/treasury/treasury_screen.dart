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
import '../approvals/approvals_data.dart';
import '../approvals/chain_widgets.dart';
import '../ai/ai_data.dart';
import '../ai/ai_screen.dart';
import 'treasury_reports_screen.dart';

/// Treasury on the phone: cash, available and committed by currency, the
/// liquidity alerts, payments and transfers waiting for my release
/// (released from here, never by whoever prepared them), payments under
/// way with their voucher, and the reports (payments and requests, filtered,
/// as PDF or Excel). Preparing payments and confirming them with the
/// bank's references is done on the web.

const treasuryViewers = {'SUPER_ADMIN', 'TREASURY_MANAGER', 'TREASURY', 'TREASURY_ASSISTANT', 'TREASURY_INTERN', 'GCFO', 'GCEO', 'GENERAL_MANAGER', 'FINANCE_MANAGER'};
const treasuryLive = ['PENDING_APPROVAL', 'APPROVED', 'SUBMITTED'];
const treasuryStatusLabels = {'DRAFT': 'Draft', 'PENDING_APPROVAL': 'Awaiting release', 'APPROVED': 'Released', 'SUBMITTED': 'At the bank', 'COMPLETED': 'Paid', 'CANCELLED': 'Cancelled'};

extension TreasuryAccess on Session {
  /// The Treasury module is on for the company and this person works with it.
  bool get treasuryOn => moduleOn('treasury') && (treasuryViewers.contains(actualRole) || treasuryViewers.contains(role));
}

final treasuryHomeProvider = FutureProvider.autoDispose<({Json dash, List<Json> alerts, List<Json> payments})>((ref) async {
  ref.watch(actingCompanyProvider);
  final api = ref.watch(apiProvider);
  final dash = asJson(await api.get('/treasury/dashboard', cache: false));
  List<Json> listOf(dynamic v) => v is List ? v.whereType<Map>().map((e) => e.cast<String, dynamic>()).toList() : const [];
  var alerts = const <Json>[];
  var payments = const <Json>[];
  if (dash['enabled'] == true) {
    try { alerts = listOf(await api.get('/treasury/liquidity/alerts', cache: false)); } catch (_) {}
    try { payments = listOf(await api.get('/treasury/payments', query: {'status': treasuryLive.join(',')}, cache: false)); } catch (_) {}
  }
  return (dash: dash, alerts: alerts, payments: payments);
});

/// The way into Treasury from a home or Me tab; nothing when the module is off or the role does not see it.
class TreasuryCard extends ConsumerWidget {
  const TreasuryCard({super.key, this.hideWhenEmpty = false});
  final bool hideWhenEmpty;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    ref.watch(sessionRevisionProvider);
    if (!ref.watch(sessionProvider).treasuryOn) return const SizedBox.shrink();
    final tr = ref.watch(trProvider);
    final inbox = ref.watch(chainInboxProvider).value;
    final mine = (inbox?.list('mine') ?? const <Json>[]).where(isTreasuryItem).length;
    if (hideWhenEmpty && mine == 0) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: TileCard(
        icon: Iconsax.bank,
        iconColor: Accents.green,
        title: tr('Treasury'),
        subtitle: mine > 0 ? '$mine ${tr('waiting for your release')}' : tr('Cash, alerts and payments under way'),
        trailing: mine > 0 ? Tag('$mine', color: Accents.amber) : const Icon(Iconsax.arrow_right_3, size: 18),
        onTap: () async {
          await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const TreasuryScreen()));
          ref.invalidate(chainInboxProvider);
        },
      ),
    );
  }
}

class TreasuryScreen extends ConsumerWidget {
  const TreasuryScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(treasuryHomeProvider);
    final inbox = ref.watch(chainInboxProvider).value;
    final releases = (inbox?.list('mine') ?? const <Json>[]).where(isTreasuryItem).toList();
    return Scaffold(
      appBar: AppBar(title: Text(tr('Treasury')), actions: [
        IconButton(
          key: const Key('treasury-reports'),
          tooltip: tr('Treasury reports'),
          icon: const Icon(Iconsax.chart_21),
          onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const TreasuryReportsScreen())),
        ),
        // Ask the AI about cash, the queue, releases, the forecast and loans (when it is on for Treasury).
        if (ref.watch(aiStatusProvider('treasury')).value?['enabled'] == true)
          IconButton(
            key: const Key('treasury-ask-ai'),
            tooltip: tr('Ask AI'),
            icon: const Icon(Iconsax.magic_star),
            onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const AiAssistantScreen(module: 'treasury'))),
          ),
      ]),
      body: AsyncBody<({Json dash, List<Json> alerts, List<Json> payments})>(
        value: value,
        onRefresh: () async {
          ref.invalidate(treasuryHomeProvider);
          ref.invalidate(chainInboxProvider);
        },
        builder: (data) {
          final d = data.dash;
          if (d['enabled'] != true) {
            return ListView(children: [EmptyView(title: tr('Treasury is not switched on'), subtitle: tr('While it is off, Finance pays as before.'), icon: Iconsax.bank)]);
          }
          final cash = d.obj('cash') ?? const <String, dynamic>{};
          final available = d.obj('available') ?? const <String, dynamic>{};
          final committed = d.obj('committed') ?? const <String, dynamic>{};
          final currencies = {...cash.keys, ...available.keys}.toList()..sort();
          final awaiting = d.obj('awaitingTreasury');
          return ListView(padding: const EdgeInsets.all(16), children: [
            for (final c in currencies) ...[
              KpiGrid(children: [
                KpiTile(label: '${tr('Cash')} · $c', value: (cash[c] as num?) ?? 0, prefix: '$c ', icon: Iconsax.wallet_money, color: Accents.blue, compact: true),
                KpiTile(label: tr('Available'), value: (available[c] as num?) ?? 0, prefix: '$c ', icon: Iconsax.tick_circle, color: ((available[c] as num?) ?? 0) < 0 ? Accents.red : Accents.green, compact: true),
                KpiTile(label: tr('Committed'), value: (committed[c] as num?) ?? 0, prefix: '$c ', icon: Iconsax.clock, color: Accents.amber, compact: true),
                KpiTile(label: tr('Awaiting Treasury'), value: awaiting?.number('count') ?? 0, icon: Iconsax.task_square, color: Accents.violet, compact: true),
              ]),
              const SizedBox(height: 12),
            ],
            TileCard(
              icon: Iconsax.chart_21,
              iconColor: Accents.violet,
              title: tr('Treasury reports'),
              subtitle: tr('Payments and requests by date, company and status, as PDF or Excel'),
              trailing: const Icon(Iconsax.arrow_right_3, size: 18),
              onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const TreasuryReportsScreen())),
            ),
            if (data.alerts.isNotEmpty) ...[
              SectionHeader(tr('Alerts'), count: data.alerts.length),
              for (final a in data.alerts.take(8))
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: AlertStrip(
                    tone: switch (a.str('severity')) { 'CRITICAL' => AlertTone.error, 'WARNING' => AlertTone.warning, _ => AlertTone.info },
                    icon: Iconsax.danger,
                    message: '${a.str('title') ?? ''}${a.str('company') != null ? ' · ${a.str('company')}' : ''}\n${a.str('message') ?? ''}',
                  ),
                ),
            ],
            SectionHeader(tr('Waiting for your release'), count: releases.length),
            if (releases.isEmpty)
              Padding(padding: const EdgeInsets.only(bottom: 12), child: Text(tr('Nothing is waiting for you.'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)))
            else
              for (final item in releases)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: TileCard(
                    icon: item.str('kind') == 'TREASURY_TRANSFER' ? Iconsax.arrow_swap_horizontal : Iconsax.money_send,
                    iconColor: Accents.amber,
                    title: '${item.str('number') ?? ''} · ${fmtMoney(item.number('amount'), item.str('currency'))}',
                    subtitle: [item.str('description'), chainLevelText(item)].whereType<String>().where((s) => s.isNotEmpty).join('\n'),
                    trailing: const Icon(Iconsax.arrow_right_3, size: 18),
                    onTap: () async {
                      if (await showChainCase(context, item)) ref.invalidate(treasuryHomeProvider);
                    },
                  ),
                ),
            SectionHeader(tr('Payments under way'), count: data.payments.length),
            if (data.payments.isEmpty)
              Text(tr('No payments under way.'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant))
            else
              for (final p in data.payments)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: TileCard(
                    title: '${p.str('number') ?? ''} · ${fmtMoney(p.number('total'), p.str('currency'))}',
                    subtitle: '${p.str('name') ?? ''}\n${tr(treasuryStatusLabels[p.str('status')] ?? p.str('status') ?? '')}${p.date('payOn') != null ? ' · ${tr('pay on')} ${fmtDate(p.date('payOn'), lang: tr.lang)}' : ''}',
                    trailing: IconButton(
                      tooltip: tr('Payment voucher'),
                      icon: const Icon(Iconsax.document_download),
                      onPressed: () => openTreasuryVoucher(context, ref, p),
                    ),
                  ),
                ),
          ]);
        },
      ),
    );
  }
}

/// Opens the payment voucher PDF (to view, print or share).
Future<void> openTreasuryVoucher(BuildContext context, WidgetRef ref, Json p) async {
  final tr = ref.read(trProvider);
  try {
    final bytes = await ref.read(apiProvider).getBytes('/treasury/payments/${p.str('id')}/voucher.pdf');
    await Printing.layoutPdf(name: '${p.str('number') ?? 'payment'}-voucher.pdf', onLayout: (_) async => bytes);
  } catch (e) {
    if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(tr('Could not open the voucher.'))));
  }
}
