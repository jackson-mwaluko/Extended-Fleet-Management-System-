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
import 'self_service_data.dart';

/// My payslips: every payslip HR has generated for me, newest first. Opening
/// one shows earnings, deductions and net pay, and the PDF to print or share.
class MyPayslipsScreen extends ConsumerWidget {
  const MyPayslipsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final lang = tr.lang;
    final value = ref.watch(myPayslipsProvider);
    Future<void> refresh() => ref.refresh(myPayslipsProvider.future);

    return Scaffold(
      appBar: AppBar(title: Text(tr('My payslips'))),
      body: RefreshIndicator(
        onRefresh: refresh,
        child: value.when(
          skipLoadingOnRefresh: true,
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (e, _) => ListView(padding: const EdgeInsets.all(16), children: [AlertStrip(message: '$e', tone: AlertTone.error)]),
          data: (rows) {
            final latest = rows.isEmpty ? null : rows.first;
            final ytd = latest == null ? null : payslipData(latest).obj('ytd');
            return ListView(physics: const AlwaysScrollableScrollPhysics(), padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
              if (rows.isEmpty)
                EmptyView(title: tr('No payslips yet'), subtitle: tr('Your payslips appear here once HR has run payroll.'), icon: Iconsax.receipt_2)
              else ...[
                KpiGrid(children: [
                  KpiTile(
                    label: tr('Latest net pay'),
                    value: payslipNet(latest!),
                    prefix: '${payslipCurrency(latest)} ',
                    icon: Iconsax.wallet_money,
                    color: Accents.green,
                    caption: payslipPeriod(latest),
                  ),
                  KpiTile(
                    label: tr('Net pay this year'),
                    value: ytd?.number('net') ?? payslipNet(latest),
                    prefix: '${payslipCurrency(latest)} ',
                    icon: Iconsax.chart_2,
                    color: Accents.blue,
                    caption: '${tr('Gross')} ${fmtMoney(ytd?.number('gross'), payslipCurrency(latest))}',
                  ),
                ]),
                const SizedBox(height: 16),
                for (final (i, p) in rows.indexed)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: TileCard(
                      icon: Iconsax.receipt_2,
                      iconColor: Accents.green,
                      title: payslipPeriod(p),
                      subtitle: '${p.str('number') ?? ''} · ${fmtDate(p.date('generatedAt'), lang: lang)}',
                      trailing: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.end, children: [
                        Text(fmtMoney(payslipNet(p), payslipCurrency(p)), style: const TextStyle(fontWeight: FontWeight.w900)),
                        Text(tr('Net pay'), style: Theme.of(context).textTheme.labelSmall),
                      ]),
                      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => PayslipScreen(payslipId: p.str('id') ?? '', initial: p))),
                    ).animateIn(i),
                  ),
              ],
            ]);
          },
        ),
      ),
    );
  }
}

/// Opens the payslip PDF in the system viewer (print / save) or shares it.
Future<void> openPayslipPdf(BuildContext context, WidgetRef ref, Json payslip, {bool share = false}) async {
  final tr = ref.read(trProvider);
  final name = '${payslip.str('number') ?? 'payslip'}.pdf';
  try {
    final bytes = await ref.read(apiProvider).getBytes('/payroll/payslips/${payslip.str('id')}/pdf');
    if (share) {
      await Printing.sharePdf(bytes: bytes, filename: name);
    } else {
      await Printing.layoutPdf(name: name, onLayout: (_) async => bytes);
    }
  } catch (e) {
    if (context.mounted) showMessage(context, '${tr('Could not open the payslip')}: $e', error: true);
  }
}

class PayslipScreen extends ConsumerWidget {
  const PayslipScreen({super.key, required this.payslipId, this.initial});
  final String payslipId;

  /// The row from the list, shown while the full payslip loads.
  final Json? initial;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(payslipProvider(payslipId));
    final payslip = value.value ?? initial;

    return Scaffold(
      appBar: AppBar(
        title: Text(payslip == null ? tr('Payslip') : payslipPeriod(payslip)),
        actions: [
          if (payslip != null) ...[
            IconButton(tooltip: tr('Share'), icon: const Icon(Iconsax.share), onPressed: () => openPayslipPdf(context, ref, payslip, share: true)),
            IconButton(tooltip: tr('Open PDF'), icon: const Icon(Iconsax.printer), onPressed: () => openPayslipPdf(context, ref, payslip)),
          ],
        ],
      ),
      body: payslip == null
          ? value.when(
              loading: () => const Center(child: CircularProgressIndicator()),
              error: (e, _) => ErrorView(message: '$e', onRetry: () => ref.invalidate(payslipProvider(payslipId))),
              data: (_) => const SizedBox.shrink(),
            )
          : RefreshIndicator(
              onRefresh: () => ref.refresh(payslipProvider(payslipId).future),
              child: _PayslipBody(payslip: payslip),
            ),
    );
  }
}

class _PayslipBody extends ConsumerWidget {
  const _PayslipBody({required this.payslip});
  final Json payslip;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final lang = tr.lang;
    final scheme = Theme.of(context).colorScheme;
    final d = payslipData(payslip);
    final cur = payslipCurrency(payslip);
    final earnings = d.list('earnings');
    final deductions = d.list('deductions');
    final employer = d.list('employerContributions');
    final totalDeductions = deductions.fold<double>(0, (s, r) => s + (r.number('amount') ?? 0));
    final ytd = d.obj('ytd');
    final facts = [
      ('Employee', d.str('payrollName')),
      ('Employee No.', d.str('employeeNo')),
      ('Department', d.str('department')),
      ('Payment', d.str('paymentMethod') == null ? null : tr.code(d.str('paymentMethod'))),
      ('Account', d.str('bankAccountMasked')),
    ].where((f) => f.$2 != null).toList();

