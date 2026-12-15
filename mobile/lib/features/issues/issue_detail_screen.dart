import '../sheq/case_fleet_panel.dart';
import '../sheq/incident_report.dart';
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
import 'issues_data.dart';

/// One issue: what was reported, where it is in the workflow, the full
/// timeline, comments, and — for the responsible team — take / status moves.
class IssueDetailScreen extends ConsumerWidget {
  const IssueDetailScreen({super.key, required this.issueId});
  final String issueId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Issue'))),
      body: AsyncBody<Json>(
        value: ref.watch(issueDetailProvider(issueId)),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(issueDetailProvider(issueId).future).then((_) {}),
        builder: (issue) => _IssueBody(issue: issue),
      ),
    );
  }
}

class _IssueBody extends ConsumerWidget {
  const _IssueBody({required this.issue});
  final Json issue;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final scheme = Theme.of(context).colorScheme;
    final status = issue.str('status') ?? '';
    final workflow = issue.obj('workflow');
    final stages = workflow?.list('stages') ?? const <Json>[];
    final timeline = [...(workflow?.list('timeline') ?? const <Json>[])]..sort((a, b) => (b.date('at') ?? DateTime(2000)).compareTo(a.date('at') ?? DateTime(2000)));
    final canManage = issue.flag('canManage') || issueManagerRoles.contains(session.role);
    final reporter = issue.obj('reporter');
    final assignee = issue.obj('assignedTo');
    var i = 0;

    return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
      SectionCard(
        title: '${issue.str('reportNumber') ?? ''} · ${tr.code(issue.str('serviceArea'))}',
        icon: Iconsax.message_question,
        trailing: StatusChip(status),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (issue.str('categoryLabel') != null) Text(issue.str('categoryLabel')!, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
          const SizedBox(height: 6),
          Text(issue.str('description') ?? '', style: const TextStyle(fontSize: 15)),
          const SizedBox(height: 12),
          Wrap(spacing: 6, runSpacing: 6, children: [
            if (issue.str('severity') != null) Tag(tr.code(issue.str('severity')), color: statusColor(context, issue.str('severity')), icon: Iconsax.danger),
            if (issue.str('location') != null) Tag(issue.str('location')!, color: Accents.slate, icon: Iconsax.location),
            Tag(fmtDateTime(issue.date('createdAt'), lang: tr.lang), color: Accents.slate, icon: Iconsax.calendar_1),
            if (issue.date('slaResolveBy') != null) Tag('SLA ${fmtDateTime(issue.date('slaResolveBy'), lang: tr.lang)}', color: Accents.amber, icon: Iconsax.timer_1),
            if (reporter?.str('name') != null) Tag(reporter!.str('name')!, color: Accents.blue, icon: Iconsax.user),
            if (assignee != null) Tag('→ ${[assignee.str('firstName'), assignee.str('lastName')].whereType<String>().join(' ')}', color: Accents.teal, icon: Iconsax.user_tick),
            if (workflow?.str('currentDepartment') != null) Tag(tr.code(workflow!.str('currentDepartment')), color: Accents.violet, icon: Iconsax.people),
          ]),
        ]),
      ).animateIn(i++),
      if (stages.isNotEmpty) ...[
        SectionHeader(tr('Progress')),
        SectionCard(
          child: Column(children: [
            for (var s = 0; s < stages.length; s++) _StageRow(stage: stages[s], last: s == stages.length - 1),
          ]),
        ).animateIn(i++),
      ],
      // Truck hold, job card and SHEQ test & release for cases about a truck.
      if (issue.str('relatedVehicleId') != null && (sheqFleetRoles.contains(session.role) || issue['dispatchHold'] == true || issue.list('workshopJobs').isNotEmpty)) ...[
        const SizedBox(height: 12),
        CaseFleetPanel(issue: issue).animateIn(i++),
      ],
      // SHEQ: the incident report (PDF / Word) for an accident or reported issue.
      if (session.incidentReports && issue.str('id') != null) ...[
        const SizedBox(height: 12),
        IncidentReportsCard(reportId: issue.str('id')!).animateIn(i++),
      ],
      if (canManage && !const {'TRANSFERRED', 'CANCELLED'}.contains(status)) ...[
        SectionHeader(tr('Update this issue')),
        _TeamActions(issue: issue).animateIn(i++),
      ],
      SectionHeader(tr('Comments & updates'), count: timeline.length),
      _CommentBox(issueId: issue.str('id')!, canInternal: canManage).animateIn(i++),
      const SizedBox(height: 12),
      if (timeline.isEmpty) EmptyView(title: tr('No updates yet'), icon: Iconsax.message_text),
      for (final t in timeline)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: t.flag('isInternal') ? Accents.amber.withValues(alpha: .08) : scheme.surface,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: scheme.outlineVariant.withValues(alpha: .45)),
            ),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Icon(_timelineIcon(t.str('type')), size: 18, color: scheme.primary),
              const SizedBox(width: 10),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(t.str('title') ?? tr.code(t.str('type')), style: const TextStyle(fontWeight: FontWeight.w800)),
                  if (t.str('detail') != null) ...[const SizedBox(height: 2), Text(t.str('detail')!)],
                  const SizedBox(height: 4),
                  Text(
                    [t.obj('actor')?.str('name'), fmtDateTime(t.date('at'), lang: tr.lang), if (t.flag('isInternal')) tr('Internal')].whereType<String>().join(' · '),
                    style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
                  ),
                ]),
              ),
            ]),
          ),
        ).animateIn(i++),
    ]);
  }
}

