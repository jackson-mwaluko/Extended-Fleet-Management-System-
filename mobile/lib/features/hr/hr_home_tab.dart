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
import '../common/sync_status.dart';
import '../leave/leave_data.dart';
import '../shell/role_shell.dart';
import 'hr_data.dart';
import 'hr_people_tab.dart';

/// HR Manager home (GET /hr/dashboard), the phone version of the web HR
/// dashboard: headcount, who is on duty / on leave / absent today, the
/// latest payroll (payroll people only), alerts, leave this month,
/// departments and upcoming events.
class HrHomeTab extends ConsumerWidget {
  const HrHomeTab({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    Future<void> refresh() async {
      ref.invalidate(hrPayrollProvider);
      ref.invalidate(hrExpiringDocumentsProvider);
      ref.invalidate(advanceApprovalsProvider);
      ref.invalidate(leaveApprovalsProvider);
      ref.invalidate(hrDashboardProvider);
      await ref.read(hrDashboardProvider.future);
    }

    return Scaffold(
      body: AsyncBody<Json>(
        immersive: true,
        value: ref.watch(hrDashboardProvider),
        onRefresh: refresh,
        builder: (data) => _HrBody(data: data),
      ),
    );
  }
}

class _HrBody extends ConsumerWidget {
  const _HrBody({required this.data});
  final Json data;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final headcount = data.obj('headcount') ?? {'total': data.number('total') ?? 0, 'drivers': data.obj('drivers')?.number('total') ?? 0, 'staff': 0};
    final today = data.obj('today') ?? const <String, dynamic>{};
    final total = headcount.number('total') ?? 0;
    final change = headcount.number('change');
    final payroll = ref.watch(hrPayrollProvider).value;
    var i = 0;

    String pct(String key) => '${fmtNum(today.number(key) ?? 0, decimals: 1)}% ${tr('of workforce')}';
    void attendance() => showActionSheet<void>(context, title: tr('Attendance today'), builder: (_) => _AttendanceMix(today: today));
    void people() {
      if (RoleShell.hasTab(context, (tab) => tab.label == tr('People'))) {
        RoleShell.goTo(context, tr('People'));
      } else {
        Navigator.of(context).push(MaterialPageRoute(builder: (_) => const HrPeopleTab()));
      }
    }

    return AuroraListView(children: [
      GreetingHero(
        page: tr('HR'),
        actions: const [AlertsBell(onHero: true)],
        stat: total,
        statLabel: tr('Employees'),
        bottom: Wrap(spacing: 8, runSpacing: 8, children: [
          HeroStat(icon: Iconsax.truck, text: '${fmtNum(headcount.number('drivers') ?? 0, decimals: 0)} ${tr('Drivers')}'),
          HeroStat(icon: Iconsax.people, text: '${fmtNum(headcount.number('staff') ?? 0, decimals: 0)} ${tr('Staff')}'),
          if (change != null) HeroStat(icon: change >= 0 ? Iconsax.trend_up : Iconsax.trend_down, text: '${change >= 0 ? '+' : ''}${fmtNum(change, decimals: 1)}% ${tr('vs last month')}'),
        ]),
      ),
      SectionHeader(tr('Today')),
      KpiGrid(children: [
        KpiTile(
          label: tr('Total employees'),
          value: total,
          icon: Iconsax.people,
          color: Accents.violet,
          caption: '${tr('Drivers')} ${fmtNum(headcount.number('drivers') ?? 0, decimals: 0)} · ${tr('Staff')} ${fmtNum(headcount.number('staff') ?? 0, decimals: 0)}',
          onTap: session.hrPeople ? people : null,
        ),
        KpiTile(label: tr('On duty today'), value: today.number('present') ?? 0, icon: Iconsax.user_tick, color: Accents.green, caption: pct('presentPct'), onTap: attendance),
        KpiTile(label: tr('On leave'), value: today.number('onLeave') ?? 0, icon: Iconsax.sun_1, color: Accents.amber, caption: pct('onLeavePct'), onTap: attendance),
        KpiTile(label: tr('Absent'), value: today.number('absent') ?? 0, icon: Iconsax.user_minus, color: Accents.red, caption: pct('absentPct'), onTap: attendance),
      ]),
      SectionHeader(tr('Attendance today')),
      _AttendanceMix(today: today).animateIn(i++),
      if (payroll != null) ...[
        SectionHeader(tr('Payroll')),
        HrPayrollCard(payroll: payroll, summary: data.obj('payroll')?.obj('summary')).animateIn(i++),
      ],
      SectionHeader(tr('Alerts & actions')),
      _HrAlerts(data: data).animateIn(i++),
      SectionHeader(tr('Leave this month')),
      _LeaveSummary(leave: data.obj('leave')).animateIn(i++),
      if (data.list('byDepartment').isNotEmpty) ...[
        SectionHeader(tr('By department')),
        _Departments(rows: data.list('byDepartment')).animateIn(i++),
      ],
      SectionHeader(tr('Upcoming events')),
      _Events(rows: data.list('events')).animateIn(i++),
    ]);
  }
}

