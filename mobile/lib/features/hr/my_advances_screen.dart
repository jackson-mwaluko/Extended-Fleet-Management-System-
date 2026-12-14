import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../driver/forms/form_scaffold.dart';
import '../fuel/fuel_form.dart';
import 'self_service_data.dart';

const _hidden = '••••••';

/// A salary-derived figure: masked until revealed with the PIN or app password.
String _secret(bool revealed, num? value) => revealed ? fmtMoney(value) : 'TZS $_hidden';

/// My salary advances and loans: balances, status, details, and requesting a
/// new advance or loan. Each section shows only with its permission.
class MyAdvancesScreen extends ConsumerWidget {
  const MyAdvancesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final s = ref.watch(sessionProvider);
    final advances = s.advancesOn ? ref.watch(myAdvancesProvider) : const AsyncValue<List<Json>>.data([]);
    final loans = s.loansOn ? ref.watch(myLoansProvider) : const AsyncValue<List<Json>>.data([]);

    Future<void> refresh() async {
      if (s.advancesOn) ref.invalidate(myAdvancesProvider);
      if (s.loansOn) ref.invalidate(myLoansProvider);
    }

    Future<void> requestAdvance() async {
      await openAdvanceRequestSheet(context, ref);
      await refresh();
    }

    Future<void> applyLoan() async {
      await openLoanRequestSheet(context, ref);
      await refresh();
    }

    final advanceOwed = (advances.value ?? const <Json>[])
        .where((a) => const {'DISBURSED', 'PARTIALLY_RECOVERED'}.contains(a.str('status')))
        .fold<double>(0, (t, a) => t + (a.number('outstanding') ?? 0));
    final loanOwed = (loans.value ?? const <Json>[])
        .where((l) => const {'ACTIVE', 'DISBURSED', 'PARTIALLY_REPAID', 'RESCHEDULED'}.contains(l.str('status')))
        .fold<double>(0, (t, l) => t + (l.number('outstanding') ?? 0));

    return Scaffold(
      appBar: AppBar(title: Text(tr('My advances & loans'))),
      body: RefreshIndicator(
        onRefresh: refresh,
        child: ListView(physics: const AlwaysScrollableScrollPhysics(), padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
          KpiGrid(children: [
            if (s.advancesOn)
              KpiTile(label: tr('Advance balance'), value: advanceOwed, prefix: 'TZS ', icon: Iconsax.money_recive, color: Accents.amber, caption: tr('Still to be repaid from salary')),
            if (s.loansOn)
              KpiTile(label: tr('Loan balance'), value: loanOwed, prefix: 'TZS ', icon: Iconsax.money_send, color: Accents.violet, caption: tr('Still to be repaid from salary')),
          ]),
          if (s.advancesOn) ...[
            const SizedBox(height: 12),
            const SalaryPrivacyStrip(),
            SectionHeader(tr('Salary advances'), action: s.advanceApply ? tr('Request') : null, onAction: requestAdvance),
            advances.when(
              loading: () => const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator())),
              error: (e, _) => AlertStrip(message: '$e', tone: AlertTone.error),
              data: (rows) => rows.isEmpty
                  ? EmptyView(title: tr('No salary advances yet'), icon: Iconsax.money_recive)
                  : Column(children: [
                      for (final (i, a) in rows.indexed)
                        Padding(padding: const EdgeInsets.only(bottom: 8), child: _AdvanceCard(row: a, onChanged: refresh).animateIn(i)),
                    ]),
            ),
          ],
          if (s.loansOn) ...[
            SectionHeader(tr('Loans'), action: tr('Apply'), onAction: applyLoan),
            loans.when(
              loading: () => const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator())),
              error: (e, _) => AlertStrip(message: '$e', tone: AlertTone.error),
              data: (rows) => rows.isEmpty
                  ? EmptyView(title: tr('No loans yet'), icon: Iconsax.money_send)
                  : Column(children: [
                      for (final (i, l) in rows.indexed)
                        Padding(padding: const EdgeInsets.only(bottom: 8), child: _LoanCard(row: l, onChanged: refresh).animateIn(i)),
                    ]),
            ),
          ],
        ]),
      ),
    );
  }
}

// ── Salary privacy ─────────────────────────────────────────────────────────

