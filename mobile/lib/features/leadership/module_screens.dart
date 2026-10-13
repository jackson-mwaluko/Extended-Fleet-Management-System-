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
import '../admin/drivers_screen.dart';
import '../ops/approvals_tab.dart';
import '../ops/fleet_board_tab.dart';
import '../ops/ops_data.dart';
import '../ops/ops_overview_tab.dart';
import '../sheq/sheq_desk_tab.dart';
import '../workshop/workshop_tabs.dart';
import '../compliance/compliance_data.dart';
import '../compliance/compliance_home_tab.dart';

/// Opens the screen behind a Pulse module card. Modules with a full mobile
/// screen go there; the rest get a detail view built from the executive
/// payload plus the morning brief.
void openModule(BuildContext context, WidgetRef ref, String key, Json data) {
  final session = ref.read(sessionProvider);
  final tr = ref.read(trProvider);
  Widget screen;
  switch (key) {
    case 'fleet':
      screen = session.can('fleet.myfleet.view')
          ? const FleetBoardTab(showGreeting: false)
          : session.can('fleet.dashboard.view')
              ? const OpsOverviewTab()
              : ModuleDetailScreen(title: tr('Fleet'), icon: Iconsax.truck, color: Accents.blue, metrics: data);
    case 'workshop':
      screen = const WorkshopOverviewTab();
    case 'sheq':
      screen = const SheqDeskTab();
    case 'people':
      screen = const DriversScreen();
    case 'compliance':
      screen = canViewCompliance(session) ? const ComplianceHomeTab(standalone: true) : ComplianceModuleScreen(data: data);
    case 'ict':
      screen = IctModuleScreen(data: data);
    default:
      screen = ModuleDetailScreen(title: tr.code(key), icon: Iconsax.element_3, color: Accents.slate, metrics: data);
  }
  Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
}

/// Opens the list behind a "Needs attention" row on Pulse.
void openAttention(BuildContext context, WidgetRef ref, Json item, Json modules) {
  final tr = ref.read(trProvider);
  final key = item.str('key');
  switch (key) {
    case 'workshopReleases':
      openModule(context, ref, 'workshop', modules.obj('workshop') ?? const {});
    case 'documents30':
      openModule(context, ref, 'compliance', modules.obj('compliance') ?? const {});
    case 'ictTracking':
      openModule(context, ref, 'ict', modules.obj('ict') ?? const {});
    case 'financeApprovals':
      Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ApprovalsTab()));
    case 'borderDelays' || 'criticalExceptions' || 'fuelExceptions':
      Navigator.of(context).push(MaterialPageRoute(builder: (_) => BriefListScreen(listKey: key!, title: item.str('label') ?? tr.code(key))));
    default:
      showMessage(context, tr('Open the web app for the full detail of this item.'));
  }
}

String _words(String key) =>
    key.replaceAllMapped(RegExp(r'([a-z])([A-Z0-9])'), (m) => '${m[1]} ${m[2]}').replaceAll('Percent', '%').replaceFirstMapped(RegExp(r'^.'), (m) => m[0]!.toUpperCase());

/// Every number a module reports, as tiles. Used for modules without a
/// dedicated mobile screen.
class ModuleDetailScreen extends ConsumerWidget {
  const ModuleDetailScreen({super.key, required this.title, required this.icon, required this.color, required this.metrics, this.children = const []});
  final String title;
  final IconData icon;
  final Color color;
  final Json metrics;
  final List<Widget> children;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final numbers = metrics.entries.where((e) => e.value is num || (e.value is String && num.tryParse(e.value as String) != null)).toList();
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
        if (numbers.isNotEmpty)
          KpiGrid(children: [
            for (final e in numbers)
              KpiTile(
                label: tr(_words(e.key)),
                value: e.value is num ? e.value as num : num.parse(e.value as String),
                suffix: e.key.endsWith('Percent') ? '%' : '',
                compact: e.key.toLowerCase().contains('cost') || e.key.toLowerCase().contains('amount'),
                icon: icon,
                color: color,
              ),
          ]),
        ...children,
      ]),
    );
  }
}

