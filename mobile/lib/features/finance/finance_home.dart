import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/display_currency.dart';
import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/resource.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../treasury/treasury_screen.dart';
import '../approvals/chain_widgets.dart';
import '../common/currency_setting.dart';
import '../common/sync_status.dart';
import '../fuel/fuel_boards.dart';
import 'invoices_screen.dart';
import 'journals_screen.dart';
import 'finance_reports_screen.dart';
import 'finance_reports_data.dart';
import '../fuel/fuel_data.dart';
import 'mileage_release.dart';
import '../ops/trip_control_centre_screen.dart';

/// GET /finance/dashboard — the web Financial Overview (month to date by
/// default): KPIs plus the `attention` counts behind Requires Attention.
Resource financeDashboardResource(String? currency) => Resource('/finance/dashboard', query: {'currency': ?currency});
final financeDashboardProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await loadResource(ref, financeDashboardResource(ref.watch(appCurrencyProvider)))));

/// Header button that opens the manual journals.
class JournalsHeroAction extends ConsumerWidget {
  const JournalsHeroAction({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (!canSeeJournals(ref.watch(sessionProvider))) return const SizedBox.shrink();
    return HeroAction(
      icon: Iconsax.book_1,
      tooltip: ref.watch(trProvider)('Manual journals'),
      onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const JournalsScreen())),
    );
  }
}

/// Requires Attention (the web's Finance Action Centre): approvals waiting in
/// the chain first, then the open documents behind them. Each row opens the
/// list it counts where the phone has one.
class FinanceAttention extends ConsumerWidget {
  const FinanceAttention({super.key, this.dashboard});

  /// The /finance/dashboard payload when the caller already has it.
  final Json? dashboard;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final data = dashboard ?? ref.watch(financeDashboardProvider).value;
    final a = data?.obj('attention');
    final ccy = data?.str('currency') ?? 'TZS';
    final toPost = canSeeJournals(session) ? ref.watch(journalsToPostProvider).value ?? 0 : 0;
    void push(Widget w) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => w));
    final invoices = canSeeInvoices(session);
    final books = canSeeBooks(session);
    // Trip Control: delivered trips not invoiced yet, and trips making a loss.
    final tripControl = canSeeTripControlCentre(session.role) && session.canAny(tripControlCentrePermissions);
    final ct = tripControl ? ref.watch(tripControlCentreProvider).value?.obj('totals') : null;
    Json? inCcy(String count, String money) {
      if (ct == null) return null;
      final amount = ct.obj(money)?.number(ccy);
      return {'count': ct.number(count) ?? 0, 'amount': ?amount};
    }
    final rows = <(IconData, String, Json?, Color?, VoidCallback?)>[
      if (canSeeJournals(session)) (Iconsax.book_1, tr('Journals to post'), {'count': toPost}, null, () => push(const JournalsScreen())),
      (Iconsax.document_text, tr('Outstanding customer invoices'), a?.obj('openInvoices'), null, invoices ? () => push(const InvoicesScreen()) : null),
      (Iconsax.card, tr('Supplier payments due'), a?.obj('supplierPaymentsDue'), null, books ? () => push(const FinanceReportsScreen(initialTab: FinanceReportTab.statements, initialStatement: 'balance-sheet')) : null),
      (Iconsax.warning_2, tr('Overdue receivables'), a?.obj('overdueReceivables'), Accents.red, invoices ? () => push(const InvoicesScreen(initialView: 'OVERDUE')) : null),
      (Iconsax.receipt_minus, tr('Unreconciled transactions'), a?.obj('unreconciledTransactions'), null, null),
      if (tripControl) ...[
        (Iconsax.truck_tick, tr('Delivered, not invoiced'), inCcy('deliveredNotInvoiced', 'unbilled'), Accents.amber, () => push(const TripControlCentreScreen())),
        (Iconsax.trend_down, tr('Trips making a loss'), inCcy('lossTrips', 'losses'), Accents.red, () => push(const TripControlCentreScreen(initialView: 'LOSS'))),
      ],
    ];
    final scheme = Theme.of(context).colorScheme;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SectionHeader(tr('Requires attention')),
      const PendingApprovalsCard(),
      const SizedBox(height: 8),
      SectionCard(
        child: Column(children: [
          for (final (i, (icon, label, item, tone, onTap)) in rows.indexed) ...[
            if (i > 0) Divider(height: 1, color: scheme.outlineVariant.withValues(alpha: .5)),
            InkWell(
              onTap: onTap,
              borderRadius: BorderRadius.circular(12),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 11, horizontal: 4),
                child: Row(children: [
                  Icon(icon, size: 20, color: scheme.onSurfaceVariant),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(label, style: const TextStyle(fontWeight: FontWeight.w600)),
                      if ((item?.number('count') ?? 0) > 0 && item?.number('amount') != null)
                        Text(fmtMoney(item!.number('amount'), ccy), style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
                    ]),
                  ),
                  Text(
                    (item?.number('count') ?? 0) > 0 ? fmtNum(item!.number('count'), decimals: 0) : '—',
                    style: TextStyle(fontWeight: FontWeight.w900, color: (item?.number('count') ?? 0) > 0 ? (tone ?? scheme.onSurface) : scheme.onSurfaceVariant),
                  ),
                  if (onTap != null) ...[const SizedBox(width: 4), Icon(Iconsax.arrow_right_3, size: 16, color: scheme.onSurfaceVariant)],
                ]),
              ),
            ),
          ],
        ]),
      ),
    ]);
  }
}