class _AttendanceMix extends ConsumerWidget {
  const _AttendanceMix({required this.today});
  final Json today;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final notRecorded = today.number('notRecorded') ?? 0;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      MixBar(
        title: tr('Workforce today'),
        trailing: '${fmtNum(today.number('presentPct') ?? 0, decimals: 1)}% ${tr('present')}',
        parts: [
          MixPart(tr('Present'), today.number('present') ?? 0, Accents.green),
          MixPart(tr('Absent'), today.number('absent') ?? 0, Accents.red),
          MixPart(tr('On leave'), today.number('onLeave') ?? 0, Accents.amber),
          MixPart(tr('Off duty'), today.number('off') ?? 0, Accents.slate),
        ],
      ),
      if (notRecorded > 0)
        Padding(
          padding: const EdgeInsets.only(top: 8, left: 4),
          child: Text('${fmtNum(notRecorded, decimals: 0)} ${tr('not recorded yet today')}', style: TextStyle(fontSize: 12.5, color: Theme.of(context).colorScheme.onSurfaceVariant)),
        ),
    ]);
  }
}

/// The latest payroll: gross against last month, net, headcount, the
/// stage stepper and what is waiting for review (GET /payroll/dashboard).
class HrPayrollCard extends ConsumerWidget {
  const HrPayrollCard({super.key, required this.payroll, this.summary});

  /// The /payroll/dashboard payload.
  final Json payroll;

  /// /hr/dashboard `payroll.summary` (period name and stage), when present.
  final Json? summary;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final ccy = payroll.str('currency') ?? summary?.str('currency') ?? 'TZS';
    final code = payroll.str('period') ?? summary?.str('periodCode');
    // The period's own name when its code is not yyyy-mm (e.g. "Nov 2026 – Drivers").
    final sameRun = summary != null && summary!.str('periodCode') == code;
    final label = periodLabel(code, long: true, fallback: sameRun ? summary!.str('periodName') : null);
    final current = payroll.obj('current') ?? const <String, dynamic>{};
    final previous = payroll.obj('previous');
    final gross = current.number('gross') ?? (sameRun ? summary!.number('gross') : null);
    final before = previous?.number('gross');
    final delta = (gross != null && before != null && before != 0) ? ((gross - before) / before.abs() * 1000).round() / 10 : null;
    final review = payroll.obj('review');
    final stages = sameRun ? ((summary!['stages'] as List?)?.map((e) => '$e').toList() ?? const <String>[]) : const <String>[];
    final stage = sameRun ? (summary!.number('stage') ?? 0).toInt() : 0;
    final paid = sameRun && summary!.flag('paid');

    return SectionCard(
      title: '${tr('Payroll')} · $label',
      icon: Iconsax.wallet_money,
      trailing: payroll.flag('final') || paid ? Tag(tr('Final'), color: Accents.green) : Tag(tr('In progress'), color: Accents.blue),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(tr('Gross pay'), style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: scheme.onSurfaceVariant)),
        const SizedBox(height: 2),
        FittedBox(
          fit: BoxFit.scaleDown,
          alignment: Alignment.centerLeft,
          child: Text(fmtMoney(gross, ccy), style: headingStyle(24, color: scheme.onSurface)),
        ),
        if (delta != null)
          Text(
            '${delta >= 0 ? '▲' : '▼'} ${delta.abs()}% ${tr('vs')} ${periodLabel(payroll.str('previousPeriod'), fallback: tr('last month'))}',
            style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: scheme.onSurfaceVariant),
          ),
        const SizedBox(height: 12),
        InfoGrid(children: [
          InfoTile(label: tr('Net pay'), value: fmtMoneyCompact(current.number('net'), ccy), icon: Iconsax.money_recive),
          InfoTile(label: tr('On payroll'), value: fmtNum(current.number('headcount') ?? 0, decimals: 0), icon: Iconsax.people),
          if (current.number('deductions') != null) InfoTile(label: tr('Deductions'), value: fmtMoneyCompact(current.number('deductions'), ccy), icon: Iconsax.money_send),
          if (current.number('employerCost') != null) InfoTile(label: tr('Employer cost'), value: fmtMoneyCompact(current.number('employerCost'), ccy), icon: Iconsax.building_4),
        ]),
        if (stages.isNotEmpty) ...[const SizedBox(height: 14), _Stepper(stages: stages, stage: stage, paid: paid)],
        if ((review?.number('runs') ?? 0) > 0 || (review?.number('names') ?? 0) > 0) ...[
          const SizedBox(height: 12),
          Wrap(spacing: 8, runSpacing: 8, children: [
            if ((review?.number('runs') ?? 0) > 0) Tag('${fmtNum(review!.number('runs'), decimals: 0)} ${tr('runs to review')}', color: Accents.blue),
            if ((review?.number('names') ?? 0) > 0) Tag('${fmtNum(review!.number('names'), decimals: 0)} ${tr('name discrepancies')}', color: Accents.red),
          ]),
        ],
      ]),
    );
  }
}

