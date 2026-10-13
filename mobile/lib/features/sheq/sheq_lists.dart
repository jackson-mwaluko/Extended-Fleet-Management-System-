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
import '../issues/issue_detail_screen.dart';
import 'inspection_run_screen.dart';
import 'sheq_data.dart';
import 'sheq_desk_tab.dart';

/// Every case in one SHEQ desk bucket ('critical', 'overdue', 'myCases',
/// 'unassigned'); the desk itself only previews the first few.
class SheqCaseListScreen extends ConsumerWidget {
  const SheqCaseListScreen({super.key, required this.bucket, required this.title, required this.accent});
  final String bucket;
  final String title;
  final Color accent;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: AsyncBody<Json>(
        value: ref.watch(sheqDeskProvider),
        skeletonHeader: false,
        resource: sheqDeskResource,
        provider: sheqDeskProvider,
        onRefresh: () => ref.refresh(sheqDeskProvider.future).then((_) {}),
        builder: (desk) {
          final rows = desk.list(bucket);
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            if (rows.isEmpty) EmptyView(title: tr('Nothing here'), icon: Iconsax.shield_tick),
            for (var i = 0; i < rows.length; i++)
              Padding(padding: const EdgeInsets.only(bottom: 8), child: SheqCaseCard(row: rows[i], accent: accent).animateIn(i)),
          ]);
        },
      ),
    );
  }
}

/// Inspections to do and done, with a button to record a new one.
class SheqInspectionsScreen extends ConsumerStatefulWidget {
  const SheqInspectionsScreen({super.key});

  @override
  ConsumerState<SheqInspectionsScreen> createState() => _SheqInspectionsScreenState();
}

class _SheqInspectionsScreenState extends ConsumerState<SheqInspectionsScreen> {
  String _filter = 'DUE';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Inspections'))),
      floatingActionButton: FloatingActionButton.extended(
        heroTag: 'new-inspection',
        onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const InspectionRunScreen())),
        icon: const Icon(Iconsax.add),
        label: Text(tr('New inspection')),
      ),
      body: AsyncBody<List<Json>>(
        value: ref.watch(sheqInspectionsProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(sheqInspectionsProvider.future).then((_) {}),
        builder: (rows) {
          bool due(Json r) => const {'SCHEDULED', 'IN_PROGRESS'}.contains(r.str('status'));
          final dueRows = rows.where(due).toList()..sort((a, b) => (a.date('scheduledFor') ?? DateTime(2100)).compareTo(b.date('scheduledFor') ?? DateTime(2100)));
          final filters = {
            'DUE': dueRows,
            'FAILED': rows.where((r) => (r.number('failCount') ?? 0) > 0).toList(),
            'DONE': rows.where((r) => r.str('status') == 'COMPLETED').toList(),
          };
          final visible = filters[_filter]!;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
            FilterPills<String>(
              options: filters.keys.toList(),
              value: _filter,
              counts: filters.map((k, v) => MapEntry(k, v.length)),
              label: (k) => tr(switch (k) { 'DUE' => 'To do', 'FAILED' => 'With failures', _ => 'Completed' }),
              onChanged: (k) => setState(() => _filter = k),
            ),
            const SizedBox(height: 14),
            if (visible.isEmpty) EmptyView(title: tr('Nothing here'), icon: Iconsax.clipboard_tick),
            for (var i = 0; i < visible.length; i++)
              Padding(padding: const EdgeInsets.only(bottom: 8), child: SheqInspectionCard(row: visible[i]).animateIn(i)),
          ]);
        },
      ),
    );
  }
}

class SheqInspectionCard extends ConsumerWidget {
  const SheqInspectionCard({super.key, required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final due = row.date('scheduledFor');
    final late = due != null && due.isBefore(DateTime.now()) && row.str('status') == 'SCHEDULED';
    return TileCard(
      icon: Iconsax.clipboard_text,
      iconColor: late ? Accents.red : Accents.teal,
      title: '${row.str('inspectionNumber') ?? ''} · ${tr.code(row.str('inspectionType'))}',
      subtitle: [row.str('location'), if ((row.date('performedAt') ?? due) case final at?) fmtDateTime(at, lang: tr.lang)].whereType<String>().join(' · '),
      trailing: row.number('score') != null ? Tag('${fmtNum(row.number('score'), decimals: 0)}%', color: (row.number('failCount') ?? 0) > 0 ? Accents.red : Accents.green) : StatusChip(row.str('status')),
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => SheqInspectionDetailScreen(inspectionId: row.str('id')!))),
    );
  }
}

