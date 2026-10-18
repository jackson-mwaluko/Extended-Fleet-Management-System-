import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../issues/issues_data.dart';
import 'workshop_releases_screen.dart';

/// SHEQ roles that may block a truck, create its job card and release it after testing.
const sheqFleetRoles = {'SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'GENERAL_MANAGER', 'GCEO'};

const _closedCase = {'RESOLVED', 'CLOSED', 'CANCELLED', 'REJECTED', 'TRANSFERRED', 'DRAFT'};

/// Accident → workshop → SHEQ release, all from the case on mobile:
/// truck hold, job card creation, and test & release / send back.
class CaseFleetPanel extends ConsumerWidget {
  const CaseFleetPanel({super.key, required this.issue});
  final Json issue;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final role = ref.watch(sessionProvider).role;
    final canAct = sheqFleetRoles.contains(role);
    final id = issue.str('id')!;
    final vehicle = issue.obj('fleetContext')?.obj('vehicle');
    final reg = vehicle?.str('registrationNumber') ?? tr('Truck');
    final held = issue['dispatchHold'] == true;
    final status = issue.str('status') ?? '';
    final review = issue.str('workshopReviewStatus');
    final jobs = issue.list('workshopJobs');
    final openJob = jobs.any((j) => j.str('status') != 'RELEASED');
    final canCreateJob = canAct && !openJob && review != 'PENDING_COMPLIANCE' && !_closedCase.contains(status);

    void refresh() => ref.invalidate(issueDetailProvider(id));

    return SectionCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          const Icon(Iconsax.truck, size: 20),
          const SizedBox(width: 8),
          Expanded(child: Text('${tr('Truck & workshop')} · $reg', style: const TextStyle(fontWeight: FontWeight.w800))),
        ]),
        const SizedBox(height: 10),
        if (held)
          AlertStrip(
            tone: AlertTone.error,
            icon: Iconsax.lock,
            message: '${tr('Blocked from new trips')}${issue.str('heldTrailerId') != null ? ' · ${tr('trailer')}' : ''}${issue.str('heldDriverId') != null ? ' · ${tr('driver')}' : ''}${issue.str('dispatchHoldReason') != null ? ' — ${issue.str('dispatchHoldReason')}' : ''}',
          )
        else if (issue['dispatchHoldReleasedAt'] != null)
          AlertStrip(tone: AlertTone.success, icon: Iconsax.unlock, message: '${tr('Truck released for trips')}${issue.str('dispatchHoldReleaseReason') != null ? ' — ${issue.str('dispatchHoldReleaseReason')}' : ''}'),
        if (canAct && (held || !_closedCase.contains(status))) ...[
          const SizedBox(height: 8),
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(foregroundColor: held ? Accents.green : Accents.red),
            onPressed: () => showActionSheet<void>(context, title: held ? tr('Release truck') : tr('Block truck from new trips'), builder: (_) => _HoldSheet(issue: issue, onDone: refresh)),
            icon: Icon(held ? Iconsax.unlock : Iconsax.lock),
            label: Text(held ? tr('Release truck') : tr('Block truck from new trips')),
          ),
        ],
        const SizedBox(height: 12),
        Text(tr('Workshop'), style: TextStyle(fontWeight: FontWeight.w700, color: Theme.of(context).colorScheme.onSurfaceVariant)),
        const SizedBox(height: 6),
        if (jobs.isEmpty && review == null) Text(tr('No job card yet'), style: const TextStyle(fontSize: 13)),
        if (review == 'PENDING_COMPLIANCE') AlertStrip(tone: AlertTone.info, message: tr('Waiting for Compliance to decide insurance or company cost.')),
        for (final j in jobs) _JobRow(job: j, issue: issue, canAct: canAct, onDone: refresh),
        if (canCreateJob) ...[
          const SizedBox(height: 8),
          FilledButton.icon(
            onPressed: () => showActionSheet<void>(context, title: tr('Create workshop job card'), builder: (_) => _JobCardSheet(issue: issue, onDone: refresh)),
            icon: const Icon(Iconsax.setting_2),
            label: Text(review == 'SHEQ_REVIEW' ? tr('Approve & create job card') : tr('Create workshop job card')),
          ),
          if (review == 'SHEQ_REVIEW')
            TextButton(
              onPressed: () async {
                final reason = await askText(context, title: tr('Why is no workshop work needed?'), confirm: tr('Reject referral'));
                if (reason == null || reason.trim().isEmpty) return;
                try {
                  await ref.read(apiProvider).post('/sheq/reports/$id/workshop-decision', {'action': 'REJECT', 'reason': reason.trim()});
                  refresh();
                  if (context.mounted) showMessage(context, tr('Referral rejected'));
                } catch (e) {
                  if (context.mounted) showMessage(context, e.toString(), error: true);
                }
              },
              child: Text(tr('Reject referral')),
            ),
        ],
      ]),
    );
  }
}

