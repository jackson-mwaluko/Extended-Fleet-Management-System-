import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../leadership/leadership_data.dart';
import 'sync_status.dart';
import '../fuel/fuel_boards.dart';
import '../approvals/chain_widgets.dart';
import '../docs/doc_centre.dart';
import '../docs/e_office.dart';
import '../docs/e_office_workspace.dart';
import '../../core/session.dart';

/// My Work (GET /operations/desk): one list of what needs me — operations and,
/// with E-Office on, office work (signing, tasks, approvals) — what is overdue
/// and what is coming next. Works for every staff role.
class DeskTab extends ConsumerWidget {
  const DeskTab({super.key, this.title});
  final String? title;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final officeOn = ref.watch(sessionProvider).documentsOn;
    return Scaffold(
      body: AsyncBody<Json>(
        immersive: true,
        value: ref.watch(deskProvider),
        resource: deskResource,
        provider: deskProvider,
        onRefresh: () => ref.refresh(deskProvider.future),
        builder: (desk) {
          final summary = desk.obj('summary') ?? const {};
          final needs = desk.list('needsAction');
          final overdue = desk.list('overdue');
          final next = desk.list('comingNext');
          final today = desk.obj('timeBuckets')?.list('today') ?? next.where((item) => item.str('timeBucket') == 'TODAY').toList();
          final blocked = desk.list('blockedByMyDepartment');
          var i = 0;
          final waiting = summary.number('needsAction') ?? needs.length;
          void openItems(String title, List<Json> items) => showActionSheet<void>(context, title: title, builder: (_) => Column(
            children: [
              if (items.isEmpty) EmptyView(title: tr('All clear'), icon: Iconsax.tick_circle),
              for (final item in items) Padding(padding: const EdgeInsets.only(bottom: 8), child: DeskItemCard(item: item)),
            ],
          ));
          return AuroraListView(children: [
            GreetingHero(
              page: title ?? tr('My Work'),
              actions: const [FuelHeroAction(), AlertsBell(onHero: true)],
              stat: waiting,
              statLabel: waiting == 0 ? tr('All clear for now') : tr('need your action'),
            ),
            const SizedBox(height: 16),
            KpiGrid(children: [
              KpiTile(label: tr('Needs action'), value: waiting, icon: Iconsax.task_square, color: Accents.blue, onTap: () => openItems(tr('Needs action'), needs)),
              KpiTile(label: tr('Overdue'), value: summary.number('overdue') ?? overdue.length, icon: Iconsax.timer_1, color: Accents.red, onTap: () => openItems(tr('Overdue'), overdue)),
              KpiTile(label: tr('Today'), value: summary.number('today') ?? today.length, icon: Iconsax.calendar_1, color: Accents.teal, onTap: () => openItems(tr('Today'), today)),
              KpiTile(label: tr('Blocked by my team'), value: summary.number('blockedByMyDepartment') ?? blocked.length, icon: Iconsax.danger, color: Accents.amber, onTap: () => openItems(tr('Blocked by my team'), blocked)),
            ]),
            // Someone named on an expense approval chain approves from here.
            const Padding(padding: EdgeInsets.only(top: 12), child: PendingApprovalsCard(hideWhenEmpty: true)),
            // Office work is already in the lists below; these open the full views.
            if (officeOn)
              Padding(
                padding: const EdgeInsets.only(top: 12),
                child: Row(children: [
                  Expanded(child: OutlinedButton.icon(
                    onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const TasksScreen())),
                    icon: const Icon(Iconsax.task_square, size: 18),
                    label: Text(tr('My To-Do')),
                  )),
                  const SizedBox(width: 10),
                  Expanded(child: OutlinedButton.icon(
                    onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const OfficeWorkspaceScreen())),
                    icon: const Icon(Iconsax.briefcase, size: 18),
                    label: Text(tr('Office day')),
                  )),
                ]),
              ),
            if (needs.isEmpty && overdue.isEmpty && next.isEmpty && blocked.isEmpty)
              EmptyView(title: tr('All clear'), subtitle: tr('Nothing needs you right now.'), icon: Iconsax.like_1).animateIn(4),
            for (final (label, rows) in [(tr('Overdue'), overdue), (tr('Needs action'), needs), (tr('Blocked by my team'), blocked), (tr('Coming next'), next)])
              if (rows.isNotEmpty) ...[
                SectionHeader(label, count: rows.length),
                for (final item in rows.take(30)) Padding(padding: const EdgeInsets.only(bottom: 10), child: DeskItemCard(item: item).animateIn(i++)),
              ],
          ]);
        },
      ),
    );
  }
}

class DeskItemCard extends ConsumerWidget {
  const DeskItemCard({super.key, required this.item});
  final Json item;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final severity = (item.str('severity') ?? '').toUpperCase();
    final color = switch (severity) {
      'CRITICAL' => Accents.red,
      'ACTION_REQUIRED' || 'HIGH' || 'WARNING' => Accents.amber,
      _ => Accents.blue,
    };
    final due = item.date('dueAt');
    return TileCard(
      icon: _moduleIcon(item.str('module')),
      iconColor: color,
      title: item.str('title') ?? '—',
      subtitle: item.str('detail'),
      // Office items (tasks, signing, approvals) open their E-Office screen.
      onTap: (item.str('link') ?? '').startsWith('/doc-centre')
          ? () {
              if (!openOfficeLink(context, Uri.parse(item.str('link')!), ref.read(sessionProvider))) showMessage(context, tr('Open this one on the web.'));
            }
          : null,
      trailing: Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
        if (item.str('module') != null) Text(tr.code(item.str('module')), style: TextStyle(fontSize: 11, color: Theme.of(context).colorScheme.onSurfaceVariant)),
        const SizedBox(height: 4),
        Text(fmtAgo(item.date('at')), style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
      ]),
      footer: (item.flag('overdue') || due != null || item.str('suggestedAction') != null)
          ? Wrap(spacing: 6, runSpacing: 6, children: [
              if (item.flag('overdue')) Tag(tr('Overdue'), color: Accents.red, icon: Iconsax.timer_1),
              if (due != null) Tag('${tr('Due')} ${fmtDateTime(due, lang: tr.lang)}', color: Accents.slate, icon: Iconsax.calendar_1),
              if (item.str('suggestedAction') != null) Tag(item.str('suggestedAction')!, color: Accents.blue, icon: Iconsax.flash),
            ])
          : null,
    );
  }
}

IconData _moduleIcon(String? module) => switch ((module ?? '').toUpperCase()) {
      'FLEET' => Iconsax.truck,
      'SHEQ' => Iconsax.shield_tick,
      'WORKSHOP' => Iconsax.setting_2,
      'COMPLIANCE' => Iconsax.document_text,
      'ICT' => Iconsax.cpu_setting,
      'FINANCE' => Iconsax.wallet_money,
      'OFFICE' => Iconsax.briefcase,
      _ => Iconsax.task_square,
    };