class SheqInspectionDetailScreen extends ConsumerWidget {
  const SheqInspectionDetailScreen({super.key, required this.inspectionId});
  final String inspectionId;

  static const _resultColors = {'PASS': Accents.green, 'FAIL': Accents.red};
  static const _resultIcons = {'PASS': Iconsax.tick_circle, 'FAIL': Iconsax.close_circle};

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Inspection'))),
      body: AsyncBody<Json>(
        value: ref.watch(sheqInspectionProvider(inspectionId)),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(sheqInspectionProvider(inspectionId).future).then((_) {}),
        builder: (ins) {
          final findings = ins.list('findings');
          final failed = findings.where((f) => f.str('result') == 'FAIL').toList();
          final open = const {'SCHEDULED', 'IN_PROGRESS'}.contains(ins.str('status'));
          final api = ref.read(apiProvider);
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            SectionCard(
              title: '${ins.str('inspectionNumber') ?? ''} · ${tr.code(ins.str('inspectionType'))}',
              icon: Iconsax.clipboard_text,
              trailing: StatusChip(ins.str('status')),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Wrap(spacing: 6, runSpacing: 6, children: [
                  if (ins.str('location') != null) Tag(ins.str('location')!, color: Accents.slate, icon: Iconsax.location),
                  if (ins.date('scheduledFor') != null) Tag('${tr('Scheduled')} ${fmtDateTime(ins.date('scheduledFor'), lang: tr.lang)}', color: Accents.slate, icon: Iconsax.calendar_1),
                  if (ins.date('performedAt') != null) Tag('${tr('Performed')} ${fmtDateTime(ins.date('performedAt'), lang: tr.lang)}', color: Accents.teal, icon: Iconsax.tick_circle),
                ]),
                if (ins.str('notes') != null) ...[const SizedBox(height: 12), Text(ins.str('notes')!, style: const TextStyle(fontSize: 15))],
              ]),
            ).animateIn(i++),
            if (open) ...[
              const SizedBox(height: 14),
              FilledButton.icon(
                onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => InspectionRunScreen(inspection: ins))),
                icon: const Icon(Iconsax.clipboard_tick),
                label: Text(tr('Start inspection')),
              ),
            ],
            if (findings.isNotEmpty) ...[
              const SizedBox(height: 14),
              KpiGrid(children: [
                KpiTile(label: tr('Score'), value: ins.number('score'), suffix: '%', icon: Iconsax.chart_success, color: Accents.teal),
                KpiTile(label: tr('Passed'), value: ins.number('passCount'), icon: Iconsax.tick_circle, color: Accents.green),
                KpiTile(label: tr('Failed'), value: ins.number('failCount'), icon: Iconsax.close_circle, color: Accents.red),
                KpiTile(label: tr('N/A'), value: ins.number('naCount'), icon: Iconsax.minus_cirlce, color: Accents.slate),
              ]),
              SectionHeader(tr('Findings'), count: findings.length),
              // Failures first: they are what the reader needs to act on.
              for (final f in [...failed, ...findings.where((f) => f.str('result') != 'FAIL')])
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: TileCard(
                    icon: _resultIcons[f.str('result')] ?? Iconsax.minus_cirlce,
                    iconColor: _resultColors[f.str('result')] ?? Accents.slate,
                    title: f.str('itemText') ?? '',
                    subtitle: f.str('comment'),
                    trailing: StatusChip(f.str('result')),
                    footer: f.str('result') != 'FAIL' && f.str('photoKey') == null
                        ? null
                        : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                            Wrap(spacing: 6, runSpacing: 6, children: [
                              if (f.str('severity') != null) Tag(tr.code(f.str('severity')), color: statusColor(context, f.str('severity')), icon: Iconsax.danger),
                              if (f.date('dueDate') != null) Tag('${tr('Due')} ${fmtDateTime(f.date('dueDate'), lang: tr.lang).split(',').first}', color: Accents.slate, icon: Iconsax.calendar_1),
                              if (f.str('correctiveActionId') != null) Tag(tr('Action raised'), color: Accents.teal, icon: Iconsax.task_square),
                            ]),
                            if (api.absoluteUrl(f.str('photoKey')) case final url?) ...[
                              const SizedBox(height: 10),
                              ClipRRect(borderRadius: BorderRadius.circular(12), child: Image.network(url, height: 160, fit: BoxFit.cover, errorBuilder: (_, _, _) => const SizedBox.shrink())),
                            ],
                            if (f.str('result') == 'FAIL') ...[
                              const SizedBox(height: 10),
                              if (f.str('serviceReportId') != null)
                                OutlinedButton.icon(
                                  onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => IssueDetailScreen(issueId: f.str('serviceReportId')!))),
                                  icon: const Icon(Iconsax.shield_search, size: 18),
                                  label: Text(tr('Open SHEQ case')),
                                )
                              else
                                FilledButton.tonalIcon(
                                  onPressed: () => showActionSheet<void>(context, title: tr('Raise corrective action'), builder: (_) => _RaiseActionSheet(inspectionId: inspectionId, finding: f)),
                                  icon: const Icon(Iconsax.task_square, size: 18),
                                  label: Text(tr('Raise corrective action')),
                                ),
                            ],
                          ]),
                  ).animateIn(i++),
                ),
            ] else ...[
              const SizedBox(height: 14),
              Text(tr('No findings recorded yet.'), style: TextStyle(color: scheme.onSurfaceVariant)),
            ],
          ]);
        },
      ),
    );
  }
}

