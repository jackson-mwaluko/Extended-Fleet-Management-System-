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
import 'fuel_data.dart';
import 'fuel_form.dart';

/// Fuel loss cases: fuel used beyond expected on a trip, kept with the
/// driver, truck, route, litres and money, and taken through review, the
/// driver's explanation, a decision, HR and recovery. A driver sees only
/// their own cases (the server scopes them) and can explain.

String _l(num? v, {int d = 0}) => v == null ? '—' : '${fmtNum(v, decimals: d)} L';

const _views = [('OPEN', 'Open'), ('CONFIRMED', 'Confirmed'), ('READY_FOR_HR', 'Ready for HR'), ('RECOVERING', 'Recovering'), ('RECOVERED', 'Recovered'), ('WAIVED', 'Waived'), ('', 'All')];
const _openStatuses = ['DETECTED', 'UNDER_REVIEW', 'DRIVER_NOTIFIED', 'CONFIRMED', 'READY_FOR_HR', 'RECOVERING'];

class LossCasesScreen extends ConsumerStatefulWidget {
  const LossCasesScreen({super.key, this.initial = 'OPEN', this.asTab = false});
  final String initial;
  final bool asTab;

  @override
  ConsumerState<LossCasesScreen> createState() => _LossCasesScreenState();
}

class _LossCasesScreenState extends ConsumerState<LossCasesScreen> {
  late String _view = widget.initial;
  String _q = '';
  bool _checking = false;

  Future<void> _detect() async {
    final tr = ref.read(trProvider);
    setState(() => _checking = true);
    try {
      final r = asJson(await ref.read(apiProvider).post(FuelApi.detect(), {'days': 30}));
      ref.invalidate(lossCasesProvider);
      if (mounted) {
        showMessage(context, '${tr('Checked')} ${fmtNum(r.number('checked'), decimals: 0)} ${tr('trips')}: ${fmtNum(r.number('OPENED'), decimals: 0)} ${tr('new')}, ${fmtNum(r.number('UPDATED'), decimals: 0)} ${tr('updated')}');
      }
    } catch (e) {
      if (mounted) showMessage(context, '$e', error: true);
    } finally {
      if (mounted) setState(() => _checking = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final s = ref.watch(sessionProvider);
    final res = lossResource(_view);
    return Scaffold(
      appBar: AppBar(
        title: Text(tr(s.isDriver ? 'My fuel loss cases' : 'Loss & recovery')),
        automaticallyImplyLeading: !widget.asTab,
        actions: [
          if (s.fuelHr || s.can('fleet.fuel.loss.decide'))
            IconButton(tooltip: tr('HR recovery schedule'), icon: const Icon(Iconsax.calendar_tick), onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const HrScheduleScreen()))),
          if (s.can('fleet.fuel.loss.open'))
            IconButton(
              tooltip: tr('Check last 30 days'),
              onPressed: _checking ? null : _detect,
              icon: _checking ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.search_status),
            ),
        ],
      ),
      body: AsyncBody<Json>(
        skeletonHeader: false,
        value: ref.watch(lossCasesProvider(_view)),
        resource: res,
        provider: lossCasesProvider(_view),
        onRefresh: () async => ref.invalidate(lossCasesProvider(_view)),
        builder: (d) {
          final counts = {for (final c in d.list('counts')) c.str('status') ?? '': (c.number('count') ?? 0).round()};
          final needle = _q.trim().toLowerCase();
          final rows = d.list('rows').where((r) => needle.isEmpty || '${r.str('number')} ${r.str('tripNumber')} ${r.str('horseReg')} ${r.str('driverName')} ${r.str('routeName')}'.toLowerCase().contains(needle)).toList();
          return ListView(padding: EdgeInsets.fromLTRB(16, 8, 16, widget.asTab ? 120 : 24), children: [
            if (!s.isDriver) ...[SearchField(hint: tr('Case, trip, truck, driver'), onChanged: (v) => setState(() => _q = v)), const SizedBox(height: 10)],
            FilterPills<String>(
              options: _views.map((v) => v.$1).toList(),
              value: _view,
              label: (v) => tr(_views.firstWhere((x) => x.$1 == v).$2),
              counts: {
                'OPEN': _openStatuses.fold(0, (n, k) => n + (counts[k] ?? 0)),
                for (final v in _views.skip(1)) v.$1: v.$1.isEmpty ? counts.values.fold(0, (n, c) => n + c) : (counts[v.$1] ?? 0),
              },
              onChanged: (v) => setState(() => _view = v),
            ),
            const SizedBox(height: 8),
            if (rows.isEmpty) EmptyView(title: tr('No fuel loss cases here'), icon: Iconsax.tick_circle),
            for (final (i, r) in rows.indexed) Padding(padding: const EdgeInsets.only(bottom: 8), child: _CaseCard(row: r).animateIn(i)),
          ]);
        },
      ),
    );
  }
}

