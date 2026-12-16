import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../core/resource.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import 'workshop_data.dart';
import 'workshop_breakdown.dart';
import '../common/sync_status.dart';

/// Workshop overview (GET /workshop/analytics).
class WorkshopOverviewTab extends ConsumerWidget {
  const WorkshopOverviewTab({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    void jobs({String stage = 'ALL', WorkshopJobAlert? alert}) => Navigator.of(context).push(
      MaterialPageRoute(builder: (_) => WorkshopJobsTab(initialStage: stage, alert: alert)),
    );
    return Scaffold(
      body: AsyncBody<Json>(
        immersive: true,
        value: ref.watch(workshopAnalyticsProvider),
        resource: workshopAnalyticsResource,
        provider: workshopAnalyticsProvider,
        onRefresh: () => ref.refresh(workshopAnalyticsProvider.future).then((_) {}),
        builder: (data) {
          final k = data.obj('kpis') ?? const {};
          final alerts = data.obj('alerts') ?? const {};
          final maintenance = data.obj('maintenance') ?? const {};
          final byStatus = data.list('byStatus');
          final maxCount = byStatus.fold<num>(1, (m, r) => (r.number('count') ?? 0) > m ? r.number('count')! : m);
          final topVehicles = data.list('topVehiclesByCost');
          var i = 0;
          return AuroraListView(children: [
            GreetingHero(
              page: tr('Workshop'),
              actions: const [AlertsBell(onHero: true)],
              bottom: Wrap(spacing: 8, runSpacing: 8, children: [
                HeroStat(icon: Iconsax.setting_2, text: '${fmtNum(k.number('openJobs'), decimals: 0)} ${tr('open jobs')}'),
                HeroStat(icon: Iconsax.timer_1, text: 'MTTR ${fmtNum(k.number('mttrHours'))} h'),
                HeroStat(icon: Iconsax.wallet_money, text: '${fmtMoneyCompact(k.number('costThisMonth'))} ${tr('this month')}'),
              ]),
            ),
            const SizedBox(height: 14),
            KpiGrid(children: [
              KpiTile(label: tr('Safety critical'), value: alerts.number('safetyCriticalOpen'), icon: Iconsax.danger, color: Accents.red, onTap: () => jobs(alert: WorkshopJobAlert.critical)),
              KpiTile(label: tr('Grounded trucks'), value: alerts.number('grounded'), icon: Iconsax.truck_remove, color: Accents.red, onTap: () => jobs(alert: WorkshopJobAlert.grounded)),
              KpiTile(label: tr('Waiting for parts'), value: alerts.number('waitingParts'), icon: Iconsax.box_time, color: Accents.amber, onTap: () => jobs(stage: 'WAITING_FOR_PARTS')),
              KpiTile(label: tr('Awaiting release'), value: alerts.number('awaitingRelease'), icon: Iconsax.tick_square, color: Accents.green, onTap: () => jobs(alert: WorkshopJobAlert.release)),
              KpiTile(label: tr('Service overdue'), value: maintenance.number('overdue'), icon: Iconsax.calendar_remove, color: Accents.violet),
              KpiTile(label: tr('Service due soon'), value: maintenance.number('dueSoon') ?? maintenance.number('due'), icon: Iconsax.calendar_1, color: Accents.teal),
            ]),
            if (byStatus.isNotEmpty) ...[
              SectionHeader(tr('Jobs by stage')),
              SectionCard(
                child: Column(children: [
                  for (final r in byStatus)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 5),
                      child: Row(children: [
                        SizedBox(width: 130, child: Text(tr.code(r.str('status')), style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13))),
                        Expanded(
                          child: ClipRRect(
                            borderRadius: BorderRadius.circular(6),
                            child: TweenAnimationBuilder<double>(
                              tween: Tween(begin: 0, end: (r.number('count') ?? 0) / maxCount),
                              duration: const Duration(milliseconds: 800),
                              curve: Curves.easeOutCubic,
                              builder: (_, v, _) => LinearProgressIndicator(value: v.toDouble(), minHeight: 9, color: statusColor(context, r.str('status')), backgroundColor: statusColor(context, r.str('status')).withValues(alpha: .1)),
                            ),
                          ),
                        ),
                        SizedBox(width: 34, child: Text('${r.number('count')?.round() ?? 0}', textAlign: TextAlign.end, style: const TextStyle(fontWeight: FontWeight.w800))),
                      ]),
                    ),
                ]),
              ).animateIn(i++),
            ],
            if (topVehicles.isNotEmpty) ...[
              SectionHeader(tr('Highest repair cost')),
              for (final v in topVehicles.take(5))
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: TileCard(
                    icon: Iconsax.truck,
                    iconColor: Accents.amber,
                    title: v.str('registrationNumber') ?? v.obj('vehicle')?.str('registrationNumber') ?? '—',
                    subtitle: v.number('jobs') == null ? null : '${v.number('jobs')!.round()} ${tr('jobs')}',
                    trailing: Text(fmtMoneyCompact(v.number('totalCost') ?? v.number('cost')), style: const TextStyle(fontWeight: FontWeight.w900)),
                  ).animateIn(i++),
                ),
            ],
          ]);
        },
      ),
    );
  }
}

