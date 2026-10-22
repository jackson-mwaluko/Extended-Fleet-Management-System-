import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../issues/issue_detail_screen.dart';
import 'observations_screen.dart';
import 'permit_screens.dart';
import 'sheq_actions_tab.dart';
import 'sheq_data.dart';
import 'sheq_hub_screen.dart';
import 'sheq_lists.dart';
import 'toolbox_screens.dart';
import 'fleet_safety_screens.dart';
import 'workshop_releases_screen.dart';
import '../common/sync_status.dart';

/// SHEQ officer / manager home: my cases, critical and overdue work, plus
/// group-level safety KPIs.
class SheqDeskTab extends ConsumerWidget {
  const SheqDeskTab({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final dash = ref.watch(sheqDashboardProvider).value;
    final obsOpen = ref.watch(sheqObservationsProvider).value?.where((o) => !positiveObservationTypes.contains(o.str('type')) && !closedObservationStatuses.contains(o.str('status'))).length;
    return Scaffold(
      body: AsyncBody<Json>(
        immersive: true,
        value: ref.watch(sheqDeskProvider),
        resource: sheqDeskResource,
        provider: sheqDeskProvider,
        onRefresh: () {
          ref.invalidate(sheqDashboardProvider);
          ref.invalidate(sheqObservationsProvider);
          return ref.refresh(sheqDeskProvider.future).then((_) {});
        },
        builder: (desk) {
          final counts = desk.obj('counts') ?? const {};
          final k = dash?.obj('kpis') ?? const {};
          var i = 0;
          void push(Widget screen) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
          void openCases(String bucket, String title, Color color) => push(SheqCaseListScreen(bucket: bucket, title: title, accent: color));
          Widget caseList(String bucket, String title, Color color) {
            final rows = desk.list(bucket);
            return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              SectionHeader(title, count: rows.length, action: rows.length > 5 ? tr('See all') : null, onAction: () => openCases(bucket, title, color)),
              for (final c in rows.take(5)) Padding(padding: const EdgeInsets.only(bottom: 8), child: SheqCaseCard(row: c, accent: color).animateIn(i++)),
            ]);
          }
          return AuroraListView(children: [
            GreetingHero(
              page: tr('SHEQ Desk'),
              actions: const [AlertsBell(onHero: true)],
              bottom: Wrap(spacing: 8, runSpacing: 8, children: [
                HeroStat(icon: Iconsax.briefcase, text: '${fmtNum(counts.number('myCases'), decimals: 0)} ${tr('my cases')}'),
                HeroStat(icon: Iconsax.task_square, text: '${fmtNum(counts.number('myActions'), decimals: 0)} ${tr('actions')}'),
                if (k.number('closureRate') != null) HeroStat(icon: Iconsax.chart_success, text: '${k.number('closureRate')!.round()}% ${tr('closed')}'),
              ]),
            ),
            const SizedBox(height: 14),
            Row(children: [
              for (final (label, icon, color, screen) in [
                (tr('Inspect'), Iconsax.clipboard_tick, Accents.teal, const SheqInspectionsScreen() as Widget),
                (tr('Toolbox'), Iconsax.people, Accents.blue, const ToolboxTalksScreen()),
                (tr('Permits'), Iconsax.document_text, Accents.violet, const PermitsScreen()),
                (tr('Observe'), Iconsax.eye, Accents.amber, const ObservationsScreen()),
                (tr('More'), Iconsax.category, Accents.slate, const SheqHubScreen()),
              ])
                Expanded(child: _Shortcut(label: label, icon: icon, color: color, onTap: () => push(screen)).animateIn(i++)),
            ]),
            const SizedBox(height: 14),
            KpiGrid(children: [
              KpiTile(label: tr('Critical'), value: counts.number('critical'), icon: Iconsax.danger, color: Accents.red, onTap: () => openCases('critical', tr('Critical'), Accents.red)),
              KpiTile(label: tr('Past resolve time'), value: counts.number('overdue'), icon: Iconsax.timer_1, color: Accents.amber, onTap: () => openCases('overdue', tr('Overdue'), Accents.amber)),
              KpiTile(label: tr('Without an owner'), value: counts.number('unassigned'), icon: Iconsax.user_minus, color: Accents.violet, onTap: () => openCases('unassigned', tr('Unassigned'), Accents.violet)),
              KpiTile(label: tr('Overdue actions'), value: counts.number('overdueActions'), icon: Iconsax.clipboard_close, color: Accents.red, onTap: () => push(const SheqActionsTab(initialFilter: 'OVERDUE'))),
              KpiTile(label: tr('Inspections due'), value: counts.number('inspectionsDue'), icon: Iconsax.clipboard_tick, color: Accents.teal, onTap: () => push(const SheqInspectionsScreen())),
              KpiTile(label: tr('Unsafe observations'), value: obsOpen, icon: Iconsax.eye, color: Accents.amber, onTap: () => push(const ObservationsScreen(initialFilter: 'UNSAFE'))),
            ]),
            // Same "Road & trucks" numbers as the web SHEQ dashboard.
            if (dash != null) ...[
              SectionHeader(tr('Road & trucks')),
              KpiGrid(children: [
                KpiTile(
                  label: tr('Waiting for SHEQ test'), value: k.number('workshopAwaitingSheq') ?? 0, icon: Iconsax.setting_4, color: Accents.amber,
                  caption: tr('Repaired · release or send back'), highlight: (k.number('workshopAwaitingSheq') ?? 0) > 0,
                  onTap: () => push(const WorkshopReleasesScreen()),
                ),
                KpiTile(
                  label: tr('Trucks on SHEQ hold'), value: k.number('trucksOnHold') ?? 0, icon: Iconsax.lock, color: Accents.red,
                  caption: tr('Blocked from new trips'), onTap: () => push(const FleetSafetyScreen()),
                ),
                KpiTile(
                  label: tr('High-risk journeys'), value: k.number('highRiskTrips') ?? 0, icon: Iconsax.routing, color: Accents.violet,
                  caption: tr('Flagged trips'), onTap: () => push(const FleetSafetyScreen()),
                ),
                KpiTile(
                  label: tr('Road patrol alerts'), value: k.number('criticalRoadPatrol') ?? 0, icon: Iconsax.danger, color: Accents.red,
                  caption: tr('Critical findings'), onTap: () => push(const FleetSafetyScreen()),
                ),
              ]),
            ],
            if (dash != null && dash.list('trend').isNotEmpty) ...[
              SectionHeader(tr('Incidents · 6 months')),
              _TrendBars(rows: dash.list('trend')).animateIn(i++),
            ],
            if (desk.list('critical').isNotEmpty) caseList('critical', tr('Critical'), Accents.red),
            if (desk.list('overdue').isNotEmpty) caseList('overdue', tr('Overdue'), Accents.amber),
            if (desk.list('myCases').isNotEmpty) caseList('myCases', tr('My cases'), Accents.blue),
            if (desk.list('unassigned').isNotEmpty) caseList('unassigned', tr('Unassigned'), Accents.violet),
            if (desk.list('inspections').isNotEmpty) ...[
              SectionHeader(tr('Inspections'), count: desk.list('inspections').length, action: desk.list('inspections').length > 5 ? tr('See all') : null, onAction: () => push(const SheqInspectionsScreen())),
              for (final ins in desk.list('inspections').take(5)) Padding(padding: const EdgeInsets.only(bottom: 8), child: SheqInspectionCard(row: ins).animateIn(i++)),
            ],
          ]);
        },
      ),
    );
  }
}