/// Finance home for Finance Officers, Assistants and Treasury (the GCFO and
/// Finance Manager get the CFO dashboard): this month's figures from the web
/// Financial Overview, and Requires Attention.
class FinanceDeskTab extends ConsumerWidget {
  const FinanceDeskTab({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);
    void open(Widget screen) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
    final profitAndLoss = canSeeBooks(session) ? () => open(const FinanceReportsScreen(initialTab: FinanceReportTab.statements)) : null;
    final balanceSheet = canSeeBooks(session) ? () => open(const FinanceReportsScreen(initialTab: FinanceReportTab.statements, initialStatement: 'balance-sheet')) : null;
    return Scaffold(
      body: AsyncBody<Json>(
        immersive: true,
        value: ref.watch(financeDashboardProvider),
        resource: financeDashboardResource(ref.watch(appCurrencyProvider)),
        provider: financeDashboardProvider,
        onRefresh: () async => ref.invalidate(financeDashboardProvider),
        builder: (d) {
          final tr = ref.watch(trProvider);
          final k = d.obj('kpis') ?? const {};
          final ccy = d.str('currency') ?? 'TZS';
          var i = 0;
          return AuroraListView(children: [
            GreetingHero(
              page: tr('Finance'),
              scrollActions: true,
              actions: const [CurrencyHeroAction(), ReportsHeroAction(), InvoicesHeroAction(), JournalsHeroAction(), FuelHeroAction(), AlertsBell(onHero: true)],
              bottom: Wrap(spacing: 8, runSpacing: 8, children: [
                HeroStat(icon: Iconsax.calendar_1, text: tr('This month')),
                HeroStat(icon: Iconsax.dollar_circle, text: ccy),
              ]),
            ),
            const SizedBox(height: 14),
            // Treasury (its own module): payments and transfers waiting for my release.
            const TreasuryCard(hideWhenEmpty: true),
            KpiGrid(children: [
              KpiTile(label: tr('Revenue'), value: k.number('revenue'), compact: true, prefix: '$ccy ', icon: Iconsax.money_recive, color: Accents.green, onTap: profitAndLoss),
              KpiTile(label: tr('Operating cost'), value: k.number('operatingCost'), compact: true, prefix: '$ccy ', icon: Iconsax.money_send, color: Accents.amber, onTap: profitAndLoss),
              KpiTile(label: tr('Gross profit'), value: k.number('contribution'), compact: true, prefix: '$ccy ', icon: Iconsax.trend_up, color: (k.number('contribution') ?? 0) < 0 ? Accents.red : Accents.green, onTap: profitAndLoss),
              KpiTile(label: tr('Margin'), value: k.number('marginPct'), decimals: 1, suffix: '%', icon: Iconsax.percentage_circle, color: Accents.violet, onTap: profitAndLoss),
            ]).animateIn(i++),
            FinanceAttention(dashboard: d).animateIn(i++),
            // Loaded trucks waiting for Finance to release the driver's mileage.
            const MileageReleaseBanner(),
            SectionHeader(tr('Cash & money owed')),
            KpiGrid(children: [
              KpiTile(label: tr('Receivable'), value: k.number('receivable'), compact: true, prefix: '$ccy ', icon: Iconsax.receive_square, color: Accents.blue, onTap: canSeeInvoices(session) ? () => open(const InvoicesScreen()) : balanceSheet),
              KpiTile(label: tr('Payable'), value: k.number('payable'), compact: true, prefix: '$ccy ', icon: Iconsax.send_square, color: Accents.amber, onTap: balanceSheet),
              KpiTile(label: tr('Cash & bank'), value: k.number('cash'), compact: true, prefix: '$ccy ', icon: Iconsax.bank, color: Accents.teal, onTap: canSeeBooks(session) ? () => open(const FinanceReportsScreen(initialTab: FinanceReportTab.statements, initialStatement: 'cash-flow')) : null),
              KpiTile(label: tr('Fuel cost'), value: k.number('fuelCost'), compact: true, prefix: '$ccy ', icon: Iconsax.gas_station, color: Accents.violet, onTap: session.fuelFinance && session.moduleOn('fuel') ? () => open(const FuelHomeTab(standalone: true)) : null),
            ]).animateIn(i++),
          ]);
        },
      ),
    );
  }
}
