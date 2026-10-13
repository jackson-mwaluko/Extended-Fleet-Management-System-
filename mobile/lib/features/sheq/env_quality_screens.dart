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
import 'sheq_data.dart';
import 'sheq_widgets.dart';

/// Adds a dated line to a running notes field instead of overwriting it.
String _appendNote(String? existing, String note) => [if ((existing ?? '').trim().isNotEmpty) existing!.trim(), note].join('\n');

/// Shared list scaffold: open / closed filter over one register.
class _RegisterList extends ConsumerStatefulWidget {
  const _RegisterList({required this.title, required this.provider, required this.card, required this.emptyIcon});
  final String title;
  final FutureProvider<List<Json>> provider;
  final Widget Function(Json row) card;
  final IconData emptyIcon;

  @override
  ConsumerState<_RegisterList> createState() => _RegisterListState();
}

class _RegisterListState extends ConsumerState<_RegisterList> {
  String _filter = 'OPEN';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr(widget.title))),
      body: AsyncBody<List<Json>>(
        value: ref.watch(widget.provider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(widget.provider.future).then((_) {}),
        builder: (rows) {
          bool serious(Json r) => const {'SERIOUS', 'CRITICAL'}.contains(r.str('severity'));
          final open = rows.where((r) => r.str('status') != 'CLOSED').toList();
          final filters = {
            'OPEN': open,
            'SERIOUS': open.where(serious).toList(),
            'VERIFY': rows.where((r) => r.str('status') == 'AWAITING_VERIFICATION').toList(),
            'CLOSED': rows.where((r) => r.str('status') == 'CLOSED').toList(),
          };
          final visible = filters[_filter]!;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            FilterPills<String>(
              options: filters.keys.toList(),
              value: _filter,
              counts: filters.map((k, v) => MapEntry(k, v.length)),
              label: (k) => tr(switch (k) { 'OPEN' => 'Open', 'SERIOUS' => 'Serious', 'VERIFY' => 'To verify', _ => 'Closed' }),
              onChanged: (k) => setState(() => _filter = k),
            ),
            const SizedBox(height: 14),
            if (visible.isEmpty) EmptyView(title: tr('Nothing here'), icon: widget.emptyIcon),
            for (var i = 0; i < visible.length; i++) Padding(padding: const EdgeInsets.only(bottom: 8), child: widget.card(visible[i]).animateIn(i)),
          ]);
        },
      ),
    );
  }
}

class EnvironmentScreen extends ConsumerWidget {
  const EnvironmentScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return _RegisterList(
      title: 'Environment',
      provider: environmentEventsProvider,
      emptyIcon: Iconsax.tree,
      card: (row) => _EnvironmentCard(row: row),
    );
  }
}