class _JobRow extends ConsumerWidget {
  const _JobRow({required this.job, required this.issue, required this.canAct, required this.onDone});
  final Json job;
  final Json issue;
  final bool canAct;
  final VoidCallback onDone;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final status = job.str('status') ?? '';
    final awaiting = status == 'COMPLETED' || status == 'TESTING';
    final released = status == 'RELEASED';
    final rework = (job.number('reworkCount') ?? 0).toInt();
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: TileCard(
        icon: Iconsax.setting_2,
        iconColor: awaiting ? Accents.blue : released ? Accents.green : Accents.amber,
        title: job.str('jobNumber') ?? '',
        subtitle: awaiting
            ? tr('Repair done — waiting for SHEQ test')
            : released
                ? tr('Tested by SHEQ and released to Fleet')
                : '${tr('In Workshop')} · ${tr.code(status)}${rework > 0 ? ' · ${tr('Rework')} $rework' : ''}',
        trailing: awaiting && canAct ? const Icon(Iconsax.arrow_right_3) : null,
        onTap: awaiting && canAct
            ? () async {
                // Reuse the SHEQ Workshop Releases decision sheet for this job.
                final sheetJob = <String, dynamic>{
                  ...job,
                  'sourceReport': {'reportNumber': issue.str('reportNumber'), 'dispatchHold': issue['dispatchHold'] == true},
                };
                await showActionSheet<void>(context, title: job.str('jobNumber') ?? '', builder: (_) => SheqJobDecisionSheet(job: sheetJob));
                onDone();
              }
            : null,
      ),
    );
  }
}

class _HoldSheet extends ConsumerStatefulWidget {
  const _HoldSheet({required this.issue, required this.onDone});
  final Json issue;
  final VoidCallback onDone;

  @override
  ConsumerState<_HoldSheet> createState() => _HoldSheetState();
}

class _HoldSheetState extends ConsumerState<_HoldSheet> {
  final _reason = TextEditingController();
  late bool _trailer = true;
  late bool _driver = widget.issue.str('categoryCode') == 'ROAD_ACCIDENT' || {'SERIOUS', 'CRITICAL'}.contains(widget.issue.str('severity'));
  bool _busy = false;

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    final held = widget.issue['dispatchHold'] == true;
    if (_reason.text.trim().isEmpty) {
      showMessage(context, tr('Give a reason'), error: true);
      return;
    }
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).post('/sheq/reports/${widget.issue.str('id')}/dispatch-hold', {
        'hold': !held, 'reason': _reason.text.trim(), 'includeTrailer': _trailer, 'includeDriver': _driver,
      });
      widget.onDone();
      if (mounted) {
        Navigator.of(context).pop();
        showMessage(context, held ? tr('Truck released for trips') : tr('Truck blocked from new trips'));
      }
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final held = widget.issue['dispatchHold'] == true;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      AlertStrip(
        tone: held ? AlertTone.info : AlertTone.warning,
        message: held ? tr('Fleet can allocate the truck again once released.') : tr('Fleet cannot allocate this truck to a new trip while blocked. Running trips are not changed.'),
      ),
      if (!held) ...[
        CheckboxListTile(contentPadding: EdgeInsets.zero, value: _trailer, onChanged: (v) => setState(() => _trailer = v ?? true), title: Text(tr('Also block the hooked trailer'))),
        CheckboxListTile(contentPadding: EdgeInsets.zero, value: _driver, onChanged: (v) => setState(() => _driver = v ?? false), title: Text(tr('Also block the driver'))),
      ],
      const SizedBox(height: 8),
      TextField(controller: _reason, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: held ? tr('Why is it safe to release?') : tr('Reason for blocking'))),
      const SizedBox(height: 14),
      if (_busy)
        const Center(child: CircularProgressIndicator())
      else
        FilledButton(
          style: FilledButton.styleFrom(backgroundColor: held ? Accents.green : Accents.red),
          onPressed: _save,
          child: Text(held ? tr('Release truck') : tr('Block truck')),
        ),
    ]);
  }
}

