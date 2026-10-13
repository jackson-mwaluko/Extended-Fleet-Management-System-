import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/sync.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../common/sync_status.dart';
import 'issue_detail_screen.dart';
import 'issues_data.dart';
import 'report_issue_screen.dart';

enum _Scope { mine, assigned, team }

/// Issues: what I reported (with status), and for the responsible team the
/// queue they work. Reporting a new issue is one tap away.
class IssuesTab extends ConsumerStatefulWidget {
  const IssuesTab({super.key});

  @override
  ConsumerState<IssuesTab> createState() => _IssuesTabState();
}

class _IssuesTabState extends ConsumerState<IssuesTab> {
  _Scope _scope = _Scope.mine;
  String _status = 'OPEN';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final manager = issueManagerRoles.contains(session.role);
    final value = switch (_scope) {
      _Scope.mine => ref.watch(myIssuesProvider),
      _Scope.assigned => ref.watch(teamIssuesProvider('assigned')),
      _Scope.team => ref.watch(teamIssuesProvider('team')),
    };
    Future<void> refresh() => switch (_scope) {
          _Scope.mine => ref.refresh(myIssuesProvider.future),
          _Scope.assigned => ref.refresh(teamIssuesProvider('assigned').future),
          _Scope.team => ref.refresh(teamIssuesProvider('team').future),
        }.then((_) {});

    return Scaffold(
      appBar: AppBar(title: Text(tr('Issues')), actions: const [AlertsBell()]),
      floatingActionButton: Padding(
        padding: const EdgeInsets.only(bottom: 84),
        child: FloatingActionButton.extended(
          onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ReportIssueScreen())),
          icon: const Icon(Iconsax.add),
          label: Text(tr('Report issue')),
        ),
      ),
      body: AsyncBody<List<Json>>(
        value: value,
        skeletonHeader: false,
        onRefresh: refresh,
        builder: (rows) {
          bool open(Json r) => !closedIssueStatuses.contains(r.str('status'));
          final counts = {
            'OPEN': rows.where(open).length,
            'CRITICAL': rows.where((r) => open(r) && r.str('severity') == 'CRITICAL').length,
            'DONE': rows.where((r) => !open(r)).length,
            'ALL': rows.length,
          };
          final visible = rows.where((r) => switch (_status) {
                'OPEN' => open(r),
                'CRITICAL' => open(r) && r.str('severity') == 'CRITICAL',
                'DONE' => !open(r),
                _ => true,
              }).toList();
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 170), children: [
            if (manager) ...[
              SegmentedButton<_Scope>(
                segments: [
                  ButtonSegment(value: _Scope.mine, label: Text(tr('Mine')), icon: const Icon(Iconsax.user, size: 18)),
                  ButtonSegment(value: _Scope.assigned, label: Text(tr('Assigned')), icon: const Icon(Iconsax.user_tick, size: 18)),
                  ButtonSegment(value: _Scope.team, label: Text(tr('Team')), icon: const Icon(Iconsax.people, size: 18)),
                ],
                selected: {_scope},
                showSelectedIcon: false,
                onSelectionChanged: (s) => setState(() => _scope = s.first),
              ),
              const SizedBox(height: 14),
            ],
            KpiGrid(children: [
              KpiTile(label: tr('Open'), value: counts['OPEN'], icon: Iconsax.message_question, color: Accents.blue, onTap: () => setState(() => _status = 'OPEN')),
              KpiTile(label: tr('Critical'), value: counts['CRITICAL'], icon: Iconsax.danger, color: Accents.red, onTap: () => setState(() => _status = 'CRITICAL')),
            ]),
            const SizedBox(height: 14),
            FilterPills<String>(
              options: const ['OPEN', 'CRITICAL', 'DONE', 'ALL'],
              value: _status,
              counts: counts,
              label: (k) => tr(switch (k) { 'OPEN' => 'Open', 'CRITICAL' => 'Critical', 'DONE' => 'Resolved', _ => 'All' }),
              onChanged: (k) => setState(() => _status = k),
            ),
            const SizedBox(height: 12),
            if (_scope == _Scope.mine) ..._queued(ref, tr),
            if (visible.isEmpty)
              EmptyView(
                title: _scope == _Scope.mine ? tr('No issues here') : tr('Nothing in this queue'),
                subtitle: _scope == _Scope.mine ? tr('Tap Report issue to tell the right team about a problem.') : null,
                icon: Iconsax.message_question,
              ),
            for (final r in visible) Padding(padding: const EdgeInsets.only(bottom: 10), child: IssueCard(issue: r, showReporter: _scope != _Scope.mine).animateIn(i++)),
          ]);
        },
      ),
    );
  }

  /// Reports saved on the phone that have not reached the server yet.
  List<Widget> _queued(WidgetRef ref, Tr tr) {
    final sync = ref.watch(syncProvider);
    return [
      ListenableBuilder(
        listenable: sync,
        builder: (context, _) => Column(children: [
          for (final e in sync.entries.where((e) => e.kind == 'issue'))
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: TileCard(
                icon: Iconsax.cloud_change,
                iconColor: Accents.amber,
                title: e.label,
                subtitle: e.lastError ?? tr('Saved on phone — will send when online'),
                trailing: Tag(tr('Waiting'), color: Accents.amber),
                onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const OutboxScreen())),
              ),
            ),
        ]),
      ),
    ];
  }
}

class IssueCard extends ConsumerWidget {
  const IssueCard({super.key, required this.issue, this.showReporter = false});
  final Json issue;
  final bool showReporter;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final area = issueAreas.where((a) => a.code == issue.str('serviceArea')).firstOrNull;
    final sla = issue.date('slaResolveBy');
    final late = sla != null && sla.isBefore(DateTime.now()) && !closedIssueStatuses.contains(issue.str('status'));
    final comments = issue.obj('_count')?.number('comments');
    return TileCard(
      icon: area?.icon ?? Iconsax.message_question,
      iconColor: statusColor(context, issue.str('severity')),
      title: '${issue.str('reportNumber') ?? ''} · ${issue.str('categoryLabel') ?? tr.code(issue.str('serviceArea'))}',
      subtitle: issue.str('description'),
      trailing: StatusChip(issue.str('status')),
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => IssueDetailScreen(issueId: issue.str('id')!))),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        if (issue.str('severity') != null) Tag(tr.code(issue.str('severity')), color: statusColor(context, issue.str('severity')), icon: Iconsax.danger),
        Tag(fmtAgo(issue.date('createdAt')), color: Accents.slate, icon: Iconsax.clock),
        if (late) Tag(tr('Overdue'), color: Accents.red, icon: Iconsax.timer_1),
        if ((comments ?? 0) > 0) Tag('${comments!.round()}', color: Accents.blue, icon: Iconsax.message_text),
        if (showReporter && issue.obj('reporter')?.str('firstName') != null)
          Tag('${issue.obj('reporter')!.str('firstName')} ${issue.obj('reporter')!.str('lastName') ?? ''}', color: Accents.slate, icon: Iconsax.user),
      ]),
    );
  }
}