class SheqCaseCard extends ConsumerWidget {
  const SheqCaseCard({super.key, required this.row, required this.accent});
  final Json row;
  final Color accent;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final sla = row.date('slaResolveBy');
    final late = sla != null && sla.isBefore(DateTime.now());
    return TileCard(
      icon: Iconsax.shield_search,
      iconColor: accent,
      title: '${row.str('reportNumber') ?? ''} · ${row.str('categoryLabel') ?? tr.code(row.str('serviceArea'))}',
      subtitle: row.str('description'),
      trailing: StatusChip(row.str('status')),
      onTap: () async {
        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => IssueDetailScreen(issueId: row.str('id')!)));
        // The case may have been taken, moved or closed in the detail screen.
        if (context.mounted) ref.invalidate(sheqDeskProvider);
      },
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        if (row.str('severity') != null) Tag(tr.code(row.str('severity')), color: statusColor(context, row.str('severity')), icon: Iconsax.danger),
        if (row.str('location') != null) Tag(row.str('location')!, color: Accents.slate, icon: Iconsax.location),
        if (sla != null) Tag('SLA ${fmtDateTime(sla, lang: tr.lang)}', color: late ? Accents.red : Accents.slate, icon: Iconsax.timer_1),
        Tag(fmtAgo(row.date('createdAt')), color: Accents.slate, icon: Iconsax.clock),
      ]),
    );
  }
}

class _TrendBars extends StatelessWidget {
  const _TrendBars({required this.rows});
  final List<Json> rows;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final max = rows.fold<num>(1, (m, r) => [(r.number('incidents') ?? 0), (r.number('nearMisses') ?? 0), m].reduce((a, b) => a > b ? a : b));
    return SectionCard(
      child: SizedBox(
        height: 130,
        child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
          for (final r in rows)
            Expanded(
              child: Column(mainAxisAlignment: MainAxisAlignment.end, children: [
                Row(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [
                  for (final (key, color) in [('incidents', Accents.red), ('nearMisses', Accents.amber)])
                    TweenAnimationBuilder<double>(
                      tween: Tween(begin: 0, end: (r.number(key) ?? 0) / max * 90),
                      duration: const Duration(milliseconds: 800),
                      curve: Curves.easeOutCubic,
                      builder: (_, h, _) => Container(width: 9, height: h + 2, margin: const EdgeInsets.symmetric(horizontal: 2), decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(4))),
                    ),
                ]),
                const SizedBox(height: 6),
                Text(r.str('month') ?? '', style: TextStyle(fontSize: 11, color: scheme.onSurfaceVariant)),
              ]),
            ),
        ]),
      ),
    );
  }
}

class _Shortcut extends StatelessWidget {
  const _Shortcut({required this.label, required this.icon, required this.color, required this.onTap});
  final String label;
  final IconData icon;
  final Color color;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Pressable(
      onTap: onTap,
      child: Container(
        margin: const EdgeInsets.symmetric(horizontal: 4),
        padding: const EdgeInsets.symmetric(vertical: 12),
        decoration: BoxDecoration(
          color: scheme.surface,
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: scheme.outlineVariant.withValues(alpha: .5)),
        ),
        child: Column(children: [
          CircleAvatar(radius: 20, backgroundColor: color.withValues(alpha: .14), child: Icon(icon, color: color, size: 20)),
          const SizedBox(height: 6),
          Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
        ]),
      ),
    );
  }
}
