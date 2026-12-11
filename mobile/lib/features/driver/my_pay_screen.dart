import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:printing/printing.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../widgets/common.dart';
import '../fuel/fuel_form.dart';

/// Repayment choices for a loan or salary advance: all at the next payroll,
/// or 3, 6, 9 months, 1–5 years. Each instalment is cut from payroll.
const repaymentTerms = [1, 3, 6, 9, 12, 24, 36, 48, 60];

String termLabel(int months) {
  if (months == 1) return 'Next payroll';
  if (months % 12 == 0) return months == 12 ? '1 year' : '${months ~/ 12} years';
  return '$months months';
}

/// (value, label) choices: the list the server sent (it knows the policy and
/// loan-type limits), else every term up to [max].
List<(String, String)> termChoices(List<Json> fromServer, {int max = 60}) {
  if (fromServer.isNotEmpty) {
    return [for (final t in fromServer) ('${(t.number('months') ?? 1).round()}', t.str('label') ?? termLabel((t.number('months') ?? 1).round()))];
  }
  return [for (final m in repaymentTerms.where((m) => m <= max)) ('$m', termLabel(m))];
}

final myPayrollProvider = FutureProvider.autoDispose<Json>((ref) async {
  final data = await ref.watch(apiProvider).get('/self/payroll');
  return asJson(data);
});

class MyPayScreen extends ConsumerWidget {
  const MyPayScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final payroll = ref.watch(myPayrollProvider);
    return Scaffold(
      appBar: AppBar(
        title: Text(tr('My Salary & Loans'), style: const TextStyle(fontWeight: FontWeight.w800)),
        actions: [
          IconButton(
            tooltip: tr('Refresh'),
            onPressed: () => ref.invalidate(myPayrollProvider),
            icon: const Icon(Iconsax.refresh),
          ),
        ],
      ),
      body: payroll.when(
        skipLoadingOnRefresh: true,
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (error, _) => ErrorView(
          message: error.toString(),
          onRetry: () => ref.invalidate(myPayrollProvider),
        ),
        data: (data) => RefreshIndicator(
          onRefresh: () => ref.refresh(myPayrollProvider.future),
          child: _PayBody(data: data),
        ),
      ),
    );
  }
}

class _PayBody extends ConsumerWidget {
  const _PayBody({required this.data});
  final Json data;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final salary = data.obj('salary');
    final history = data.list('payrollHistory');
    final loans = data.list('loans');
    final requests = data.list('advanceRequests');
    final advances = data.list('advances');
    final leaveBalances = data.list('leaveBalances');
    final leaveRequests = data.list('leaveRequests');
    final currency = salary?.str('currency') ?? (history.isNotEmpty ? history.first.str('currency') : null) ?? 'TZS';

    Future<void> openPayslip(Json row) async {
      try {
        final bytes = await ref.read(apiProvider).getBytes('/self/payslips/${row.str('id')}/download');
        await Printing.layoutPdf(name: '${row.str('number') ?? 'payslip'}.pdf', onLayout: (_) async => bytes);
      } catch (e) {
        if (context.mounted) showMessage(context, '${tr('Could not open the payslip')}: $e', error: true);
      }
    }