class _EnvironmentCard extends ConsumerWidget {
  const _EnvironmentCard({required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final status = row.str('status') ?? '';
    final qty = row.number('estimatedQuantity');
    return TileCard(
      icon: Iconsax.tree,
      iconColor: statusColor(context, row.str('severity')),
      title: '${row.str('eventNumber') ?? ''} · ${tr.code(row.str('type'))}',
      subtitle: [row.str('substance'), row.str('environmentalImpact')].whereType<String>().join(' · '),
      trailing: StatusChip(status),
      onTap: () => showActionSheet<void>(
        context,
        title: row.str('eventNumber') ?? tr('Environment'),
        builder: (_) => StatusMoveSheet(
          status: status,
          next: environmentNext[status] ?? const [],
          noteLabel: 'Clean-up / verification note',
          noteRequiredFor: const {'AWAITING_VERIFICATION', 'CLOSED'},
          details: [
            DetailField(tr('Type'), tr.code(row.str('type'))),
            DetailField(tr('Severity'), tr.code(row.str('severity'))),
            DetailField(tr('Occurred'), row.date('occurredAt') == null ? null : fmtDateTime(row.date('occurredAt'), lang: tr.lang)),
            DetailField(tr('Location / landmark'), row.str('location')),
            DetailField(tr('Substance'), [row.str('substance'), if (qty != null) '${fmtNum(qty)} ${row.str('quantityUnit') ?? ''}'.trim()].whereType<String>().join(' · ')),
            DetailField(tr('Immediate containment'), row.str('immediateContainment')),
            DetailField(tr('Clean-up action'), row.str('cleanupAction')),
            DetailField(tr('Environmental impact'), row.str('environmentalImpact')),
            DetailField(tr('External agency'), [row.str('externalAgency'), row.str('externalReference')].whereType<String>().join(' · ')),
          ],
          onMove: (to, note) async {
            await ref.read(apiProvider).patch('/sheq/environment/events/${row.str('id')}', {
              'status': to,
              if (note.isNotEmpty) 'cleanupAction': _appendNote(row.str('cleanupAction'), note),
            });
            ref.invalidate(environmentEventsProvider);
            ref.invalidate(sheqManagementSummaryProvider);
          },
        ),
      ),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        Tag(tr.code(row.str('severity')), color: statusColor(context, row.str('severity')), icon: Iconsax.danger),
        if (row.str('location') != null) Tag(row.str('location')!, color: Accents.slate, icon: Iconsax.location),
        Tag(fmtAgo(row.date('occurredAt') ?? row.date('createdAt')), color: Accents.slate, icon: Iconsax.clock),
      ]),
    );
  }
}

class QualityScreen extends ConsumerWidget {
  const QualityScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return _RegisterList(
      title: 'Quality & NCR',
      provider: qualityNcrsProvider,
      emptyIcon: Iconsax.verify,
      card: (row) => _QualityCard(row: row),
    );
  }
}

class _QualityCard extends ConsumerWidget {
  const _QualityCard({required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final status = row.str('status') ?? '';
    final due = row.date('dueDate');
    final late = due != null && due.isBefore(DateTime.now()) && status != 'CLOSED';
    return TileCard(
      icon: Iconsax.verify,
      iconColor: late ? Accents.red : statusColor(context, row.str('severity')),
      title: '${row.str('ncrNumber') ?? ''} · ${tr.code(row.str('type'))}',
      subtitle: row.str('nonconformity'),
      trailing: StatusChip(status),
      onTap: () => showActionSheet<void>(
        context,
        title: row.str('ncrNumber') ?? tr('Quality & NCR'),
        builder: (_) => StatusMoveSheet(
          status: status,
          next: qualityNext[status] ?? const [],
          noteLabel: 'Disposition / verification note',
          details: [
            DetailField(tr('Nonconformity'), row.str('nonconformity')),
            DetailField(tr('Requirement expected'), row.str('requirementExpected')),
            DetailField(tr('Client'), row.str('clientName')),
            DetailField(tr('Source'), row.str('source')),
            DetailField(tr('Immediate containment'), row.str('immediateContainment')),
            DetailField(tr('Disposition'), row.str('disposition')),
            DetailField(tr('Estimated cost'), row.number('estimatedCost') == null ? null : fmtNum(row.number('estimatedCost'))),
            DetailField(tr('Due'), due == null ? null : fmtDateTime(due, lang: tr.lang)),
          ],
          onMove: (to, note) async {
            await ref.read(apiProvider).patch('/sheq/quality/ncrs/${row.str('id')}', {
              'status': to,
              if (note.isNotEmpty) 'disposition': _appendNote(row.str('disposition'), note),
            });
            ref.invalidate(qualityNcrsProvider);
            ref.invalidate(sheqManagementSummaryProvider);
          },
        ),
      ),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        Tag(tr.code(row.str('severity')), color: statusColor(context, row.str('severity')), icon: Iconsax.danger),
        if (row.str('clientName') != null) Tag(row.str('clientName')!, color: Accents.blue, icon: Iconsax.building),
        if (due != null) Tag('${tr('Due')} ${fmtDateTime(due, lang: tr.lang).split(',').first}', color: late ? Accents.red : Accents.slate, icon: Iconsax.calendar_1),
      ]),
    );
  }
}
