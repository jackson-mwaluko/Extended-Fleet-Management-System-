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

/// GET /sheq/workshop-releases — repaired trucks waiting for SHEQ testing.
final workshopReleasesProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await ref.watch(apiProvider).get('/sheq/workshop-releases', cache: false)));

const _deciders = {'SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'GENERAL_MANAGER', 'GCEO'};

/// SHEQ's queue: test each repaired truck, then release it to Fleet or send
/// it back to Workshop on the same job card. Only SHEQ decides — not Workshop.
class WorkshopReleasesScreen extends ConsumerWidget {
  const WorkshopReleasesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final canDecide = _deciders.contains(ref.watch(sessionProvider).role);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Workshop releases'))),
      body: AsyncBody<Json>(
        value: ref.watch(workshopReleasesProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(workshopReleasesProvider.future).then((_) {}),
        builder: (data) {
          final waiting = data.list('waiting');
          final recent = data.list('recent');
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
            SectionHeader(tr('Waiting for SHEQ'), count: waiting.length),
            if (waiting.isEmpty)
              EmptyView(title: tr('No trucks waiting for SHEQ testing'), icon: Iconsax.truck_tick)
            else
              for (final j in waiting)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _JobTile(job: j, onTap: canDecide ? () => showActionSheet<void>(context, title: j.obj('vehicle')?.str('registrationNumber') ?? j.str('jobNumber') ?? '', builder: (_) => SheqJobDecisionSheet(job: j)) : null),
                ),
            if (recent.isNotEmpty) ...[
              SectionHeader(tr('Last 30 days'), count: recent.length),
              for (final j in recent) Padding(padding: const EdgeInsets.only(bottom: 10), child: _JobTile(job: j)),
            ],
          ]);
        },
      ),
    );
  }
}

class _JobTile extends ConsumerWidget {
  const _JobTile({required this.job, this.onTap});
  final Json job;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final status = job.str('status') ?? '';
    final awaiting = status == 'COMPLETED' || status == 'TESTING';
    final released = status == 'RELEASED';
    final rework = (job.number('reworkCount') ?? 0).toInt();
    return TileCard(
      icon: Iconsax.truck,
      iconColor: awaiting ? Accents.blue : released ? Accents.green : Accents.amber,
      title: '${job.obj('vehicle')?.str('registrationNumber') ?? ''} · ${job.str('jobNumber') ?? ''}',
      subtitle: job.str('defect') ?? job.str('description'),
      trailing: awaiting ? const Icon(Iconsax.arrow_right_3) : null,
      onTap: onTap,
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        Tag(awaiting ? tr('Waiting for SHEQ') : released ? tr('Released to Fleet') : tr('Sent back to Workshop'),
            color: awaiting ? Accents.blue : released ? Accents.green : Accents.amber, icon: awaiting ? Iconsax.shield_tick : released ? Iconsax.tick_circle : Iconsax.refresh),
        if (job.flag('safetyCritical')) Tag(tr('Safety critical'), color: Accents.red, icon: Iconsax.danger),
        if (rework > 0) Tag('${tr('Rework')} $rework', color: Accents.amber, icon: Iconsax.refresh),
        if (job.obj('sourceReport')?.str('reportNumber') != null) Tag(job.obj('sourceReport')!.str('reportNumber')!, color: Accents.slate, icon: Iconsax.shield),
        Tag(fmtAgo(job.date(awaiting ? 'sentToSheqAt' : 'updatedAt') ?? job.date('updatedAt')), color: Accents.slate, icon: Iconsax.clock),
      ]),
    );
  }
}

class SheqJobDecisionSheet extends ConsumerStatefulWidget {
  const SheqJobDecisionSheet({super.key, required this.job});
  final Json job;

  @override
  ConsumerState<SheqJobDecisionSheet> createState() => SheqJobDecisionSheetState();
}

class SheqJobDecisionSheetState extends ConsumerState<SheqJobDecisionSheet> {
  final _note = TextEditingController();
  bool _liftHold = true;
  bool _busy = false;

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _decide(String decision) async {
    final tr = ref.read(trProvider);
    final note = _note.text.trim();
    if (decision == 'SEND_BACK' && note.isEmpty) {
      showMessage(context, tr('Say what you found so Workshop knows what to repair'), error: true);
      return;
    }
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).post('/workshop/jobs/${widget.job.str('id')}/sheq-decision', {'decision': decision, 'comment': note, 'releaseCaseHold': _liftHold});
      ref.invalidate(workshopReleasesProvider);
      if (mounted) {
        Navigator.of(context).pop();
        showMessage(context, decision == 'SEND_BACK' ? tr('Sent back to Workshop') : tr('Truck released to Fleet'));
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
    final job = widget.job;
    final caseRef = job.obj('sourceReport');
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('${job.str('jobNumber') ?? ''} · ${job.str('defect') ?? job.str('description') ?? ''}', style: const TextStyle(fontWeight: FontWeight.w700)),
      if (job.str('diagnosis') != null) ...[const SizedBox(height: 8), InfoTile(label: tr('Diagnosis'), value: job.str('diagnosis')!, icon: Iconsax.search_status)],
      const SizedBox(height: 14),
      TextField(controller: _note, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: tr('Test findings / comment'), helperText: tr('Required when sending back'))),
      if (caseRef != null && caseRef['dispatchHold'] == true)
        CheckboxListTile(
          contentPadding: EdgeInsets.zero,
          value: _liftHold,
          onChanged: (v) => setState(() => _liftHold = v ?? true),
          title: Text('${tr('Also lift the truck hold from case')} ${caseRef.str('reportNumber') ?? ''}'),
        ),
      const SizedBox(height: 14),
      if (_busy)
        const Center(child: CircularProgressIndicator())
      else ...[
        FilledButton.icon(
          style: FilledButton.styleFrom(backgroundColor: Accents.green),
          onPressed: () => _decide('RELEASE'),
          icon: const Icon(Iconsax.tick_circle),
          label: Text(tr('Pass & release to Fleet')),
        ),
        const SizedBox(height: 8),
        OutlinedButton.icon(
          style: OutlinedButton.styleFrom(foregroundColor: Accents.red),
          onPressed: () => _decide('SEND_BACK'),
          icon: const Icon(Iconsax.refresh),
          label: Text(tr('Send back to Workshop')),
        ),
      ],
    ]);
  }
}