enum WorkshopJobAlert { critical, grounded, release }

/// Job cards (GET /workshop/queue) filtered by stage, plus reports waiting
/// to become jobs.
class WorkshopJobsTab extends ConsumerStatefulWidget {
  const WorkshopJobsTab({super.key, this.initialStage = 'ALL', this.alert});
  final String initialStage;
  final WorkshopJobAlert? alert;

  @override
  ConsumerState<WorkshopJobsTab> createState() => _WorkshopJobsTabState();
}

class _WorkshopJobsTabState extends ConsumerState<WorkshopJobsTab> {
  late String _stage = widget.initialStage;
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final alert = widget.alert;
    final canReport = breakdownRoles.contains(ref.watch(sessionProvider).role);
    return Scaffold(
      appBar: AppBar(title: Text(tr(switch (alert) {
        WorkshopJobAlert.critical => 'Safety critical',
        WorkshopJobAlert.grounded => 'Grounded trucks',
        WorkshopJobAlert.release => 'Awaiting release',
        null => 'Job cards',
      }))),
      floatingActionButton: canReport
          ? FloatingActionButton.extended(
              onPressed: () => showActionSheet<void>(context, title: tr('Report a breakdown'), builder: (_) => const BreakdownSheet()),
              icon: const Icon(Iconsax.danger),
              label: Text(tr('Breakdown')),
            )
          : null,
      body: AsyncBody<Json>(
        value: ref.watch(workshopQueueProvider),
        resource: workshopQueueResource,
        provider: workshopQueueProvider,
        skeletonHeader: false,
        onRefresh: () => ref.refresh(workshopQueueProvider.future).then((_) {}),
        builder: (queue) {
          final jobs = queue.list('jobs').where((job) => switch (alert) {
            WorkshopJobAlert.critical => job.flag('safetyCritical') && job.str('status') != 'RELEASED',
            WorkshopJobAlert.grounded => job.str('operationalImpact') == 'GROUNDED' && job.str('status') != 'RELEASED',
            WorkshopJobAlert.release => const {'COMPLETED', 'TESTING'}.contains(job.str('status')),
            null => true,
          }).toList();
          final pending = alert == null ? queue.list('pending') : const <Json>[];
          final counts = <String, int>{'ALL': jobs.length};
          for (final j in jobs) {
            counts[j.str('status') ?? ''] = (counts[j.str('status') ?? ''] ?? 0) + 1;
          }
          final stages = ['ALL', ...jobStages.where((stage) => counts.containsKey(stage) || stage == _stage)];
          final q = _query.toLowerCase();
          final visible = jobs.where((j) {
            if (_stage != 'ALL' && j.str('status') != _stage) return false;
            if (q.isEmpty) return true;
            return [j.str('jobNumber'), j.obj('vehicle')?.str('registrationNumber'), j.str('description'), j.str('defect')].whereType<String>().any((s) => s.toLowerCase().contains(q));
          }).toList()
            ..sort((a, b) {
              if (a.flag('safetyCritical') != b.flag('safetyCritical')) return a.flag('safetyCritical') ? -1 : 1;
              return (b.date('updatedAt') ?? DateTime(2000)).compareTo(a.date('updatedAt') ?? DateTime(2000));
            });
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
            SearchField(hint: tr('Search job, truck, defect…'), onChanged: (v) => setState(() => _query = v.trim())),
            const SizedBox(height: 12),
            FilterPills<String>(options: stages, value: stages.contains(_stage) ? _stage : 'ALL', counts: counts, label: (s) => s == 'ALL' ? tr('All') : tr.code(s), onChanged: (s) => setState(() => _stage = s)),
            if (pending.isNotEmpty && _stage == 'ALL') ...[
              SectionHeader(tr('Reports waiting for a job card'), count: pending.length),
              for (final p in pending)
                Padding(padding: const EdgeInsets.only(bottom: 8), child: _PendingReportCard(item: p).animateIn(i++)),
              SectionHeader(tr('Job cards'), count: visible.length),
            ] else
              const SizedBox(height: 14),
            if (visible.isEmpty) EmptyView(title: tr('No job cards'), icon: Iconsax.setting_2),
            for (final j in visible) Padding(padding: const EdgeInsets.only(bottom: 10), child: JobCard(job: j).animateIn(i++)),
          ]);
        },
      ),
    );
  }
}