IconData _timelineIcon(String? type) => switch (type) {
      'COMMENT' => Iconsax.message_text,
      'STATUS' => Iconsax.arrow_right_1,
      'WORKSHOP' || 'WORKSHOP_STATUS' => Iconsax.setting_2,
      _ => Iconsax.document_text,
    };

class _StageRow extends ConsumerWidget {
  const _StageRow({required this.stage, required this.last});
  final Json stage;
  final bool last;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final state = stage.str('state');
    final color = switch (state) { 'COMPLETE' => Accents.green, 'CURRENT' => scheme.primary, 'SKIPPED' => scheme.outlineVariant, _ => scheme.outline };
    return IntrinsicHeight(
      child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        SizedBox(
          width: 28,
          child: Column(children: [
            Container(
              width: 22,
              height: 22,
              decoration: BoxDecoration(shape: BoxShape.circle, color: state == 'COMPLETE' ? color : Colors.transparent, border: Border.all(color: color, width: 2)),
              child: state == 'COMPLETE' ? const Icon(Icons.check, size: 13, color: Colors.white) : null,
            ),
            if (!last) Expanded(child: Container(width: 2, color: state == 'COMPLETE' ? color : scheme.outlineVariant)),
          ]),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Padding(
            padding: const EdgeInsets.only(bottom: 14),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(stage.str('label') ?? tr.code(stage.str('key')), style: TextStyle(fontWeight: state == 'CURRENT' ? FontWeight.w800 : FontWeight.w600)),
              if (stage.date('at') != null || stage.str('note') != null)
                Text(
                  [if (stage.date('at') != null) fmtDateTime(stage.date('at'), lang: tr.lang), stage.str('note')].whereType<String>().join(' · '),
                  style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
                ),
            ]),
          ),
        ),
      ]),
    );
  }
}

/// Take, move status, reply to the reporter. Online only: the server checks
/// the current status, so a queued move could easily be stale.
class _TeamActions extends ConsumerStatefulWidget {
  const _TeamActions({required this.issue});
  final Json issue;

  @override
  ConsumerState<_TeamActions> createState() => _TeamActionsState();
}

class _TeamActionsState extends ConsumerState<_TeamActions> {
  bool _busy = false;