class _JobCardSheet extends ConsumerStatefulWidget {
  const _JobCardSheet({required this.issue, required this.onDone});
  final Json issue;
  final VoidCallback onDone;

  @override
  ConsumerState<_JobCardSheet> createState() => _JobCardSheetState();
}

class _JobCardSheetState extends ConsumerState<_JobCardSheet> {
  late final _defect = TextEditingController(text: widget.issue.str('categoryLabel') ?? '');
  late final _description = TextEditingController(text: widget.issue.str('description') ?? '');
  String _severity = 'HIGH';
  String _impact = 'TRIP_BLOCKER';
  bool _safetyCritical = true;
  bool _compliance = false;
  bool _busy = false;

  @override
  void dispose() {
    _defect.dispose();
    _description.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    if (_defect.text.trim().isEmpty) {
      showMessage(context, tr('Describe the defect'), error: true);
      return;
    }
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).post('/sheq/reports/${widget.issue.str('id')}/workshop-decision', {
        'action': 'APPROVE', 'defect': _defect.text.trim(), 'description': _description.text.trim(), 'category': 'MAINTENANCE',
        'severity': _severity, 'operationalImpact': _impact, 'safetyCritical': _safetyCritical, 'routeToCompliance': _compliance,
      });
      widget.onDone();
      if (mounted) {
        Navigator.of(context).pop();
        showMessage(context, _compliance ? tr('Sent to Compliance first') : tr('Job card created and sent to Workshop'));
      }
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      AlertStrip(tone: AlertTone.info, message: tr('The case stays open. Workshop gets a job card and the truck goes under Workshop control.')),
      const SizedBox(height: 10),
      TextField(controller: _defect, decoration: InputDecoration(labelText: tr('Defect / problem'))),
      const SizedBox(height: 10),
      TextField(controller: _description, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: tr('What Workshop should inspect / repair'))),
      const SizedBox(height: 10),
      DropdownButtonFormField<String>(
        initialValue: _severity,
        decoration: InputDecoration(labelText: tr('Severity')),
        items: [for (final s in const ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']) DropdownMenuItem(value: s, child: Text(tr.code(s)))],
        onChanged: (v) => setState(() => _severity = v ?? _severity),
      ),
      const SizedBox(height: 10),
      DropdownButtonFormField<String>(
        initialValue: _impact,
        decoration: InputDecoration(labelText: tr('Operational impact')),
        items: [for (final s in const ['MONITOR', 'RESTRICTED', 'TRIP_BLOCKER', 'GROUNDED']) DropdownMenuItem(value: s, child: Text(tr.code(s)))],
        onChanged: (v) => setState(() => _impact = v ?? _impact),
      ),
      SwitchListTile(contentPadding: EdgeInsets.zero, value: _safetyCritical, onChanged: (v) => setState(() => _safetyCritical = v), title: Text(tr('Safety-critical'))),
      if (widget.issue['complianceReviewEnabled'] == true)
        SwitchListTile(contentPadding: EdgeInsets.zero, value: _compliance, onChanged: (v) => setState(() => _compliance = v), title: Text(tr('Send to Compliance first (insurance or company cost)'))),
      const SizedBox(height: 10),
      if (_busy)
        const Center(child: CircularProgressIndicator())
      else
        FilledButton(onPressed: _save, child: Text(_compliance ? tr('Send to Compliance') : tr('Create & send to Workshop'))),
    ]);
  }
}