class _PendingReportCard extends ConsumerWidget {
  const _PendingReportCard({required this.item});
  final Json item;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final report = item.obj('report') ?? const {};
    return TileCard(
      icon: Iconsax.message_question,
      iconColor: Accents.violet,
      title: '${report.str('reportNumber') ?? ''} · ${item.obj('vehicle')?.str('registrationNumber') ?? ''}',
      subtitle: report.str('description') ?? report.str('categoryLabel'),
      trailing: report.str('severity') == null ? null : Tag(tr.code(report.str('severity')), color: statusColor(context, report.str('severity'))),
      footer: DecisionButtons(
        approveLabel: tr('Create job card'),
        onApprove: () async {
          await ref.read(apiProvider).post('/workshop/from-report/${item.str('reportId') ?? report.str('id')}', {});
          unawaited(reloadAfterChange(ref, workshopQueueResource, workshopQueueProvider));
        },
      ),
    );
  }
}

class JobCard extends ConsumerWidget {
  const JobCard({super.key, required this.job});
  final Json job;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final stageIdx = jobStages.indexOf(job.str('status') ?? '');
    final progress = stageIdx < 0 ? 0.0 : (stageIdx + 1) / jobStages.length;
    final impact = job.str('operationalImpact');
    return TileCard(
      icon: Iconsax.setting_2,
      iconColor: job.flag('safetyCritical') ? Accents.red : Accents.amber,
      title: '${job.str('jobNumber') ?? ''} · ${job.obj('vehicle')?.str('registrationNumber') ?? ''}',
      subtitle: job.str('defect') ?? job.str('description'),
      trailing: StatusChip(job.str('status')),
      onTap: () => showActionSheet<void>(context, title: job.str('jobNumber') ?? tr('Job card'), builder: (_) => _JobSheet(job: job)),
      footer: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Wrap(spacing: 6, runSpacing: 6, children: [
          if (job.flag('safetyCritical')) Tag(tr('Safety critical'), color: Accents.red, icon: Iconsax.danger),
          if (impact != null && impact != 'INFORMATIONAL') Tag(tr.code(impact), color: impact == 'GROUNDED' || impact == 'TRIP_BLOCKER' ? Accents.red : Accents.amber, icon: Iconsax.truck),
          if ((job.number('totalCost') ?? 0) > 0) Tag(fmtMoneyCompact(job.number('totalCost'), job.str('currency')), color: Accents.slate, icon: Iconsax.wallet_money),
          Tag(fmtAgo(job.date('updatedAt') ?? job.date('createdAt')), color: Accents.slate, icon: Iconsax.clock),
          if (job.date('expectedReadyAt') != null)
            Tag('${tr('ETA')} ${fmtDate(job.date('expectedReadyAt'))}',
                color: job.str('status') != 'RELEASED' && job.date('expectedReadyAt')!.isBefore(DateTime.now()) ? Accents.red : Accents.teal, icon: Iconsax.calendar_1),
        ]),
        const SizedBox(height: 10),
        ClipRRect(
          borderRadius: BorderRadius.circular(6),
          child: TweenAnimationBuilder<double>(
            tween: Tween(begin: 0, end: progress),
            duration: const Duration(milliseconds: 800),
            builder: (_, v, _) => LinearProgressIndicator(value: v, minHeight: 6, color: statusColor(context, job.str('status')), backgroundColor: Theme.of(context).colorScheme.surfaceContainerHighest),
          ),
        ),
      ]),
    );
  }
}