class _Stepper extends ConsumerWidget {
  const _Stepper({required this.stages, required this.stage, required this.paid});
  final List<String> stages;
  final int stage;
  final bool paid;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    return Row(children: [
      for (final (i, label) in stages.indexed)
        Expanded(
          child: Column(children: [
            Row(children: [
              Expanded(child: Container(height: 3, color: i == 0 ? Colors.transparent : (paid || i <= stage ? Accents.violet : scheme.outlineVariant))),
              Container(
                width: 24,
                height: 24,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: paid || i < stage ? Accents.violet : scheme.surface,
                  border: Border.all(color: paid || i <= stage ? Accents.violet : scheme.outlineVariant, width: 3),
                ),
                child: paid || i < stage ? const Icon(Icons.check, size: 14, color: Colors.white) : null,
              ),
              Expanded(child: Container(height: 3, color: i == stages.length - 1 ? Colors.transparent : (paid || i < stage ? Accents.violet : scheme.outlineVariant))),
            ]),
            const SizedBox(height: 6),
            Text(tr(label), maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11.5, fontWeight: !paid && i == stage ? FontWeight.w800 : FontWeight.w600)),
          ]),
        ),
    ]);
  }
}

/// Alerts & actions, as on the web: leave to decide, advances waiting,
/// payroll to review and name discrepancies, expiring documents,
/// probation, onboarding and offboarding in progress.
class _HrAlerts extends ConsumerWidget {
  const _HrAlerts({required this.data});
  final Json data;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final payroll = data.obj('payroll');
    final docs = ref.watch(hrExpiringDocumentsProvider).value ?? const <Json>[];
    final expired = docs.where((d) => d.flag('expired')).length;
    final advances = session.advanceReview ? ref.watch(advanceApprovalsProvider).value?.length ?? 0 : 0;
    final probation = data.list('byStatus').where((s) => s.str('status') == 'PROBATION').fold<num>(0, (a, s) => a + (s.number('count') ?? 0));
    final pendingLeave = (data.number('pendingLeave') ?? 0).toInt();
    void approvals() => RoleShell.goTo(context, tr('Approvals'));

    final rows = <(IconData, String, Color, VoidCallback?)>[
      if (session.leaveApprove && pendingLeave > 0) (Iconsax.calendar_1, '$pendingLeave ${tr(pendingLeave == 1 ? 'leave request pending approval' : 'leave requests pending approval')}', Accents.amber, approvals),
      if (advances > 0) (Iconsax.money_send, '$advances ${tr(advances == 1 ? 'salary advance waiting for you' : 'salary advances waiting for you')}', Accents.amber, approvals),
      if ((payroll?.number('awaiting') ?? 0) > 0) (Iconsax.wallet_check, '${fmtNum(payroll!.number('awaiting'), decimals: 0)} ${tr('payroll runs ready for review')}', Accents.blue, null),
      if ((payroll?.number('discrepancies') ?? 0) > 0) (Iconsax.personalcard, '${fmtNum(payroll!.number('discrepancies'), decimals: 0)} ${tr('driver/account name discrepancies')}', Accents.red, null),
      if (docs.isNotEmpty)
        (
          Iconsax.document_text,
          expired > 0 ? '$expired ${tr('documents expired')}, ${docs.length - expired} ${tr('expiring')}' : '${docs.length} ${tr('documents expiring within 30 days')}',
          expired > 0 ? Accents.red : Accents.amber,
          () => showActionSheet<void>(context, title: tr('Expiring documents'), builder: (_) => _ExpiringDocs(docs: docs)),
        ),
      if (probation > 0) (Iconsax.user_search, '${fmtNum(probation, decimals: 0)} ${tr('on probation')}', Accents.blue, null),
      if ((data.number('openOnboarding') ?? 0) > 0) (Iconsax.user_add, '${fmtNum(data.number('openOnboarding'), decimals: 0)} ${tr('onboarding in progress')}', Accents.blue, null),
      if ((data.number('openOffboarding') ?? 0) > 0) (Iconsax.user_remove, '${fmtNum(data.number('openOffboarding'), decimals: 0)} ${tr('offboarding in progress')}', Accents.slate, null),
    ];
    if (rows.isEmpty) return AlertStrip(tone: AlertTone.success, message: tr('All clear. Nothing needs you right now.'));
    return Column(children: [
      for (final (icon, text, color, onTap) in rows)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: TileCard(
            icon: icon,
            iconColor: color,
            title: text,
            trailing: onTap == null ? null : const Icon(Iconsax.arrow_right_3, size: 18),
            onTap: onTap,
          ),
        ),
    ]);
  }
}