/// Compliance: the full status breakdown and documents expiring in 30 days.
class ComplianceModuleScreen extends ConsumerWidget {
  const ComplianceModuleScreen({super.key, required this.data});
  final Json data;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final brief = ref.watch(morningBriefProvider);
    final rows = [
      ('compliant', tr('Compliant'), Accents.green, Iconsax.tick_circle),
      ('expiring', tr('Expiring'), Accents.amber, Iconsax.timer_1),
      ('expired', tr('Expired'), Accents.red, Iconsax.close_circle),
      ('missing', tr('Missing'), Accents.red, Iconsax.document_text),
      ('unverified', tr('Unverified'), Accents.violet, Iconsax.search_status),
      ('rejected', tr('Rejected'), Accents.red, Iconsax.danger),
      ('dispatchHold30', tr('Dispatch holds (30 days)'), Accents.slate, Iconsax.lock),
    ].where((r) => data.number(r.$1) != null).toList();
    final docs = brief.value?.list('documents30') ?? const <Json>[];
    var i = 0;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Compliance'))),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(morningBriefProvider.future).then((_) {}),
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
          HeroHeader(
            subtitle: tr('Fleet documents'),
            title: '${fmtNum(data.number('compliantPercent'), decimals: 0)}% ${tr('compliant')}',
            bottom: Wrap(spacing: 8, runSpacing: 8, children: [
              HeroStat(icon: Iconsax.document_text, text: '${fmtNum(data.number('assets'), decimals: 0)} ${tr('documents tracked')}'),
              HeroStat(icon: Iconsax.timer_1, text: '${fmtNum(data.number('documents30'), decimals: 0)} ${tr('expire in 30 days')}'),
            ]),
          ),
          SectionHeader(tr('Status')),
          SectionCard(
            child: Column(children: [
              for (final (key, label, color, icon) in rows)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(children: [
                    Icon(icon, size: 18, color: color),
                    const SizedBox(width: 10),
                    Expanded(child: Text(label, style: const TextStyle(fontWeight: FontWeight.w600))),
                    SizedBox(
                      width: 90,
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(6),
                        child: TweenAnimationBuilder<double>(
                          tween: Tween(begin: 0, end: ((data.number('${key}Percent') ?? 0) / 100).clamp(0, 1).toDouble()),
                          duration: const Duration(milliseconds: 800),
                          builder: (_, v, _) => LinearProgressIndicator(value: v, minHeight: 8, color: color, backgroundColor: color.withValues(alpha: .1)),
                        ),
                      ),
                    ),
                    SizedBox(width: 44, child: Text(fmtNum(data.number(key), decimals: 0), textAlign: TextAlign.end, style: const TextStyle(fontWeight: FontWeight.w800))),
                  ]),
                ),
            ]),
          ).animateIn(i++),
          SectionHeader(tr('Expiring within 30 days'), count: docs.length),
          if (brief.isLoading) const LinearProgressIndicator(),
          if (!brief.isLoading && docs.isEmpty) EmptyView(title: tr('Nothing expiring soon'), icon: Iconsax.tick_circle),
          for (final d in docs.take(60))
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: TileCard(
                icon: Iconsax.document_text,
                iconColor: (d.number('daysRemaining') ?? 99) <= 7 ? Accents.red : Accents.amber,
                title: [d.str('typeLabel') ?? d.str('label') ?? tr.code(d.str('kind') ?? d.str('typeCode'))].whereType<String>().join(),
                subtitle: [
                  d.obj('vehicle')?.str('registrationNumber') ?? d.obj('trailer')?.str('registrationNumber') ?? d.str('ownerLabel'),
                  tr.code(d.str('ownerType')),
                  if (d.date('expiryDate') != null) fmtDateTime(d.date('expiryDate'), lang: tr.lang).split(',').first,
                ].whereType<String>().join(' · '),
                trailing: Tag('${d.number('daysRemaining')?.round() ?? '—'} ${tr('days')}', color: (d.number('daysRemaining') ?? 99) <= 7 ? Accents.red : Accents.amber),
              ).animateIn(i++),
            ),
        ]),
      ),
    );
  }
}