class _JobSheet extends ConsumerStatefulWidget {
  const _JobSheet({required this.job});
  final Json job;

  @override
  ConsumerState<_JobSheet> createState() => _JobSheetState();
}

class _JobSheetState extends ConsumerState<_JobSheet> {
  final _note = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() call, String done) async {
    setState(() => _busy = true);
    try {
      await call();
      unawaited(reloadAfterChange(ref, workshopQueueResource, workshopQueueProvider));
      unawaited(reloadAfterChange(ref, workshopAnalyticsResource, workshopAnalyticsProvider));
      if (mounted) {
        Navigator.of(context).pop();
        showMessage(context, done);
      }
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _move(String status) {
    final tr = ref.read(trProvider);
    return _run(
      () => ref.read(apiProvider).patch('/workshop/jobs/${widget.job.str('id')}/advance', {
        'toStatus': status,
        if (_note.text.trim().isNotEmpty) 'reason': _note.text.trim(),
      }),
      status == 'COMPLETED' ? tr('Sent to SHEQ for testing') : '${tr.code(status)} ✓',
    );
  }


  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final job = widget.job;
    final status = job.str('status') ?? '';
    final next = jobNext[status] ?? const [];
    final role = ref.watch(sessionProvider).role;
    final canManage = const {'SUPER_ADMIN', 'ICT_ADMIN', 'DEPARTMENT_MANAGER', 'WORKSHOP_MANAGER', 'GENERAL_MANAGER'}.contains(role);
    final awaitingSheq = awaitingSheqStatuses.contains(status);
    final rework = (job.number('reworkCount') ?? 0).toInt();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [StatusChip(status), const Spacer(), Text(job.obj('vehicle')?.str('registrationNumber') ?? '', style: const TextStyle(fontWeight: FontWeight.w800))]),
      const SizedBox(height: 12),
      if (job.str('description') != null) Text(job.str('description')!, style: const TextStyle(fontSize: 15)),
      if (job.str('diagnosis') != null) ...[const SizedBox(height: 8), InfoTile(label: tr('Diagnosis'), value: job.str('diagnosis')!, icon: Iconsax.search_status)],
      const SizedBox(height: 10),
      Row(children: [
        Expanded(child: InfoTile(label: tr('Labour'), value: fmtMoneyCompact(job.number('labourCost'), job.str('currency')))),
        const SizedBox(width: 8),
        Expanded(child: InfoTile(label: tr('Parts'), value: fmtMoneyCompact(job.number('partsCost'), job.str('currency')))),
      ]),
      if (job.str('sheqReturnReason') != null && !awaitingSheq && status != 'RELEASED') ...[
        const SizedBox(height: 10),
        AlertStrip(tone: AlertTone.warning, icon: Iconsax.refresh, message: '${tr('Sent back by SHEQ')}${rework > 0 ? ' ($rework)' : ''}: ${job.str('sheqReturnReason')}'),
      ],
      if (status == 'RELEASED') ...[
        const SizedBox(height: 10),
        AlertStrip(tone: AlertTone.success, icon: Iconsax.tick_circle, message: tr('Tested by SHEQ and released to Fleet. This job card is closed.')),
      ],
      if (awaitingSheq) ...[
        const SizedBox(height: 10),
        AlertStrip(tone: AlertTone.info, icon: Iconsax.shield_tick, message: tr('Repair done — SHEQ tests and releases it from SHEQ → Workshop releases.')),
      ],
      if (canManage && next.isNotEmpty) ...[
        const SizedBox(height: 14),
        TextField(controller: _note, minLines: 1, maxLines: 3, decoration: InputDecoration(labelText: tr('Note (optional)'))),
        const SizedBox(height: 14),
        if (_busy)
          const Center(child: CircularProgressIndicator())
        else
          for (var n = 0; n < next.length; n++) ...[
            if (n == 0)
              FilledButton.icon(
                style: next[n] == 'COMPLETED' ? FilledButton.styleFrom(backgroundColor: Accents.green) : null,
                onPressed: () => _move(next[n]),
                icon: Icon(next[n] == 'COMPLETED' ? Iconsax.shield_tick : Iconsax.arrow_right_1),
                label: Text(next[n] == 'COMPLETED' ? tr('Repair done — send to SHEQ') : '${tr('Move to')} ${tr.code(next[n])}'),
              )
            else
              OutlinedButton(onPressed: () => _move(next[n]), child: Text(next[n] == 'COMPLETED' ? tr('Repair done — send to SHEQ') : tr.code(next[n]))),
            const SizedBox(height: 8),
          ],
      ] else if (!canManage && !awaitingSheq) ...[
        const SizedBox(height: 12),
        Text(tr('View only — workshop managers move job cards.'), style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
      ],
    ]);
  }
}