  Future<void> _run(Future<void> Function() action, String done) async {
    setState(() => _busy = true);
    try {
      await action();
      ref.invalidate(issueDetailProvider(widget.issue.str('id')!));
      ref.invalidate(teamIssuesProvider('assigned'));
      ref.invalidate(teamIssuesProvider('team'));
      if (mounted) showMessage(context, done);
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final api = ref.read(apiProvider);
    final id = widget.issue.str('id')!;
    final status = widget.issue.str('status') ?? '';
    // The server only lets SHEQ and senior managers change status (TM/OM get 403).
    final next = issueTransitionRoles.contains(session.role) ? (issueNext[status] ?? const <String>[]) : const <String>[];
    final mine = widget.issue.str('assignedToId') == session.user?.str('id');
    final ops = issueOpsRoles.contains(session.role);

    if (_busy) return const SectionCard(child: Center(child: Padding(padding: EdgeInsets.all(12), child: CircularProgressIndicator())));
    return SectionCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (ops && !mine && !closedIssueStatuses.contains(status)) ...[
          FilledButton.tonalIcon(
            onPressed: () => _run(() => api.post('/sheq/reports/$id/take'), tr('You now own this issue')),
            icon: const Icon(Iconsax.user_add),
            label: Text(tr('Take ownership')),
          ),
          const SizedBox(height: 10),
        ],
        if (next.isNotEmpty) ...[
          Text(tr('Move to'), style: const TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final s in next)
              ActionChip(
                avatar: Icon(s == 'RESOLVED' || s == 'CLOSED' ? Iconsax.tick_circle : (s == 'REJECTED' ? Iconsax.close_circle : Iconsax.arrow_right_1), size: 16, color: statusColor(context, s)),
                label: Text(tr.code(s)),
                onPressed: () async {
                  String? reason;
                  if (issueReasonRequired.contains(s) || s == 'RESOLVED') {
                    reason = await askText(context, title: s == 'RESOLVED' ? tr('What was done?') : tr('Reason'), confirm: tr.code(s));
                    if (reason == null || (issueReasonRequired.contains(s) && reason.trim().isEmpty)) return;
                  }
                  await _run(() => api.patch('/sheq/reports/$id/transition', {'toStatus': s, if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim()}), '${tr.code(s)} ✓');
                },
              ),
          ]),
        ],
        if (ops) ...[
          const SizedBox(height: 12),
          OutlinedButton.icon(
            onPressed: () async {
              final text = await askText(context, title: tr('Reply to the reporter'), confirm: tr('Send'));
              if (text == null || text.trim().isEmpty) return;
              await _run(
                () => api.post('/sheq/reports/$id/respond', {
                  'body': text.trim(),
                  'audience': 'REPORTER',
                  'type': status == 'SUBMITTED' ? 'ACKNOWLEDGEMENT' : 'PUBLIC_RESPONSE',
                }),
                tr('Reply sent'),
              );
            },
            icon: const Icon(Iconsax.message_add_1),
            label: Text(tr('Reply to the reporter')),
          ),
        ],
      ]),
    );
  }
}

/// Comments are queued when offline, like every other note.
class _CommentBox extends ConsumerStatefulWidget {
  const _CommentBox({required this.issueId, required this.canInternal});
  final String issueId;
  final bool canInternal;

  @override
  ConsumerState<_CommentBox> createState() => _CommentBoxState();
}

class _CommentBoxState extends ConsumerState<_CommentBox> {
  final _text = TextEditingController();
  bool _internal = false;
  bool _sending = false;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final tr = ref.read(trProvider);
    if (_text.text.trim().isEmpty) return;
    setState(() => _sending = true);
    try {
      final result = await ref.read(syncProvider).submit(
            path: '/sheq/reports/${widget.issueId}/comments',
            body: {'body': _text.text.trim(), 'isInternal': _internal},
            label: '${tr('Comment')} · ${_text.text.trim().length > 30 ? '${_text.text.trim().substring(0, 30)}…' : _text.text.trim()}',
            kind: 'issue-comment',
            refId: widget.issueId,
          );
      _text.clear();
      ref.invalidate(issueDetailProvider(widget.issueId));
      if (mounted) showMessage(context, result == SubmitResult.queued ? tr('Saved on phone — will send when online') : tr('Comment added'));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      TextField(
        controller: _text,
        minLines: 1,
        maxLines: 4,
        textCapitalization: TextCapitalization.sentences,
        decoration: InputDecoration(
          hintText: tr('Write a comment…'),
          suffixIcon: _sending
              ? const Padding(padding: EdgeInsets.all(14), child: SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)))
              : IconButton(onPressed: _send, icon: const Icon(Iconsax.send_1)),
        ),
      ),
      if (widget.canInternal)
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          dense: true,
          value: _internal,
          onChanged: (v) => setState(() => _internal = v),
          title: Text(tr('Internal note (hidden from the reporter)')),
        ),
    ]);
  }
}