class _CaseCard extends ConsumerWidget {
  const _CaseCard({required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final r = row;
    final status = r.str('status');
    return TileCard(
      icon: Iconsax.warning_2,
      iconColor: lossStatusColor(status),
      title: '${r.str('driverName') ?? '—'} · ${r.str('horseReg') ?? ''}',
      subtitle: '${r.str('number') ?? ''} · ${r.str('tripNumber') ?? ''}${r.str('routeName') == null ? '' : ' · ${r.str('routeName')}'}',
      trailing: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.end, children: [
        Text(_l(r.number('excessLitres')), style: const TextStyle(fontWeight: FontWeight.w900, color: Accents.red)),
        Text(fmtMoneyCompact(r.number('excessAmount'), r.str('currency')), style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
      ]),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        Tag(tr(lossStatusLabel[status] ?? tr.code(status)), color: lossStatusColor(status)),
        if (r.number('overRatio') != null) Tag('${fmtNum(r.number('overRatio'), decimals: 2)}×', color: ratioColor(r.number('overRatio')), icon: Iconsax.speedometer),
        if (r.number('balance') != null) Tag('${tr('balance')} ${fmtMoneyCompact(r.number('balance'), r.str('currency'))}', color: Accents.teal),
        if (r.flag('readingMissing')) Tag(tr('Tank reading missing'), color: Accents.amber, icon: Iconsax.info_circle),
      ]),
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => LossCaseScreen(id: r.str('id')!))),
    );
  }
}

/* ── One case ────────────────────────────────────────────────────────────── */

class LossCaseScreen extends ConsumerWidget {
  const LossCaseScreen({super.key, required this.id});
  final String id;

  Future<void> _changed(WidgetRef ref) async {
    ref.invalidate(lossCaseProvider(id));
    ref.invalidate(lossCasesProvider);
    ref.invalidate(fuelOverviewProvider);
  }