/// "Salary figures are hidden — Show" or "… shown — Hide".
class SalaryPrivacyStrip extends ConsumerWidget {
  const SalaryPrivacyStrip({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final revealed = ref.watch(salaryRevealedProvider);
    return revealed
        ? AlertStrip(
            icon: Iconsax.unlock,
            tone: AlertTone.success,
            message: tr('Salary figures are shown for a few minutes.'),
            action: TextButton(onPressed: () => ref.read(salaryRevealProvider.notifier).hide(), child: Text(tr('Hide'))),
          )
        : AlertStrip(
            icon: Iconsax.lock,
            message: tr('Salary figures are hidden. Show them with your PIN or app password.'),
            action: TextButton(key: const Key('salary-show'), onPressed: () => openRevealSheet(context, ref), child: Text(tr('Show'))),
          );
  }
}

Future<bool> openRevealSheet(BuildContext context, WidgetRef ref) async {
  final ok = await showActionSheet<bool>(context, title: ref.read(trProvider)('Show salary figures'), builder: (_) => const _RevealSheet());
  return ok == true;
}

class _RevealSheet extends ConsumerStatefulWidget {
  const _RevealSheet();

  @override
  ConsumerState<_RevealSheet> createState() => _RevealSheetState();
}

class _RevealSheetState extends ConsumerState<_RevealSheet> with SheetSubmit {
  final _secretText = TextEditingController();
  bool? _usePassword;

  @override
  void dispose() {
    _secretText.dispose();
    super.dispose();
  }

  void _submit(bool password) {
    final tr = ref.read(trProvider);
    final v = _secretText.text.trim();
    if (v.isEmpty) return fail(tr(password ? 'Enter your app password' : 'Enter your PIN'));
    submitWith(
      () => ref.read(salaryRevealProvider.notifier).reveal(pin: password ? null : v, password: password ? v : null),
      successMessage: tr('Salary figures shown'),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final privacy = ref.watch(salaryPrivacyProvider);
    final hasPin = privacy.value?.flag('hasPin') ?? false;
    final password = _usePassword ?? !hasPin;
    final minutes = privacy.value?.number('revealMinutes')?.round() ?? 10;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('${tr('Your salary, net pay and borrowing limit stay hidden until you confirm it is you. They show for')} $minutes ${tr('minutes')}.',
          style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
      const SizedBox(height: 14),
      if (privacy.isLoading) const LinearProgressIndicator(),
      TextField(
        key: const Key('reveal-secret'),
        controller: _secretText,
        obscureText: true,
        keyboardType: password ? TextInputType.visiblePassword : TextInputType.number,
        inputFormatters: password ? null : [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(6)],
        decoration: InputDecoration(labelText: tr(password ? 'App password' : 'PIN'), prefixIcon: const Icon(Iconsax.lock, size: 18)),
      ),
      if (hasPin)
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton(
            onPressed: () => setState(() {
              _usePassword = !password;
              _secretText.clear();
            }),
            child: Text(tr(password ? 'Use my PIN instead' : 'Use my app password instead')),
          ),
        ),
      const SizedBox(height: 12),
      submitArea(tr('Show'), () => _submit(password)),
    ]);
  }
}

// ── Advances ───────────────────────────────────────────────────────────────

class _AdvanceCard extends ConsumerWidget {
  const _AdvanceCard({required this.row, required this.onChanged});
  final Json row;
  final Future<void> Function() onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final status = row.str('status');
    final amount = row.number('approvedAmount') ?? row.number('requestedAmount');
    final owed = row.number('outstanding') ?? 0;
    final n = row.number('numberOfInstallments')?.round() ?? row.number('preferredRecoveryPeriods')?.round() ?? 1;
    final detail = owed > 0 && const {'DISBURSED', 'PARTIALLY_RECOVERED'}.contains(status)
        ? '${tr('Outstanding')} ${fmtMoney(owed)}'
        : '${tr('Repay over')} ${tr(termText(n))}';
    return TileCard(
      icon: Iconsax.money_recive,
      iconColor: selfPayStatusColor(status),
      title: '${fmtMoney(amount)} · ${row.str('reference') ?? ''}',
      subtitle: '$detail · ${fmtDate(row.date('createdAt'), lang: tr.lang)}',
      trailing: Tag(tr(advanceStatusLabel(status)), color: selfPayStatusColor(status)),
      onTap: () async {
        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => AdvanceDetailScreen(advanceId: row.str('id') ?? '', initial: row)));
        await onChanged();
      },
    );
  }
}

class AdvanceDetailScreen extends ConsumerWidget {
  const AdvanceDetailScreen({super.key, required this.advanceId, this.initial});
  final String advanceId;
  final Json? initial;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(advanceDetailProvider(advanceId));
    final row = value.value ?? initial;
    return Scaffold(
      appBar: AppBar(title: Text(row?.str('reference') ?? tr('Salary advance'))),
      body: row == null
          ? value.when(
              loading: () => const Center(child: CircularProgressIndicator()),
              error: (e, _) => ErrorView(message: '$e', onRetry: () => ref.invalidate(advanceDetailProvider(advanceId))),
              data: (_) => const SizedBox.shrink(),
            )
          : RefreshIndicator(onRefresh: () => ref.refresh(advanceDetailProvider(advanceId).future), child: _AdvanceBody(row: row)),
    );
  }
}