class _ExpiringDocs extends ConsumerWidget {
  const _ExpiringDocs({required this.docs});
  final List<Json> docs;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      for (final d in docs.take(30))
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: Icon(Iconsax.document_text, color: d.flag('expired') ? Accents.red : Accents.amber),
          title: Text(d.str('title') ?? tr.code(d.str('type'))),
          subtitle: Text(employeeName(d.obj('employee'))),
          trailing: Text(fmtDate(d.date('expiresAt'), lang: tr.lang), style: TextStyle(fontWeight: FontWeight.w700, color: d.flag('expired') ? Accents.red : null)),
        ),
    ]);
  }
}

class _LeaveSummary extends ConsumerWidget {
  const _LeaveSummary({required this.leave});
  final Json? leave;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final rows = leave?.list('byType') ?? const <Json>[];
    final month = periodLabel(leave?.str('month'), long: true, fallback: tr('This month'));
    final total = rows.fold<num>(0, (a, r) => a + (r.number('count') ?? 0));
    return SectionCard(
      title: month,
      icon: Iconsax.sun_1,
      trailing: total > 0 ? Tag('${fmtNum(total, decimals: 0)} ${tr('in total')}', color: Accents.violet) : null,
      child: rows.isEmpty
          ? Text(tr('No leave this month.'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant))
          : Column(children: [
              for (final r in rows)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 5),
                  child: Row(children: [
                    Container(width: 10, height: 10, decoration: BoxDecoration(shape: BoxShape.circle, color: AppTheme.parseHex(r.str('colorHex')) ?? Accents.violet)),
                    const SizedBox(width: 10),
                    Expanded(child: Text(r.str('name') ?? tr('Leave'), style: const TextStyle(fontWeight: FontWeight.w600))),
                    Text(fmtNum(r.number('count') ?? 0, decimals: 0), style: const TextStyle(fontWeight: FontWeight.w800)),
                  ]),
                ),
            ]),
    );
  }
}

class _Departments extends ConsumerWidget {
  const _Departments({required this.rows});
  final List<Json> rows;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final scheme = Theme.of(context).colorScheme;
    final max = rows.fold<num>(1, (m, r) => (r.number('count') ?? 0) > m ? r.number('count')! : m);
    return SectionCard(
      child: Column(children: [
        for (final r in rows)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 5),
            child: Row(children: [
              SizedBox(width: 120, child: Text(r.str('name') ?? '—', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w600))),
              const SizedBox(width: 8),
              Expanded(
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(4),
                  child: LinearProgressIndicator(
                    value: (r.number('count') ?? 0) / max,
                    minHeight: 8,
                    color: Accents.violet,
                    backgroundColor: scheme.surfaceContainerHighest,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              SizedBox(width: 36, child: Text(fmtNum(r.number('count') ?? 0, decimals: 0), textAlign: TextAlign.right, style: const TextStyle(fontWeight: FontWeight.w800))),
            ]),
          ),
      ]),
    );
  }
}

class _Events extends ConsumerWidget {
  const _Events({required this.rows});
  final List<Json> rows;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    if (rows.isEmpty) return EmptyView(title: tr('Nothing coming up in the next weeks.'), icon: Iconsax.calendar_tick);
    return Column(children: [
      for (final e in rows.take(6))
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: TileCard(
            icon: switch (e.str('kind')) { 'holiday' => Iconsax.sun_1, 'payroll' => Iconsax.wallet_money, _ => Iconsax.calendar_1 },
            iconColor: switch (e.str('kind')) { 'holiday' => Accents.teal, 'payroll' => Accents.violet, _ => Accents.amber },
            title: e.str('title') ?? '',
            subtitle: fmtDate(hrDay(e.str('date')), lang: tr.lang),
          ),
        ),
    ]);
  }
}
