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
import 'sheq_data.dart';

/// Safety observations queue for SHEQ staff: review, escalate unsafe ones into
/// a formal case, and verify & close.
class ObservationsScreen extends ConsumerStatefulWidget {
  const ObservationsScreen({super.key, this.initialFilter = 'OPEN'});

  /// One of OPEN, UNSAFE, POSITIVE, MINE, CLOSED.
  final String initialFilter;

  @override
  ConsumerState<ObservationsScreen> createState() => _ObservationsScreenState();
}

class _ObservationsScreenState extends ConsumerState<ObservationsScreen> {
  late String _filter = widget.initialFilter;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final me = ref.watch(sessionProvider).user?.str('id');
    return Scaffold(
      appBar: AppBar(title: Text(tr('Safety observations'))),
      body: AsyncBody<List<Json>>(
        value: ref.watch(sheqObservationsProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(sheqObservationsProvider.future).then((_) {}),
        builder: (rows) {
          bool closed(Json o) => closedObservationStatuses.contains(o.str('status'));
          bool positive(Json o) => positiveObservationTypes.contains(o.str('type'));
          final filters = {
            'OPEN': rows.where((o) => !closed(o)).toList(),
            'UNSAFE': rows.where((o) => !closed(o) && !positive(o)).toList(),
            'POSITIVE': rows.where(positive).toList(),
            'MINE': rows.where((o) => me != null && o.str('observedById') == me).toList(),
            'CLOSED': rows.where(closed).toList(),
          };
          final visible = filters[_filter]!;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            FilterPills<String>(
              options: filters.keys.toList(),
              value: _filter,
              counts: filters.map((k, v) => MapEntry(k, v.length)),
              label: (k) => tr(switch (k) { 'OPEN' => 'Open', 'UNSAFE' => 'Unsafe', 'POSITIVE' => 'Positive', 'MINE' => 'Mine', _ => 'Closed' }),
              onChanged: (k) => setState(() => _filter = k),
            ),
            const SizedBox(height: 14),
            if (visible.isEmpty) EmptyView(title: tr('Nothing here'), icon: Iconsax.eye),
            for (var i = 0; i < visible.length; i++)
              Padding(padding: const EdgeInsets.only(bottom: 10), child: _ObservationCard(row: visible[i]).animateIn(i)),
          ]);
        },
      ),
    );
  }
}

class _ObservationCard extends ConsumerWidget {
  const _ObservationCard({required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final good = positiveObservationTypes.contains(row.str('type'));
    return TileCard(
      icon: good ? Iconsax.like_1 : (row.str('type') == 'NEAR_MISS' ? Iconsax.flash : Iconsax.warning_2),
      iconColor: good ? Accents.green : (row.str('type') == 'NEAR_MISS' ? Accents.amber : Accents.red),
      title: '${row.str('observationNumber') ?? ''} · ${row.str('title') ?? ''}',
      subtitle: row.str('description'),
      trailing: StatusChip(row.str('status')),
      onTap: () => showActionSheet<void>(context, title: row.str('observationNumber') ?? tr('Observation'), builder: (_) => _ObservationSheet(row: row)),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        Tag(tr.code(row.str('type')), color: good ? Accents.green : Accents.slate),
        if (!good && row.str('severity') != null) Tag(tr.code(row.str('severity')), color: statusColor(context, row.str('severity')), icon: Iconsax.danger),
        if (row.str('location') != null) Tag(row.str('location')!, color: Accents.slate, icon: Iconsax.location),
        if (row.str('relatedReportId') != null) Tag(tr('Case opened'), color: Accents.violet, icon: Iconsax.shield_search),
        Tag(fmtAgo(row.date('observedAt') ?? row.date('createdAt')), color: Accents.slate, icon: Iconsax.clock),
      ]),
    );
  }
}

class _ObservationSheet extends ConsumerStatefulWidget {
  const _ObservationSheet({required this.row});
  final Json row;

  @override
  ConsumerState<_ObservationSheet> createState() => _ObservationSheetState();
}