class _AdvanceBody extends ConsumerWidget {
  const _AdvanceBody({required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final lang = tr.lang;
    final s = ref.watch(sessionProvider);
    final revealed = ref.watch(salaryRevealedProvider);
    final status = row.str('status');
    final id = row.str('id') ?? '';
    final muted = TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant);
    final n = row.number('numberOfInstallments')?.round() ?? 1;
    final approvals = row.list('approvals');
    final recoveries = row.list('recoveries');
    final submitted = row['currentSalarySnapshot'] != null || row['maxEligibleSnapshot'] != null || row.str('submittedAt') != null;

    Future<void> refresh() async {
      ref.invalidate(advanceDetailProvider(id));
      ref.invalidate(myAdvancesProvider);
    }

    Future<void> submit() async {
      try {
        await ref.read(apiProvider).post('/advances/$id/submit', {});
        if (context.mounted) showMessage(context, tr('Advance request sent'));
        await refresh();
      } catch (e) {
        if (context.mounted) showMessage(context, '$e', error: true);
      }
    }

    Future<void> cancel() async {
      final done = await openFuelForm(
        context, ref,
        title: 'Cancel this request',
        intro: tr('The request is withdrawn and nothing is paid out.'),
        fields: const [],
        submitLabel: 'Cancel request',
        successMessage: 'Request cancelled',
        danger: true,
        onSubmit: (_) => ref.read(apiProvider).post('/advances/$id/cancel', {}),
      );
      if (done) await refresh();
    }

    return ListView(physics: const AlwaysScrollableScrollPhysics(), padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
      SectionCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Expanded(child: Text(fmtMoney(row.number('approvedAmount') ?? row.number('requestedAmount')), style: headingStyle(24))),
            Tag(tr(advanceStatusLabel(status)), color: selfPayStatusColor(status)),
          ]),
          const SizedBox(height: 6),
          Text('${row.str('reference') ?? ''} · ${fmtDate(row.date('createdAt'), lang: lang)}', style: muted),
          if (row.str('reason') != null) ...[const SizedBox(height: 8), Text(row.str('reason')!)],
        ]),
      ).animateIn(0),
      const SizedBox(height: 12),
      InfoGrid(children: [
        InfoTile(label: tr('Requested'), value: fmtMoney(row.number('requestedAmount'))),
        InfoTile(label: tr('Approved'), value: row.number('approvedAmount') == null ? '—' : fmtMoney(row.number('approvedAmount'))),
        InfoTile(label: tr('Fee'), value: fmtMoney(row.number('adminFee'))),
        InfoTile(label: tr('You receive'), value: fmtMoney(row.number('netDisbursed'))),
        InfoTile(label: tr('Each instalment'), value: '${fmtMoney(row.number('installment'))} × $n'),
        InfoTile(label: tr('Repayment'), value: row.str('firstRecoveryPeriod') == null ? '—' : '${fmtPeriod(row.str('firstRecoveryPeriod'))} – ${fmtPeriod(row.str('lastRecoveryPeriod') ?? row.str('firstRecoveryPeriod'))}'),
        InfoTile(label: tr('Repaid'), value: fmtMoney(row.number('recovered'))),
        InfoTile(label: tr('Outstanding'), value: fmtMoney(row.number('outstanding'))),
      ]),
      if (submitted) ...[
        const SizedBox(height: 12),
        SectionCard(
          title: tr('Salary when requested'),
          icon: revealed ? Iconsax.unlock : Iconsax.lock,
          trailing: revealed ? null : TextButton(onPressed: () => openRevealSheet(context, ref), child: Text(tr('Show'))),
          child: InfoGrid(children: [
            InfoTile(label: tr('Current salary'), value: _secret(revealed, row.number('currentSalarySnapshot'))),
            InfoTile(label: tr('Estimated net pay'), value: _secret(revealed, row.number('estimatedNetSnapshot'))),
            InfoTile(label: tr('Most you could borrow'), value: _secret(revealed, row.number('maxEligibleSnapshot'))),
            InfoTile(label: tr('Net pay left'), value: _secret(revealed, row.number('remainingNetSnapshot'))),
          ]),
        ),
      ],
      if (approvals.isNotEmpty) ...[
        const SizedBox(height: 12),
        SectionCard(title: tr('Approvals'), icon: Iconsax.task_square, child: _Approvals(rows: approvals)),
      ],
      if (recoveries.isNotEmpty) ...[
        const SizedBox(height: 12),
        SectionCard(
          title: tr('Repayments'),
          icon: Iconsax.receipt_2,
          child: Column(children: [
            for (final r in recoveries)
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text(fmtPeriod(r.str('period'))),
                subtitle: Text('${tr('Balance after')} ${fmtMoney(r.number('balanceAfter'))}${r.str('source') == 'MANUAL' ? ' · ${tr('manual')}' : ''}'),
                trailing: Text(fmtMoney(r.number('amount')), style: const TextStyle(fontWeight: FontWeight.w800)),
              ),
          ]),
        ),
      ],
      const SizedBox(height: 16),
      if (s.advanceApply && canSubmit(status)) ...[
        FilledButton.icon(icon: const Icon(Iconsax.send_2, size: 18), label: Text(tr('Send for approval')), onPressed: submit),
        const SizedBox(height: 8),
      ],
      if (s.advanceApply && advanceCancellable(status))
        OutlinedButton.icon(
          style: OutlinedButton.styleFrom(foregroundColor: Accents.red),
          icon: const Icon(Iconsax.close_circle, size: 18),
          label: Text(tr('Cancel this request')),
          onPressed: cancel,
        ),
    ]);
  }
}