/// Parts requests from drivers and truck issues waiting for triage.
class WorkshopRequestsTab extends ConsumerWidget {
  const WorkshopRequestsTab({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final requests = ref.watch(stockRequestsProvider);
    final issues = ref.watch(vehicleIssuesProvider);
    final requisitions = ref.watch(storeRequisitionsProvider);
    final canDecide = session.can('fleet.workshop.job.manage');
    var i = 0;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Requests'))),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(vehicleIssuesProvider);
          ref.invalidate(storeRequisitionsProvider);
          await ref.refresh(stockRequestsProvider.future).then((_) {});
        },
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
          SectionHeader(tr('Truck issues reported'), count: issues.value?.length),
          ...issues.when(
            loading: () => [const LinearProgressIndicator()],
            error: (e, _) => [AlertStrip(message: e.toString(), tone: AlertTone.error)],
            data: (rows) => rows.isEmpty
                ? [EmptyView(title: tr('No new truck issues'), icon: Iconsax.truck_tick)]
                : [
                    for (final r in rows)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 10),
                        child: TileCard(
                          icon: Iconsax.danger,
                          iconColor: statusColor(context, r.str('severity')),
                          title: r.str('title') ?? '',
                          subtitle: r.str('description'),
                          trailing: Tag(tr.code(r.str('severity')), color: statusColor(context, r.str('severity'))),
                          footer: canDecide
                              ? DecisionButtons(
                                  approveLabel: tr('Convert to job card'),
                                  onApprove: () async {
                                    await ref.read(apiProvider).post('/fleet/workshop/issues/${r.str('id')}/convert', {});
                                    ref.invalidate(vehicleIssuesProvider);
                                    unawaited(reloadAfterChange(ref, workshopQueueResource, workshopQueueProvider));
                                  },
                                )
                              : null,
                        ).animateIn(i++),
                      ),
                  ],
          ),
          if ((requisitions.value ?? const []).isNotEmpty) ...[
            SectionHeader(tr('Stores requisitions to approve'), count: requisitions.value!.length),
            for (final r in requisitions.value!)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: TileCard(
                  icon: r.str('purpose') == 'PPE' ? Iconsax.shield_tick : Iconsax.box_1,
                  iconColor: r.str('priority') == 'URGENT' ? Accents.red : Accents.teal,
                  title: '${r.str('number') ?? ''} · ${tr.code(r.str('purpose'))}',
                  subtitle: [
                    r.obj('job')?.str('jobNumber'),
                    r.obj('vehicle')?.str('registrationNumber'),
                    r.str('recipientName'),
                    r.str('department'),
                    r.list('lines').map((l) => '${l.obj('item')?.str('name') ?? ''} × ${l.number('quantity') ?? ''}').join(', '),
                    r.str('requestedByName'),
                  ].whereType<String>().where((s) => s.isNotEmpty).join(' · '),
                  trailing: r.str('priority') == 'URGENT' ? Tag(tr('Urgent'), color: Accents.red) : null,
                  footer: canApproveRequisition(session.role, r) && r.str('requestedById') != session.user?.str('id')
                      ? DecisionButtons(
                          approveLabel: tr('Approve & reserve'),
                          onApprove: () async {
                            await ref.read(apiProvider).post('/workshop/stores/requisitions/${r.str('id')}/approve', {});
                            ref.invalidate(storeRequisitionsProvider);
                          },
                          onReject: (reason) async {
                            await ref.read(apiProvider).post('/workshop/stores/requisitions/${r.str('id')}/reject', {'reason': reason});
                            ref.invalidate(storeRequisitionsProvider);
                          },
                        )
                      : null,
                ),
              ),
          ],
          SectionHeader(tr('Parts & item requests'), count: requests.value?.length),
          ...requests.when(
            loading: () => [const LinearProgressIndicator()],
            error: (e, _) => [AlertStrip(message: e.toString(), tone: AlertTone.error)],
            data: (rows) => rows.isEmpty
                ? [EmptyView(title: tr('No pending requests'), icon: Iconsax.box_tick)]
                : [
                    for (final r in rows)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 10),
                        child: TileCard(
                          icon: Iconsax.box,
                          iconColor: Accents.teal,
                          title: '${r.obj('item')?.str('name') ?? ''} × ${r.number('quantityRequested')?.round() ?? 1}',
                          subtitle: [
                            _driverName(r.obj('driver')),
                            r.str('reason'),
                            '${tr('in stock')}: ${r.obj('item')?.number('quantity')?.round() ?? '—'}',
                          ].whereType<String>().join(' · '),
                          trailing: Text(fmtAgo(r.date('requestedAt') ?? r.date('createdAt'))),
                          footer: canDecide
                              ? DecisionButtons(
                                  approveLabel: tr('Approve & issue'),
                                  onApprove: () async {
                                    final api = ref.read(apiProvider);
                                    final qty = r.number('quantityRequested') ?? 1;
                                    await api.post('/fleet/workshop/stock-requests/${r.str('id')}/decide', {'action': 'APPROVE', 'quantityApproved': qty});
                                    await api.post('/fleet/workshop/stock-requests/${r.str('id')}/decide', {'action': 'FULFIL', 'quantityIssued': qty});
                                    ref.invalidate(stockRequestsProvider);
                                  },
                                  onReject: (reason) async {
                                    await ref.read(apiProvider).post('/fleet/workshop/stock-requests/${r.str('id')}/decide', {'action': 'REJECT', 'note': reason});
                                    ref.invalidate(stockRequestsProvider);
                                  },
                                )
                              : null,
                        ).animateIn(i++),
                      ),
                  ],
          ),
        ]),
      ),
    );
  }
}

String? _driverName(Json? driver) {
  if (driver == null) return null;
  final e = driver.obj('employee');
  if (e != null) return [e.str('firstName'), e.str('lastName')].whereType<String>().join(' ');
  return driver.str('externalName');
}