/// ICT: open issues and which trackers are offline.
class IctModuleScreen extends ConsumerWidget {
  const IctModuleScreen({super.key, required this.data});
  final Json data;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final brief = ref.watch(morningBriefProvider);
    final tracking = brief.value?.obj('ictTracking');
    final offline = tracking?.list('offlineItems') ?? const <Json>[];
    var i = 0;
    return Scaffold(
      appBar: AppBar(title: const Text('ICT')),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(morningBriefProvider.future).then((_) {}),
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
          KpiGrid(children: [
            KpiTile(label: tr('Open issues'), value: data.number('openIssues'), icon: Iconsax.message_question, color: Accents.blue),
            KpiTile(label: tr('Critical'), value: data.number('criticalIssues'), icon: Iconsax.danger, color: Accents.red),
            KpiTile(
              label: tr('Trackers online'),
              value: data.number('trackingHealthy') ?? tracking?.number('healthy'),
              icon: Iconsax.radar_2,
              color: Accents.green,
              caption: '${tr('of')} ${fmtNum(data.number('trackingTotal') ?? tracking?.number('total'), decimals: 0)}',
            ),
            KpiTile(label: tr('Assets needing attention'), value: data.number('assetsAttention'), icon: Iconsax.cpu_setting, color: Accents.amber),
            KpiTile(label: tr('Expiring licences'), value: data.number('expiringLicenses'), icon: Iconsax.key, color: Accents.violet),
            KpiTile(label: tr('ICT score'), value: data.number('score'), suffix: '%', icon: Iconsax.chart_success, color: Accents.teal),
          ]),
          if ((data.number('trackingTotal') ?? 0) == 0)
            Padding(
              padding: const EdgeInsets.only(top: 14),
              child: AlertStrip(message: tr('No GPS trackers are registered yet, so tracking health shows 0/0. Trackers are added as ICT assets linked to trucks.')),
            ),
          SectionHeader(tr('Offline trackers'), count: offline.length),
          if (brief.isLoading) const LinearProgressIndicator(),
          if (!brief.isLoading && offline.isEmpty) EmptyView(title: tr('No trackers offline'), icon: Iconsax.radar_2),
          for (final t in offline.take(60))
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: TileCard(
                icon: Iconsax.radar_2,
                iconColor: Accents.red,
                title: t.str('registrationNumber') ?? t.obj('vehicle')?.str('registrationNumber') ?? t.str('assetCode') ?? t.str('name') ?? '',
                subtitle: t.date('lastTelemetryAt') == null ? tr('Never reported') : '${tr('Last seen')} ${fmtAgo(t.date('lastTelemetryAt'))}',
              ).animateIn(i++),
            ),
        ]),
      ),
    );
  }
}

/// A morning-brief list (border delays, critical exceptions, fuel exceptions).
class BriefListScreen extends ConsumerWidget {
  const BriefListScreen({super.key, required this.listKey, required this.title});
  final String listKey;
  final String title;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: AsyncBody<Json?>(
        value: ref.watch(morningBriefProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(morningBriefProvider.future).then((_) {}),
        builder: (brief) {
          final rows = brief?.list(listKey) ?? const <Json>[];
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            if (brief == null) AlertStrip(message: tr('This list is not available for your role.')),
            if (brief != null && rows.isEmpty) EmptyView(title: tr('Nothing here'), icon: Iconsax.like_1),
            for (var i = 0; i < rows.length; i++)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: TileCard(
                  icon: switch (listKey) { 'borderDelays' => Iconsax.flag, 'fuelExceptions' => Iconsax.gas_station, _ => Iconsax.danger },
                  iconColor: listKey == 'criticalExceptions' ? Accents.red : Accents.amber,
                  title: rows[i].str('number') ?? rows[i].str('title') ?? rows[i].str('registrationNumber') ?? '',
                  subtitle: [rows[i].str('module') == null ? null : tr.code(rows[i].str('module')), rows[i].str('detail') ?? rows[i].str('reason'), rows[i].str('route')]
                      .whereType<String>()
                      .join(' · '),
                  trailing: rows[i].str('status') == null ? null : StatusChip(rows[i].str('status')),
                ).animateIn(i),
              ),
          ]);
        },
      ),
    );
  }
}