class _Approvals extends ConsumerWidget {
  const _Approvals({required this.rows});
  final List<Json> rows;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final muted = TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant, fontSize: 12.5);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      for (final a in rows)
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 6),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(tr(stageLabel(a.str('stage'))), style: const TextStyle(fontWeight: FontWeight.w700)),
                if (a.date('decidedAt') != null) Text(fmtDateTime(a.date('decidedAt'), lang: tr.lang), style: muted),
                if (a.str('comment') != null) Text(a.str('comment')!, style: muted),
              ]),
            ),
            Tag(tr(decisionLabel(a.str('decision'))), color: a.str('decision') == null || a.str('decision') == 'PENDING' ? Accents.blue : selfPayStatusColor(a.str('decision'))),
          ]),
        ),
    ]);
  }
}

/// Opens the request-advance sheet; true when a request was sent.
Future<bool> openAdvanceRequestSheet(BuildContext context, WidgetRef ref) async {
  final ok = await showActionSheet<bool>(context, title: ref.read(trProvider)('Request a salary advance'), builder: (_) => const AdvanceRequestSheet());
  return ok == true;
}

class AdvanceRequestSheet extends ConsumerStatefulWidget {
  const AdvanceRequestSheet({super.key});

  @override
  ConsumerState<AdvanceRequestSheet> createState() => _AdvanceRequestSheetState();
}

class _AdvanceRequestSheetState extends ConsumerState<AdvanceRequestSheet> with SheetSubmit {
  final _amount = TextEditingController();
  final _reason = TextEditingController();
  int _months = 1;
  AdvanceQuery _query = (amount: 0, months: 1);
  Timer? _debounce;
  Json? _last;
  String? _draftId;

  @override
  void dispose() {
    _debounce?.cancel();
    _amount.dispose();
    _reason.dispose();
    super.dispose();
  }

  double get _value => double.tryParse(_amount.text.replaceAll(',', '').trim()) ?? 0;

  void _requery({bool now = false}) {
    _debounce?.cancel();
    void run() {
      if (mounted) setState(() => _query = (amount: _value, months: _months));
    }

    if (now) {
      run();
    } else {
      _debounce = Timer(const Duration(milliseconds: 450), run);
    }
  }