class _RaiseActionSheet extends ConsumerStatefulWidget {
  const _RaiseActionSheet({required this.inspectionId, required this.finding});
  final String inspectionId;
  final Json finding;

  @override
  ConsumerState<_RaiseActionSheet> createState() => _RaiseActionSheetState();
}

class _RaiseActionSheetState extends ConsumerState<_RaiseActionSheet> {
  late final _description = TextEditingController(text: 'Rectify: ${widget.finding.str('itemText') ?? ''}');
  late String _severity = widget.finding.str('severity') ?? 'MODERATE';
  DateTime _due = DateTime.now().add(const Duration(days: 7));
  String? _responsible;
  bool _busy = false;

  @override
  void dispose() {
    _description.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final tr = ref.read(trProvider);
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).post('/sheq/inspections/${widget.inspectionId}/findings/${widget.finding.str('id')}/action', {
        'description': _description.text.trim(),
        'severity': _severity,
        'dueDate': _due.toIso8601String(),
        'responsibleUserId': ?_responsible,
      });
      ref.invalidate(sheqInspectionProvider(widget.inspectionId));
      ref.invalidate(sheqActionsProvider);
      ref.invalidate(sheqDeskProvider);
      if (mounted) {
        Navigator.of(context).pop();
        showMessage(context, tr('Corrective action raised'));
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
    final people = ref.watch(sheqAssigneesProvider).value ?? const <Json>[];
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(tr('A SHEQ case is opened for this failed item and the action is linked to it.'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
      const SizedBox(height: 14),
      TextField(controller: _description, minLines: 2, maxLines: 4, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: tr('What must be done?'))),
      const SizedBox(height: 14),
      Text(tr('Severity'), style: const TextStyle(fontWeight: FontWeight.w800)),
      const SizedBox(height: 8),
      FilterPills<String>(options: severities, value: _severity, label: tr.code, onChanged: (v) => setState(() => _severity = v)),
      const SizedBox(height: 14),
      DropdownButtonFormField<String>(
        initialValue: _responsible,
        isExpanded: true,
        decoration: InputDecoration(labelText: tr('Responsible person'), prefixIcon: const Icon(Iconsax.user)),
        items: [for (final p in people) DropdownMenuItem(value: p.str('id'), child: Text(p.str('displayName') ?? '', overflow: TextOverflow.ellipsis))],
        onChanged: (v) => setState(() => _responsible = v),
      ),
      const SizedBox(height: 8),
      ListTile(
        contentPadding: EdgeInsets.zero,
        leading: const Icon(Iconsax.calendar_1),
        title: Text('${tr('Due')} ${fmtDateTime(_due, lang: tr.lang).split(',').first}', style: const TextStyle(fontWeight: FontWeight.w700)),
        trailing: const Icon(Iconsax.edit_2, size: 18),
        onTap: () async {
          final now = DateTime.now();
          final picked = await showDatePicker(context: context, firstDate: DateTime(now.year, now.month, now.day), lastDate: now.add(const Duration(days: 365)), initialDate: _due);
          if (picked != null) setState(() => _due = picked);
        },
      ),
      const SizedBox(height: 12),
      if (_busy)
        const Center(child: CircularProgressIndicator())
      else
        FilledButton.icon(onPressed: _submit, icon: const Icon(Iconsax.task_square), label: Text(tr('Raise corrective action'))),
    ]);
  }
}