  Future<void> _step(BuildContext context, WidgetRef ref, Json c, String action, String label) async {
    final tr = ref.read(trProvider);
    final api = ref.read(apiProvider);
    FuelField note(String l, {bool required = false}) => FuelField('note', l, kind: FuelFieldKind.multiline, required: required);
    FuelField cause(bool required) => FuelField(
          'cause',
          required ? 'Cause' : 'Cause (optional)',
          kind: FuelFieldKind.choice,
          required: required,
          initial: c.str('cause'),
          options: required ? lossCauses.where((x) => x.$1 != 'MECHANICAL' && x.$1 != 'DATA_ERROR').toList() : lossCauses,
        );
    final String cur = c.str('currency') ?? 'TZS';
    late final List<FuelField> fields;
    String? intro;
    Future<Object?> Function(Map<String, dynamic>) submit = (v) => api.post(FuelApi.lossAction(id), {'action': action, ...v});
    switch (action) {
      case 'EXPLAIN':
        intro = tr('Tell the fuel team what happened to the fuel on this trip: a breakdown, waiting with the engine on, a detour, a refill not recorded…');
        fields = [const FuelField('explanation', 'What happened to the fuel?', kind: FuelFieldKind.multiline, required: true)];
      case 'CONFIRM':
        fields = [cause(true), note('Decision note')];
      case 'WAIVE':
        fields = [cause(false), note('Reason', required: true)];
      case 'HR_RETURN':
      case 'WRITE_OFF':
        fields = [note(action == 'WRITE_OFF' ? 'Reason' : 'Why', required: true)];
      case 'TO_WORKSHOP':
        fields = [note('What the fault is')];
      case 'HR_ACCEPT':
        intro = '${c.str('driverName') ?? ''} · ${fmtMoney(c.number('excessAmount'), cur)} ${tr('confirmed')}. ${tr('HR may recover less than the full amount.')}';
        fields = [
          FuelField('recoveryAmount', 'Amount to recover', kind: FuelFieldKind.number, required: true, suffix: cur, initial: c.number('excessAmount')),
          const FuelField('instalments', 'Monthly instalments', kind: FuelFieldKind.number, required: true, initial: 1, help: '1 to 36'),
          FuelField('startPeriod', 'First month (YYYY-MM)', required: true, initial: thisPeriod()),
          note('Note'),
        ];
        submit = (v) => api.post(FuelApi.lossAction(id), {'action': action, ...v, 'instalments': (v['instalments'] as num).round()});
      case 'RECOVERY':
        intro = '${tr('Balance')} ${fmtMoney(c.number('balance'), cur)}';
        final due = [c.number('monthlyAmount') ?? 0, c.number('balance') ?? 0].reduce((a, b) => a < b ? a : b);
        fields = [
          FuelField('amount', 'Amount', kind: FuelFieldKind.number, required: true, suffix: cur, initial: due > 0 ? due : null),
          FuelField('period', 'Month (YYYY-MM)', required: true, initial: thisPeriod()),
          const FuelField('source', 'How', kind: FuelFieldKind.choice, required: true, initial: 'PAYROLL', options: [('PAYROLL', 'Payroll deduction'), ('CASH', 'Paid in cash'), ('MANUAL', 'Other')]),
          const FuelField('reference', 'Reference'),
          note('Note'),
        ];
        submit = (v) => api.post(FuelApi.recoveries(id), v);
      default:
        fields = [note('Note (optional)')];
    }
    final saved = await openFuelForm(
      context,
      ref,
      title: label,
      intro: intro,
      fields: fields,
      submitLabel: action == 'RECOVERY' ? 'Record' : label,
      successMessage: action == 'RECOVERY' ? 'Recovery recorded' : 'Done',
      danger: action == 'WRITE_OFF',
      onSubmit: submit,
    );
    if (saved) await _changed(ref);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final s = ref.watch(sessionProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Fuel loss case'))),
      body: AsyncBody<Json>(
        skeletonHeader: false,
        value: ref.watch(lossCaseProvider(id)),
        onRefresh: () async => ref.invalidate(lossCaseProvider(id)),
        builder: (c) {
          final calc = c.obj('calculation') ?? const {};
          final cur = c.str('currency') ?? 'TZS';
          final status = c.str('status');
          // The server lists only a driver's own cases, so a driver here is the trip's driver.
          final steps = lossSteps(c, s, isTripDriver: s.isDriver);
          final scheme = Theme.of(context).colorScheme;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 32), children: [
            HeroHeader(
              subtitle: '${c.str('number') ?? ''} · ${tr('trip')} ${c.str('tripNumber') ?? ''}',
              title: '${_l(c.number('excessLitres'), d: 1)} · ${fmtMoney(c.number('excessAmount'), cur)}',
              bottom: Wrap(spacing: 8, runSpacing: 8, children: [
                HeroStat(icon: Iconsax.user, text: c.str('driverName') ?? '—'),
                HeroStat(icon: Iconsax.truck, text: [c.str('horseReg'), c.str('trailerReg')].whereType<String>().join(' / ')),
                HeroStat(icon: Iconsax.flag, text: tr(lossStatusLabel[status] ?? tr.code(status))),
              ]),
            ),
            if (c.flag('readingMissing')) ...[
              const SizedBox(height: 10),
              AlertStrip(tone: AlertTone.warning, message: tr('A tank reading at the start or end of the trip is missing, so the tank is taken as ending where it started. Check before confirming.')),
            ],
            if (steps.isNotEmpty) ...[
              const SizedBox(height: 14),
              for (final (action, label, primary) in steps)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: primary
                      ? FilledButton(onPressed: () => _step(context, ref, c, action, tr(label)), child: Text(tr(label)))
                      : OutlinedButton(
                          onPressed: () => _step(context, ref, c, action, tr(label)),
                          style: action == 'WRITE_OFF' ? OutlinedButton.styleFrom(foregroundColor: scheme.error) : null,
                          child: Text(tr(label)),
                        ),
                ),
            ],
            SectionHeader(tr('The trip')),
            InfoGrid(children: [
              InfoTile(label: tr('Route'), value: c.str('routeName') ?? [c.str('origin'), c.str('destination')].whereType<String>().join(' → '), icon: Iconsax.routing),
              InfoTile(label: tr('Operation'), value: tr.code(c.str('operation')), icon: Iconsax.box),
              InfoTile(label: tr('Trip dates'), value: '${fmtDate(c.date('tripStart'), lang: tr.lang)} – ${fmtDate(c.date('tripEnd'), lang: tr.lang)}', icon: Iconsax.calendar_1),
              InfoTile(label: tr('Distance'), value: '${fmtNum(c.number('actualKm') ?? c.number('plannedKm'), decimals: 0)} km · ${c.number('actualKm') != null ? tr.code(c.str('kmSource')) : tr('planned')}', icon: Iconsax.speedometer),
            ]),
            SectionHeader(tr('The fuel')),
            InfoGrid(children: [
              InfoTile(label: tr('Issued'), value: '${_l(c.number('issuedLitres'))} (${tr('allocated')} ${_l(c.number('allocatedLitres'))})', icon: Iconsax.gas_station),
              InfoTile(label: tr('Tank start → end'), value: '${_l(c.number('tankStartLitres'))} → ${_l(c.number('tankEndLitres'))}', icon: Iconsax.drop),
              InfoTile(label: tr('Used'), value: _l(c.number('usedLitres')), icon: Iconsax.chart_2),
              InfoTile(label: tr('Expected'), value: '${_l(c.number('expectedLitres'))} · ${fmtNum(c.number('expectedLPer100'))} L/100km', icon: Iconsax.tick_circle),
              InfoTile(label: tr('Tolerance'), value: '${_l(c.number('toleranceLitres'), d: 1)} · ${fmtNum(calc.number('tolerancePercent'), decimals: 0)}%', icon: Iconsax.shield_tick),
              InfoTile(label: tr('Over-ratio'), value: c.number('overRatio') == null ? '—' : '${fmtNum(c.number('overRatio'), decimals: 2)}× · ${fmtNum(c.number('actualLPer100'))} L/100km', icon: Iconsax.speedometer),
              InfoTile(label: tr('Price'), value: c.number('pricePerLitre') == null ? '—' : '${fmtNum(c.number('pricePerLitre'), decimals: 0)} $cur/L', icon: Iconsax.money_4),
              InfoTile(label: tr('Cause'), value: c.str('cause') == null ? '—' : tr(causeLabel(c.str('cause'))), icon: Iconsax.info_circle),
            ]),
            if (c['recoveryAmount'] != null) ...[
              SectionHeader(tr('Recovery')),
              InfoGrid(children: [
                InfoTile(label: tr('To recover'), value: fmtMoney(c.number('recoveryAmount'), cur), icon: Iconsax.money_recive),
                InfoTile(label: tr('Plan'), value: '${fmtNum(c.number('instalments'), decimals: 0)} × ${fmtMoney(c.number('monthlyAmount'), cur)} ${tr('from')} ${c.str('startPeriod') ?? ''}', icon: Iconsax.calendar_tick),
                InfoTile(label: tr('Recovered'), value: fmtMoney(c.number('recoveredAmount'), cur), icon: Iconsax.tick_circle),
                InfoTile(label: tr('Balance'), value: fmtMoney(c.number('balance'), cur), icon: Iconsax.wallet_money),
              ]),
            ],
            for (final (key, tone, label) in [
              ('driverExplanation', AlertTone.info, 'Driver\'s explanation'),
              ('waiveReason', AlertTone.success, 'Waived'),
              ('writeOffReason', AlertTone.error, 'Written off'),
              ('decisionNote', AlertTone.warning, 'Decision note'),
            ])
              if (c.str(key) != null) ...[const SizedBox(height: 10), AlertStrip(tone: tone, message: '${tr(label)}: ${c.str(key)}')],
            if (c['approvedAt'] != null) ...[const SizedBox(height: 10), AlertStrip(tone: AlertTone.success, message: '${tr('Approved by management on')} ${fmtDate(c.date('approvedAt'), lang: tr.lang)}')],
            if (c.list('transactions').isNotEmpty) ...[
              SectionHeader(tr('Fuel issued on the trip'), count: c.list('transactions').length),
              for (final t in c.list('transactions'))
                ListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Iconsax.gas_station, size: 20),
                  title: Text('${fmtDate(t.date('filledAt'), lang: tr.lang)} · ${t.str('stationName') ?? tr('station not recorded')}'),
                  trailing: Text('${_l(t.number('litres'))} · ${fmtMoneyCompact(t.number('amount'), t.str('currency'))}', style: const TextStyle(fontWeight: FontWeight.w700)),
                ),
            ],
            if (c.list('recoveries').isNotEmpty) ...[
              SectionHeader(tr('Recoveries'), count: c.list('recoveries').length),
              for (final r in c.list('recoveries'))
                ListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Iconsax.money_recive, size: 20),
                  title: Text('${r.str('period') ?? ''} · ${tr.code(r.str('source'))}${r.str('reference') == null ? '' : ' · ${r.str('reference')}'}'),
                  subtitle: r.str('recordedByName') == null ? null : Text(r.str('recordedByName')!),
                  trailing: Text('${fmtMoney(r.number('amount'), cur)}\n${tr('balance')} ${fmtMoneyCompact(r.number('balanceAfter'), cur)}', textAlign: TextAlign.right, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5)),
                ),
            ],
            if (c.list('events').isNotEmpty) ...[
              SectionHeader(tr('History')),
              for (final e in c.list('events'))
                Container(
                  margin: const EdgeInsets.only(bottom: 6),
                  padding: const EdgeInsets.only(left: 12, top: 2, bottom: 2),
                  decoration: BoxDecoration(border: Border(left: BorderSide(color: scheme.outlineVariant, width: 2))),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(
                      '${tr.code(e.str('action'))}${e.str('toStatus') != null && e.str('toStatus') != e.str('fromStatus') ? ' → ${tr(lossStatusLabel[e.str('toStatus')] ?? tr.code(e.str('toStatus')))}' : ''}',
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                    Text(
                      [fmtDateTime(e.date('createdAt'), lang: tr.lang), e.str('userName'), e.str('note')].whereType<String>().join(' · '),
                      style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
                    ),
                  ]),
                ),
            ],
          ]);
        },
      ),
    );
  }
}