  void _submit(Json? preview) {
    final tr = ref.read(trProvider);
    final amount = _value;
    if (amount <= 0) return fail(tr('Enter the amount'));
    if (_reason.text.trim().isEmpty) return fail(tr('Give a reason'));
    final eligibility = preview?.obj('assessment')?.obj('eligibility');
    if (eligibility != null && eligibility['eligible'] == false) {
      return fail('${tr('Not eligible')}: ${eligibility['reasons'] is List ? (eligibility['reasons'] as List).join(' ') : ''}');
    }
    final api = ref.read(apiProvider);
    submitWith(() async {
      // A draft left by a failed send is sent again rather than duplicated.
      _draftId ??= asJson(await api.post('/advances', advanceBody((amount: amount, months: _months), reason: _reason.text.trim()))).str('id');
      await api.post('/advances/$_draftId/submit', {});
      return null;
    }, successMessage: tr('Advance request sent'));
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final preview = ref.watch(advancePreviewProvider(_query));
    if (preview.value != null) _last = preview.value;
    final data = preview.value ?? _last;
    final ctx = data?.obj('context');
    final a = data?.obj('assessment');
    final masked = data?['masked'] == true;
    final terms = termsUpTo(ctx?.obj('policy')?.number('maxRecoveryPeriods') ?? 6);
    if (!terms.contains(_months)) _months = terms.last;
    final eligibility = a?.obj('eligibility');
    final eligible = eligibility?['eligible'] != false;
    final reasons = eligibility?['reasons'] is List ? (eligibility!['reasons'] as List).join(' ') : '';
    final muted = TextStyle(fontSize: 12.5, color: Theme.of(context).colorScheme.onSurfaceVariant);

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(tr('It is checked against your salary, then sent for approval. It comes off your next salaries.'), style: muted),
      const SizedBox(height: 14),
      TextField(
        key: const Key('advance-amount'),
        controller: _amount,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        decoration: InputDecoration(labelText: '${tr('Amount')} *', suffixText: 'TZS'),
        onChanged: (_) => _requery(),
      ),
      const SizedBox(height: 14),
      Text('${tr('Repay over')} *', style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 8),
      ChoicePills<int>(
        options: terms,
        value: _months,
        label: (m) => tr(termText(m)),
        onChanged: (m) {
          setState(() => _months = m);
          _requery(now: true);
        },
      ),
      Padding(padding: const EdgeInsets.only(top: 6), child: Text(tr('Each instalment is cut from your payroll.'), style: muted)),
      const SizedBox(height: 14),
      // ---- eligibility and limit
      Container(
        key: const Key('advance-preview'),
        padding: const EdgeInsets.all(14),
        decoration: cardDecoration(context),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Expanded(child: Text(tr('Eligibility & limit'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15))),
            if (preview.isLoading) const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)),
          ]),
          const SizedBox(height: 10),
          if (preview.hasError && data == null)
            AlertStrip(message: '${preview.error}', tone: AlertTone.error)
          else if (data != null) ...[
            if (!eligible) ...[AlertStrip(message: '${tr('Not eligible')}: $reasons', tone: AlertTone.warning), const SizedBox(height: 10)],
            InfoGrid(children: [
              InfoTile(label: tr('Most you can borrow'), value: _secret(!masked, a?.number('maxEligible')), icon: Iconsax.wallet_3),
              InfoTile(label: tr('Current salary'), value: _secret(!masked, ctx?.number('basicSalary')), icon: Iconsax.wallet_money),
              InfoTile(label: tr('Existing balance'), value: fmtMoney(ctx?.number('existingOutstanding')), icon: Iconsax.money_recive),
              InfoTile(label: tr('Loan balance'), value: fmtMoney(ctx?.number('outstandingLoans')), icon: Iconsax.money_send),
            ]),
            const SizedBox(height: 8),
            Text(
              ctx?.number('limitPercent') != null
                  ? '${tr('You can request up to')} ${fmtNum(ctx!.number('limitPercent'), decimals: 2)}% ${tr('of your current salary.')}${ctx.obj('employeeLimit') != null ? ' ${tr('HR set this limit for you.')}' : ''}'
                  : tr('Your limit comes from the advance policy.'),
              style: muted,
            ),
            if (masked) ...[
              const SizedBox(height: 10),
              AlertStrip(
                icon: Iconsax.lock,
                message: tr('Salary figures are hidden. Show them with your PIN or app password.'),
                action: TextButton(onPressed: () => openRevealSheet(context, ref), child: Text(tr('Show'))),
              ),
            ],
            if (_query.amount > 0 && a != null) ...[
              const Divider(height: 22),
              if (a['exceedsMax'] == true) ...[
                AlertStrip(message: '${tr('This is more than you can borrow; it will be cut to')} ${masked ? tr('your maximum') : fmtMoney(a.number('maxEligible'))}.'),
                const SizedBox(height: 8),
              ],
              if (a['requiresGceo'] == true) ...[AlertStrip(message: tr('This amount also needs GCEO approval.')), const SizedBox(height: 8)],
              _Line(tr('You receive'), '${fmtMoney(a.number('netDisbursed'))}${(a.number('adminFee') ?? 0) > 0 ? ' (${tr('fee')} ${fmtMoney(a.number('adminFee'))})' : ''}'),
              _Line(tr('Each instalment'), '${fmtMoney(a.number('installment'))} × ${a.number('numberOfInstallments')?.round() ?? _months}'),
              if (a.str('firstRecoveryPeriod') != null) _Line(tr('Repayment'), '${fmtPeriod(a.str('firstRecoveryPeriod'))} – ${fmtPeriod(a.str('lastRecoveryPeriod') ?? a.str('firstRecoveryPeriod'))}'),
              if (!masked && a.number('remainingNet') != null) _Line(tr('Net pay left'), fmtMoney(a.number('remainingNet'))),
              if (a['affordable'] == false) ...[const SizedBox(height: 8), AlertStrip(message: tr('The instalment is more than your salary can cover.'), tone: AlertTone.warning)],
            ],
          ],
        ]),
      ),
      const SizedBox(height: 14),
      TextField(controller: _reason, minLines: 2, maxLines: 5, decoration: InputDecoration(labelText: '${tr('Reason')} *')),
      const SizedBox(height: 14),
      submitArea(tr('Send request'), () => _submit(data)),
    ]);
  }
}

class _Line extends StatelessWidget {
  const _Line(this.label, this.value);
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 3),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(child: Text(label, style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant))),
          const SizedBox(width: 8),
          Flexible(child: Text(value, textAlign: TextAlign.right, style: const TextStyle(fontWeight: FontWeight.w800))),
        ]),
      );
}