    Future<void> request({required bool loan}) async {
      final done = await openFuelForm(
        context, ref,
        title: loan ? 'Apply for a loan' : 'Request a salary advance',
        intro: tr(loan ? 'HR and Finance approve it. Repayments come off your salary each month.' : 'It is checked against your salary, then sent for approval. It comes off your next salaries.'),
        fields: [
          const FuelField('amount', 'Amount', kind: FuelFieldKind.number, required: true, suffix: 'TZS'),
          FuelField('numberOfInstallments', 'Repay over',
              kind: FuelFieldKind.choice,
              required: true,
              options: loan ? termChoices(data.list('loanTerms')) : termChoices(data.list('advanceTerms'), max: 6),
              initial: loan ? '6' : '1',
              help: 'Each instalment is cut from your payroll.'),
          const FuelField('reason', 'Reason', kind: FuelFieldKind.multiline, required: true),
          if (loan) const FuelField('guarantorName', 'Guarantor name'),
          if (loan) const FuelField('guarantorPhone', 'Guarantor phone'),
        ],
        submitLabel: loan ? 'Apply' : 'Send request',
        successMessage: loan ? 'Loan application sent' : 'Advance request sent',
        onSubmit: (v) => ref.read(apiProvider).post(loan ? '/self/loans' : '/self/advances', v),
      );
      if (done) ref.invalidate(myPayrollProvider);
    }

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 120),
      children: [
        SectionCard(
          title: tr('Current salary'),
          icon: Iconsax.wallet_money,
          child: salary == null
              ? Text(tr('No current salary structure is available.'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant))
              : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  Text(fmtMoney(salary.number('basicSalary'), currency), style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w900)),
                  const SizedBox(height: 3),
                  Text('${tr('Effective from')} ${_date(salary.str('effectiveFrom'))}', style: Theme.of(context).textTheme.bodySmall),
                  for (final component in salary.list('components'))
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: Text(component.str('name') ?? tr('Pay component')),
                      subtitle: Text(tr.code(component.str('type'))),
                      trailing: Text((component.str('calcBasis') ?? '').startsWith('PERCENT')
                          ? '${fmtNum(component.number('percentage'), decimals: 2)}%'
                          : fmtMoney(component.number('amount'), currency)),
                    ),
                ]),
        ),
        const SizedBox(height: 12),
        SectionCard(
          title: tr('Leave'),
          icon: Iconsax.calendar,
          child: leaveBalances.isEmpty && leaveRequests.isEmpty
              ? Text(tr('No leave balance or request records found.'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant))
              : Column(children: [
                  for (final balance in leaveBalances)
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text(balance.obj('leaveType')?.str('name') ?? tr('Leave type')),
                      subtitle: Text('${tr('Available')}: ${fmtNum(balance.number('available'), decimals: 1)}  ·  ${tr('Used')}: ${fmtNum(balance.number('takenDays'), decimals: 1)}'),
                      trailing: Text('${balance.number('year')?.toInt() ?? DateTime.now().year}', style: Theme.of(context).textTheme.labelMedium),
                    ),
                  for (final request in leaveRequests.take(5))
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text(request.obj('leaveType')?.str('name') ?? tr('Leave request')),
                      subtitle: Text('${_date(request.str('startDate'))} – ${_date(request.str('endDate'))}  ·  ${fmtNum(request.number('totalDays'), decimals: 1)} ${tr('days')}'),
                      trailing: Text(tr.code(request.str('status')), style: const TextStyle(fontWeight: FontWeight.w800)),
                    ),
                ]),
        ),
        const SizedBox(height: 12),
        SectionCard(
          title: tr('Recent payslips'),
          icon: Iconsax.receipt_2,
          child: history.isEmpty
              ? Text(tr('No paid payslips are available yet.'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant))
              : Column(children: [
                  for (final row in history)
                    Material(type: MaterialType.transparency, child: ListTile(
                      contentPadding: EdgeInsets.zero,
                      onTap: () => openPayslip(row),
                      title: Text(row.obj('period')?.str('name') ?? row.obj('period')?.str('periodCode') ?? row.str('periodId') ?? tr('Payroll period')),
                      subtitle: Text('${tr('Gross')} ${fmtMoney(row.number('grossPay'), row.str('currency'))}  ·  ${tr('Deductions')} ${fmtMoney(row.number('totalDeductions'), row.str('currency'))}'),
                      trailing: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [
                        Text(fmtMoney(row.number('netPay'), row.str('currency')), style: const TextStyle(fontWeight: FontWeight.w900)),
                        Text(tr('Net pay'), style: Theme.of(context).textTheme.labelSmall),
                      ]),
                    )),
                ]),
        ),
        const SizedBox(height: 12),
        SectionCard(
          title: tr('Loans'),
          icon: Iconsax.money_send,
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            if (loans.isEmpty) Text(tr('No loan records found.'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
            for (final loan in loans) _RecordTile(
                  title: loan.obj('loanType')?.str('name') ?? loan.str('reference') ?? tr('Employee loan'),
                  status: loan.str('status'),
                  amountLabel: tr('Outstanding'), amount: loan.number('outstanding'),
                  currency: currency, detail: '${tr('Principal')} ${fmtMoney(loan.number('principal'), currency)}  ·  ${tr('Installment')} ${fmtMoney(loan.number('installment'), currency)}',
                ),
            const SizedBox(height: 8),
            OutlinedButton.icon(key: const Key('apply-loan'), icon: const Icon(Iconsax.add), label: Text(tr('Apply for a loan')), onPressed: () => request(loan: true)),
          ]),
        ),
        const SizedBox(height: 12),
        SectionCard(
          title: tr('Salary advances'),
          icon: Iconsax.money_recive,
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  if (requests.isEmpty && advances.isEmpty) Text(tr('No salary advance records found.'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
                  for (final request in requests) _RecordTile(
                    title: request.str('reference') ?? tr('Advance request'), status: request.str('status'),
                    amountLabel: tr('Requested'), amount: request.number('requestedAmount'), currency: currency,
                    detail: '${tr('Outstanding')} ${fmtMoney(request.number('outstanding'), currency)}',
                  ),
                  for (final advance in advances) _RecordTile(
                    title: advance.str('reference') ?? tr('Salary advance'), status: advance.str('status'),
                    amountLabel: tr('Amount'), amount: advance.number('amount'), currency: currency,
                    detail: '${tr('Outstanding')} ${fmtMoney(advance.number('outstanding'), currency)}',
                  ),
                  const SizedBox(height: 8),
                  OutlinedButton.icon(key: const Key('request-advance'), icon: const Icon(Iconsax.add), label: Text(tr('Request a salary advance')), onPressed: () => request(loan: false)),
                ]),
        ),
      ],
    );
  }

  String _date(String? value) {
    final date = value == null ? null : DateTime.tryParse(value)?.toLocal();
    if (date == null) return '—';
    return '${date.day.toString().padLeft(2, '0')}/${date.month.toString().padLeft(2, '0')}/${date.year}';
  }
}

class _RecordTile extends ConsumerWidget {
  const _RecordTile({required this.title, required this.status, required this.amountLabel, required this.amount, required this.currency, required this.detail});
  final String title;
  final String? status;
  final String amountLabel;
  final num? amount;
  final String currency;
  final String detail;

  @override
  Widget build(BuildContext context, WidgetRef ref) => ListTile(
    contentPadding: EdgeInsets.zero,
    title: Text(title, style: const TextStyle(fontWeight: FontWeight.w700)),
    subtitle: Text('$detail\n${ref.watch(trProvider).call(amountLabel)}: ${fmtMoney(amount, currency)}'),
    isThreeLine: true,
    trailing: StatusChip(status),
  );
}