/* ── HR schedule ─────────────────────────────────────────────────────────── */

/// The month's deductions per driver: what the HR module will deduct.
class HrScheduleScreen extends ConsumerStatefulWidget {
  const HrScheduleScreen({super.key});

  @override
  ConsumerState<HrScheduleScreen> createState() => _HrScheduleScreenState();
}

class _HrScheduleScreenState extends ConsumerState<HrScheduleScreen> {
  String _period = thisPeriod();

  void _shift(int months) {
    final p = DateTime.parse('$_period-01');
    final n = DateTime(p.year, p.month + months);
    setState(() => _period = '${n.year}-${n.month.toString().padLeft(2, '0')}');
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('HR recovery schedule'))),
      body: AsyncBody<List<Json>>(
        skeletonHeader: false,
        value: ref.watch(hrScheduleProvider(_period)),
        onRefresh: () async => ref.invalidate(hrScheduleProvider(_period)),
        builder: (rows) {
          final byCcy = <String, double>{};
          for (final r in rows) {
            byCcy[r.str('currency') ?? 'TZS'] = (byCcy[r.str('currency') ?? 'TZS'] ?? 0) + (r.number('dueThisMonth') ?? 0);
          }
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 24), children: [
            Row(children: [
              IconButton(onPressed: () => _shift(-1), icon: const Icon(Iconsax.arrow_left_2)),
              Expanded(child: Text(_period, textAlign: TextAlign.center, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 18))),
              IconButton(onPressed: () => _shift(1), icon: const Icon(Iconsax.arrow_right_3)),
            ]),
            Text(
              '${rows.length} ${tr('deductions due')} · ${byCcy.entries.map((e) => fmtMoney(e.value, e.key)).join(' · ')}',
              textAlign: TextAlign.center,
              style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant),
            ),
            const SizedBox(height: 12),
            if (rows.isEmpty) EmptyView(title: tr('Nothing to recover this month'), icon: Iconsax.tick_circle),
            for (final (i, r) in rows.indexed)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: TileCard(
                  icon: Iconsax.user,
                  iconColor: Accents.violet,
                  title: r.str('driverName') ?? '—',
                  subtitle: '${r.str('number') ?? ''} · ${r.str('horseReg') ?? ''} · ${tr('balance')} ${fmtMoney(r.number('balance'), r.str('currency'))}',
                  trailing: Text(fmtMoney(r.number('dueThisMonth'), r.str('currency')), style: const TextStyle(fontWeight: FontWeight.w900)),
                  onTap: r.str('caseId') == null ? null : () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => LossCaseScreen(id: r.str('caseId')!))),
                ).animateIn(i),
              ),
          ]);
        },
      ),
    );
  }
}