// ── Loans ──────────────────────────────────────────────────────────────────

class _LoanCard extends ConsumerWidget {
  const _LoanCard({required this.row, required this.onChanged});
  final Json row;
  final Future<void> Function() onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final status = row.str('status');
    final payable = row.number('totalPayable') ?? row.number('principal') ?? 0;
    final owed = row.number('outstanding') ?? 0;
    final repaying = const {'ACTIVE', 'DISBURSED', 'PARTIALLY_REPAID', 'RESCHEDULED'}.contains(status);
    final n = row.number('numberOfInstallments')?.round() ?? 1;
    return TileCard(
      icon: Iconsax.money_send,
      iconColor: selfPayStatusColor(status),
      title: '${row.obj('loanType')?.str('name') ?? tr('Loan')} · ${fmtMoney(row.number('principal'))}',
      subtitle: '${row.str('reference') ?? ''} · ${fmtMoney(row.number('installment'))} × $n',
      trailing: Tag(tr(loanStatusLabel(status)), color: selfPayStatusColor(status)),
      footer: repaying && payable > 0
          ? Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              ClipRRect(
                borderRadius: BorderRadius.circular(6),
                child: LinearProgressIndicator(value: ((payable - owed) / payable).clamp(0, 1).toDouble(), minHeight: 7, color: Accents.teal, backgroundColor: Accents.teal.withValues(alpha: .15)),
              ),
              const SizedBox(height: 6),
              Text('${tr('Outstanding')} ${fmtMoney(owed)} / ${fmtMoney(payable)}', style: Theme.of(context).textTheme.bodySmall),
            ])
          : null,
      onTap: () async {
        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => LoanDetailScreen(loan: row)));
        await onChanged();
      },
    );
  }
}

class LoanDetailScreen extends ConsumerWidget {
  const LoanDetailScreen({super.key, required this.loan});
  final Json loan;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final lang = tr.lang;
    final id = loan.str('id') ?? '';
    final status = loan.str('status');
    final schedule = ref.watch(loanScheduleProvider(id));
    final muted = TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant);
    final rate = loan.number('interestRate') ?? 0;
    final approvals = loan.list('approvals');
    final guarantors = loan.list('guarantors');

    Future<void> submit() async {
      try {
        await ref.read(apiProvider).post('/loans/$id/submit', {});
        ref.invalidate(myLoansProvider);
        if (context.mounted) {
          showMessage(context, tr('Loan application sent'));
          Navigator.of(context).pop();
        }
      } catch (e) {
        if (context.mounted) showMessage(context, '$e', error: true);
      }
    }

    return Scaffold(
      appBar: AppBar(title: Text(loan.str('reference') ?? tr('Loan'))),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(loanScheduleProvider(id).future),
        child: ListView(physics: const AlwaysScrollableScrollPhysics(), padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
          SectionCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Row(children: [
                Expanded(child: Text(fmtMoney(loan.number('principal')), style: headingStyle(24))),
                Tag(tr(loanStatusLabel(status)), color: selfPayStatusColor(status)),
              ]),
              const SizedBox(height: 6),
              Text('${loan.obj('loanType')?.str('name') ?? tr('Loan')} · ${fmtDate(loan.date('createdAt'), lang: lang)}', style: muted),
              if (loan.str('reason') != null) ...[const SizedBox(height: 8), Text(loan.str('reason')!)],
            ]),
          ).animateIn(0),
          const SizedBox(height: 12),
          InfoGrid(children: [
            InfoTile(label: tr('Interest'), value: rate > 0 ? '${tr(loanMethodLabel(loan.str('type')))} · ${fmtNum(rate, decimals: 2)}%' : tr('Interest free')),
            InfoTile(label: tr('Total interest'), value: fmtMoney(loan.number('totalInterest'))),
            InfoTile(label: tr('Total to repay'), value: fmtMoney(loan.number('totalPayable'))),
            InfoTile(label: tr('Fee'), value: fmtMoney(loan.number('processingFee'))),
            InfoTile(label: tr('Each instalment'), value: '${fmtMoney(loan.number('installment'))} × ${loan.number('numberOfInstallments')?.round() ?? 1}'),
            InfoTile(label: tr('First payment'), value: fmtPeriod(loan.str('startPeriod'))),
            InfoTile(label: tr('Outstanding'), value: fmtMoney(loan.number('outstanding'))),
            InfoTile(label: tr('Repaid'), value: fmtMoney(((loan.number('totalPayable') ?? 0) - (loan.number('outstanding') ?? 0)).clamp(0, double.infinity))),
          ]),
          if (approvals.isNotEmpty) ...[
            const SizedBox(height: 12),
            SectionCard(title: tr('Approvals'), icon: Iconsax.task_square, child: _Approvals(rows: approvals)),
          ],
          if (guarantors.isNotEmpty) ...[
            const SizedBox(height: 12),
            SectionCard(
              title: tr('Guarantors'),
              icon: Iconsax.people,
              child: Column(children: [
                for (final g in guarantors)
                  ListTile(dense: true, contentPadding: EdgeInsets.zero, title: Text(g.str('name') ?? '—'), subtitle: g.str('phone') == null ? null : Text(g.str('phone')!)),
              ]),
            ),
          ],
          const SizedBox(height: 12),
          SectionCard(
            title: tr('Repayment schedule'),
            icon: Iconsax.calendar_1,
            child: schedule.when(
              loading: () => const LinearProgressIndicator(),
              error: (e, _) => AlertStrip(message: '$e', tone: AlertTone.error),
              data: (rows) => rows.isEmpty
                  ? Text(tr('The schedule is made when the loan is paid out.'), style: muted)
                  : Column(children: [
                      for (final r in rows)
                        ListTile(
                          dense: true,
                          contentPadding: EdgeInsets.zero,
                          title: Text('${r.number('sequence')?.round() ?? ''}. ${fmtPeriod(r.str('period'))}'),
                          subtitle: Text('${tr('Paid')} ${fmtMoney(r.number('paidAmount'))} · ${tr('Balance after')} ${fmtMoney(r.number('closingBalance'))}'),
                          trailing: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.end, children: [
                            Text(fmtMoney(r.number('totalDue')), style: const TextStyle(fontWeight: FontWeight.w800)),
                            Text(tr(scheduleStatusLabel(r.str('status'))), style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: selfPayStatusColor(r.str('status') == 'PENDING' ? null : r.str('status')))),
                          ]),
                        ),
                    ]),
            ),
          ),
          if (ref.watch(sessionProvider).loansOn && canSubmit(status)) ...[
            const SizedBox(height: 16),
            FilledButton.icon(icon: const Icon(Iconsax.send_2, size: 18), label: Text(tr('Send for approval')), onPressed: submit),
          ],
        ]),
      ),
    );
  }
}