class _ObservationSheetState extends ConsumerState<_ObservationSheet> {
  final _comment = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _comment.dispose();
    super.dispose();
  }

  void _openCase(String reportId) {
    final navigator = Navigator.of(context);
    navigator.pop();
    navigator.push(MaterialPageRoute(builder: (_) => IssueDetailScreen(issueId: reportId)));
  }

  Future<void> _escalate() async {
    final tr = ref.read(trProvider);
    setState(() => _busy = true);
    try {
      final result = asJson(await ref.read(apiProvider).post('/sheq/observations/${widget.row.str('id')}/escalate', const {}));
      ref.invalidate(sheqObservationsProvider);
      ref.invalidate(sheqDeskProvider);
      if (!mounted) return;
      showMessage(context, tr(result.flag('reused') ? 'Existing SHEQ case opened' : 'Formal SHEQ case created'));
      final reportId = result.obj('report')?.str('id');
      if (reportId != null) {
        _openCase(reportId);
      } else {
        Navigator.of(context).pop();
      }
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _close() async {
    final tr = ref.read(trProvider);
    if (_comment.text.trim().isEmpty) return showMessage(context, tr('Add what you verified before closing.'), error: true);
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).patch('/sheq/observations/${widget.row.str('id')}', {'status': 'CLOSED', 'closureComment': _comment.text.trim()});
      ref.invalidate(sheqObservationsProvider);
      if (mounted) {
        Navigator.of(context).pop();
        showMessage(context, tr('Observation closed'));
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
    final scheme = Theme.of(context).colorScheme;
    final o = widget.row;
    final good = positiveObservationTypes.contains(o.str('type'));
    final closed = closedObservationStatuses.contains(o.str('status'));
    final reportId = o.str('relatedReportId');
    Widget field(String label, String? value) => value == null || value.trim().isEmpty
        ? const SizedBox.shrink()
        : Padding(
            padding: const EdgeInsets.only(top: 12),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(label, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: scheme.onSurfaceVariant)),
              const SizedBox(height: 2),
              Text(value, style: const TextStyle(fontSize: 15)),
            ]),
          );

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [
        StatusChip(o.str('status')),
        const Spacer(),
        Tag(tr.code(o.str('type')), color: good ? Accents.green : Accents.slate),
        if (!good && o.str('severity') != null) ...[const SizedBox(width: 6), Tag(tr.code(o.str('severity')), color: statusColor(context, o.str('severity')))],
      ]),
      const SizedBox(height: 12),
      Text(o.str('title') ?? '', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
      field(tr('What happened?'), o.str('description')),
      field(tr('Location / landmark'), o.str('location')),
      field(tr('Immediate action taken'), o.str('immediateAction')),
      field(tr('Observed'), fmtDateTime(o.date('observedAt') ?? o.date('createdAt'), lang: tr.lang)),
      if (o.date('dueDate') != null) field(tr('Due'), fmtDateTime(o.date('dueDate'), lang: tr.lang)),
      field(tr('Closure comment'), o.str('closureComment')),
      const SizedBox(height: 16),
      if (_busy)
        const Center(child: CircularProgressIndicator())
      else ...[
        if (reportId != null)
          OutlinedButton.icon(onPressed: () => _openCase(reportId), icon: const Icon(Iconsax.shield_search), label: Text(tr('Open SHEQ case'))),
        if (reportId == null && !good && !closed)
          FilledButton.icon(
            style: FilledButton.styleFrom(backgroundColor: Accents.amber),
            onPressed: _escalate,
            icon: const Icon(Iconsax.warning_2),
            label: Text(tr('Escalate to SHEQ case')),
          ),
        if (!closed) ...[
          const SizedBox(height: 16),
          TextField(controller: _comment, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: tr('Closure / verification comment'))),
          const SizedBox(height: 8),
          FilledButton.icon(onPressed: _close, icon: const Icon(Iconsax.tick_circle), label: Text(tr('Verify & close'))),
        ],
      ],
    ]);
  }
}