    return ListView(physics: const AlwaysScrollableScrollPhysics(), padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
      AuroraBackground(
        borderRadius: BorderRadius.circular(24),
        padding: const EdgeInsets.all(18),
        child: Builder(builder: (context) {
          final brand = BrandColors.of(context);
          return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(tr('Net pay'), style: TextStyle(color: brand.onCard.withValues(alpha: .75), fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            Text(fmtMoneyCents(payslipNet(payslip), cur), key: const Key('payslip-net'), style: headingStyle(28, color: brand.onCard)),
            const SizedBox(height: 8),
            Wrap(spacing: 8, runSpacing: 8, children: [
              HeroStat(icon: Iconsax.calendar_1, text: payslipPeriod(payslip)),
              if (payslip.str('number') != null) HeroStat(icon: Iconsax.receipt_2, text: payslip.str('number')!),
              if (payslip.date('generatedAt') != null) HeroStat(icon: Iconsax.clock, text: fmtDate(payslip.date('generatedAt'), lang: lang)),
            ]),
          ]);
        }),
      ).animateIn(0),
      if (facts.isNotEmpty) ...[
        const SizedBox(height: 12),
        InfoGrid(children: [for (final f in facts) InfoTile(label: tr(f.$1), value: f.$2!)]),
      ],
      const SizedBox(height: 12),
      SectionCard(
        title: tr('Earnings'),
        icon: Iconsax.money_recive,
        child: _Lines(rows: earnings, currency: cur, totalLabel: tr('Gross pay'), total: d.number('gross') ?? earnings.fold<double>(0, (s, r) => s + (r.number('amount') ?? 0))),
      ).animateIn(1),
      const SizedBox(height: 12),
      SectionCard(
        title: tr('Deductions'),
        icon: Iconsax.money_send,
        child: _Lines(rows: deductions, currency: cur, totalLabel: tr('Total deductions'), total: totalDeductions, statutoryTag: true),
      ).animateIn(2),
      const SizedBox(height: 12),
      SectionCard(
        color: Color.alphaBlend(Accents.green.withValues(alpha: .12), scheme.surface),
        child: Row(children: [
          Expanded(child: Text(tr('Net pay'), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16))),
          Text(fmtMoneyCents(payslipNet(payslip), cur), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
        ]),
      ).animateIn(3),
      if (employer.isNotEmpty) ...[
        const SizedBox(height: 12),
        SectionCard(
          title: tr('Employer contributions (not deducted)'),
          icon: Iconsax.building_4,
          child: _Lines(rows: employer, currency: cur, totalLabel: tr('Total'), total: employer.fold<double>(0, (s, r) => s + (r.number('amount') ?? 0)), muted: true),
        ).animateIn(4),
      ],
      if (ytd != null) ...[
        const SizedBox(height: 12),
        SectionCard(
          title: tr('Year to date'),
          icon: Iconsax.chart_2,
          child: _Lines(
            rows: [
              for (final (k, label) in const [('gross', 'Gross pay'), ('taxable', 'Taxable income'), ('paye', 'PAYE'), ('nssf', 'NSSF (employee)')])
                if (ytd.number(k) != null) {'name': tr(label), 'amount': ytd.number(k)},
            ],
            currency: cur,
            totalLabel: tr('Net pay'),
            total: ytd.number('net') ?? 0,
            muted: true,
          ),
        ).animateIn(5),
      ],
      const SizedBox(height: 16),
      Row(children: [
        Expanded(child: OutlinedButton.icon(icon: const Icon(Iconsax.share, size: 18), label: Text(tr('Share')), onPressed: () => openPayslipPdf(context, ref, payslip, share: true))),
        const SizedBox(width: 8),
        Expanded(child: FilledButton.icon(key: const Key('payslip-pdf'), icon: const Icon(Iconsax.document_download, size: 18), label: Text(tr('Open PDF')), onPressed: () => openPayslipPdf(context, ref, payslip))),
      ]),
      if (d.str('footerNote') != null) ...[
        const SizedBox(height: 14),
        Text(d.str('footerNote')!, textAlign: TextAlign.center, style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
      ],
    ]);
  }
}

/// Name / amount lines with a bold total underneath.
class _Lines extends ConsumerWidget {
  const _Lines({required this.rows, required this.currency, required this.totalLabel, required this.total, this.statutoryTag = false, this.muted = false});
  final List<Json> rows;
  final String currency;
  final String totalLabel;
  final num total;
  final bool statutoryTag;
  final bool muted;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final valueStyle = TextStyle(fontWeight: FontWeight.w700, color: muted ? scheme.onSurfaceVariant : null, fontFeatures: const [FontFeature.tabularFigures()]);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (rows.isEmpty) Text(tr('None'), style: TextStyle(color: scheme.onSurfaceVariant)),
      for (final r in rows)
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 5),
          child: Row(children: [
            Expanded(
              child: Wrap(crossAxisAlignment: WrapCrossAlignment.center, spacing: 6, children: [
                Text(r.str('name') ?? '—'),
                if (statutoryTag && r.flag('statutory')) Tag(tr('Statutory'), color: Accents.slate),
              ]),
            ),
            const SizedBox(width: 8),
            Text(fmtMoneyCents(r.number('amount'), currency), style: valueStyle),
          ]),
        ),
      const Divider(height: 18),
      Row(children: [
        Expanded(child: Text(totalLabel, style: const TextStyle(fontWeight: FontWeight.w900))),
        Text(fmtMoneyCents(total, currency), style: const TextStyle(fontWeight: FontWeight.w900, fontFeatures: [FontFeature.tabularFigures()])),
      ]),
    ]);
  }
}