/// Opens the loan application sheet; true when an application was sent.
Future<bool> openLoanRequestSheet(BuildContext context, WidgetRef ref) async {
  final ok = await showActionSheet<bool>(context, title: ref.read(trProvider)('Apply for a loan'), builder: (_) => const LoanRequestSheet());
  return ok == true;
}

class LoanRequestSheet extends ConsumerStatefulWidget {
  const LoanRequestSheet({super.key});

  @override
  ConsumerState<LoanRequestSheet> createState() => _LoanRequestSheetState();
}

class _LoanRequestSheetState extends ConsumerState<LoanRequestSheet> with SheetSubmit {
  final _amount = TextEditingController();
  final _reason = TextEditingController();
  final _guarantorName = TextEditingController();
  final _guarantorPhone = TextEditingController();
  String? _typeId;
  int _months = 6;
  LoanQuery? _query;
  Timer? _debounce;
  Json? _last;
  String? _draftId;

  @override
  void dispose() {
    _debounce?.cancel();
    for (final c in [_amount, _reason, _guarantorName, _guarantorPhone]) {
      c.dispose();
    }
    super.dispose();
  }

  double get _value => double.tryParse(_amount.text.replaceAll(',', '').trim()) ?? 0;

  void _requery({bool now = false}) {
    _debounce?.cancel();
    void run() {
      if (!mounted) return;
      setState(() => _query = _value > 0 ? (principal: _value, months: _months, typeId: _typeId) : null);
    }

    if (now) {
      run();
    } else {
      _debounce = Timer(const Duration(milliseconds: 450), run);
    }
  }

  void _submit(List<Json> types) {
    final tr = ref.read(trProvider);
    final type = types.where((t) => t.str('id') == _typeId).firstOrNull;
    final principal = _value;
    if (types.isNotEmpty && type == null) return fail(tr('Choose the type of loan'));
    if (principal <= 0) return fail(tr('Enter the amount'));
    final max = type?.number('maxPrincipal');
    if (max != null && max > 0 && principal > max) return fail('${tr('The most for this loan is')} ${fmtMoney(max)}');
    if (_reason.text.trim().isEmpty) return fail(tr('Give a reason'));
    final needsGuarantor = type?.flag('requiresGuarantor') ?? false;
    if (needsGuarantor && _guarantorName.text.trim().isEmpty) return fail(tr('This loan needs a guarantor'));
    final api = ref.read(apiProvider);
    submitWith(() async {
      _draftId ??= asJson(await api.post('/loans', {
        'principal': principal,
        'numberOfInstallments': _months,
        'loanTypeId': ?_typeId,
        'reason': _reason.text.trim(),
        if (_guarantorName.text.trim().isNotEmpty)
          'guarantors': [
            {'type': 'EXTERNAL', 'name': _guarantorName.text.trim(), if (_guarantorPhone.text.trim().isNotEmpty) 'phone': _guarantorPhone.text.trim()},
          ],
      })).str('id');
      await api.post('/loans/$_draftId/submit', {});
      return null;
    }, successMessage: tr('Loan application sent'));
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final typesValue = ref.watch(selfLoanTypesProvider);
    final types = typesValue.value ?? const <Json>[];
    final type = types.where((t) => t.str('id') == _typeId).firstOrNull;
    final terms = termsUpTo(type?.number('maxInstallments'));
    if (!terms.contains(_months)) _months = terms.where((t) => t <= 6).lastOrNull ?? terms.first;
    final quote = _query == null ? null : ref.watch(loanQuoteProvider(_query!));
    if (quote?.value != null) _last = quote!.value;
    final q = _query == null ? null : (quote?.value ?? _last);
    final muted = TextStyle(fontSize: 12.5, color: Theme.of(context).colorScheme.onSurfaceVariant);
    final schedule = q?.list('rows') ?? const <Json>[];

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(tr('HR and Finance approve it. Repayments come off your salary each month.'), style: muted),
      const SizedBox(height: 14),
      typesValue.when(
        loading: () => const LinearProgressIndicator(),
        error: (e, _) => AlertStrip(message: '$e', tone: AlertTone.error),
        data: (rows) => rows.isEmpty
            ? const SizedBox.shrink()
            : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Text('${tr('Type of loan')} *', style: const TextStyle(fontWeight: FontWeight.w700)),
                const SizedBox(height: 8),
                ChoicePills<String>(
                  options: rows.map((t) => t.str('id') ?? '').toList(),
                  value: _typeId,
                  label: (id) => rows.firstWhere((t) => t.str('id') == id).str('name') ?? '',
                  onChanged: (v) {
                    setState(() => _typeId = v);
                    _requery(now: true);
                  },
                ),
                if (type != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text(
                      [
                        (type.number('defaultInterestRate') ?? 0) > 0 ? '${tr(loanMethodLabel(type.str('interestMethod')))} ${fmtNum(type.number('defaultInterestRate'), decimals: 2)}%' : tr('Interest free'),
                        if ((type.number('maxPrincipal') ?? 0) > 0) '${tr('up to')} ${fmtMoney(type.number('maxPrincipal'))}',
                        if (type.flag('requiresGuarantor')) tr('needs a guarantor'),
                      ].join(' · '),
                      style: muted,
                    ),
                  ),
                const SizedBox(height: 14),
              ]),
      ),
      TextField(
        key: const Key('loan-amount'),
        controller: _amount,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        decoration: InputDecoration(labelText: '${tr('Amount')} *', suffixText: 'TZS'),
        onChanged: (_) => _requery(),
      ),
      const SizedBox(height: 14),
      Text('${tr('Repay over')} *', style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 8),
      ChoicePills<int>(
        options: terms,
        value: _months,
        label: (m) => tr(termText(m)),
        onChanged: (m) {
          setState(() => _months = m);
          _requery(now: true);
        },
      ),
      const SizedBox(height: 14),
      Container(
        padding: const EdgeInsets.all(14),
        decoration: cardDecoration(context),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Expanded(child: Text(tr('Repayments'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15))),
            if (quote?.isLoading ?? false) const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)),
          ]),
          const SizedBox(height: 8),
          if (q == null)
            Text(tr("Enter an amount to see each month's repayment."), style: muted)
          else ...[
            _Line(tr('Each instalment'), '${fmtMoney(q.number('installment'))} × ${schedule.isEmpty ? _months : schedule.length}'),
            _Line(tr('Total interest'), fmtMoney(q.number('totalInterest'))),
            _Line(tr('Total to repay'), fmtMoney(q.number('totalPayable'))),
            _Line(tr('You receive'), fmtMoney(q.number('netDisbursed'))),
            if (schedule.isNotEmpty) _Line(tr('Repayment'), '${fmtPeriod(schedule.first.str('period'))} – ${fmtPeriod(schedule.last.str('period'))}'),
          ],
        ]),
      ),
      const SizedBox(height: 14),
      TextField(controller: _reason, minLines: 2, maxLines: 5, decoration: InputDecoration(labelText: '${tr('Reason')} *')),
      if (type?.flag('requiresGuarantor') ?? false) ...[
        const SizedBox(height: 14),
        TextField(controller: _guarantorName, decoration: InputDecoration(labelText: '${tr('Guarantor name')} *')),
        const SizedBox(height: 10),
        TextField(controller: _guarantorPhone, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: tr('Guarantor phone'))),
      ],
      const SizedBox(height: 14),
      submitArea(tr('Apply'), () => _submit(types)),
    ]);
  }
}
