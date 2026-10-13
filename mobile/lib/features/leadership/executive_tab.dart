import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../ops/ops_overview_tab.dart' show HoldBars;
import 'leadership_data.dart';
import 'module_screens.dart';
import '../common/sync_status.dart';

/// GCEO / GM pulse (GET /dashboard/executive). Modules the user may not see
/// are simply absent from the payload, so every section is optional.
class ExecutiveTab extends ConsumerWidget {
  const ExecutiveTab({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Scaffold(
      // The quick summary shows while the full dashboard (readiness, finance)
      // is still being computed on the server.
      body: AsyncBody<Json>(
        immersive: true,
        value: _bestOf(
          ref.watch(executiveProvider),
          ref.watch(executiveQuickProvider),
        ),
        resource: executiveFullResource,
        provider: executiveProvider,
        onRefresh: () => ref.refresh(executiveProvider.future),
        builder: (data) => _ExecutiveBody(data: data),
      ),
    );
  }
}

AsyncValue<Json> _bestOf(AsyncValue<Json> full, AsyncValue<Json> quick) {
  if (full.hasValue) return full;
  if (quick.hasValue) return quick;
  return full;
}

class _ExecutiveBody extends ConsumerWidget {
  const _ExecutiveBody({required this.data});
  final Json data;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final headline = data.obj('headline') ?? const {};
    final modules = data.obj('modules') ?? const {};
    final fleet = modules.obj('fleet');
    final healthy = data.str('overall') == 'healthy';
    final holdKeys = [
      'workshopHold',
      'complianceHold',
      'sheqHold',
      'driverHold',
      'ictHold',
    ];
    final totalHolds = holdKeys.fold<num>(
      0,
      (s, k) => s + (headline.number(k) ?? 0),
    );
    final attention = [...data.list('attention')]
      ..sort(
        (a, b) => _rank(a.str('severity')).compareTo(_rank(b.str('severity'))),
      );
    final priority = attention
        .where(
          (a) =>
              a.str('key') != 'financeApprovals' &&
              {'critical', 'warning'}.contains(a.str('severity')),
        )
        .length;
    final readiness = fleet?.number('readinessPercent');
    final management = data.obj('finance')?.obj('management');
    final companies = data.list('companyComparison');
    var i = 0;

    return AuroraListView(
      children: [
        GreetingHero(
          page: tr('Group pulse'),
          actions: const [AlertsBell(onHero: true)],
          bottom: Row(
            children: [
              Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 6,
                    ),
                    decoration: BoxDecoration(
                      color: (healthy ? Accents.green : Accents.amber)
                          .withValues(alpha: .9),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          healthy ? Iconsax.tick_circle : Iconsax.danger,
                          size: 15,
                          color: Colors.white,
                        ),
                        const SizedBox(width: 6),
                        Text(
                          healthy ? tr('All healthy') : tr('Needs attention'),
                          style: const TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.w800,
                            fontSize: 12.5,
                          ),
                        ),
                      ],
                    ),
                  )
                  .animate(
                    onPlay: (c) => healthy ? null : c.repeat(reverse: true),
                  )
                  .fade(begin: 1, end: healthy ? 1 : .65, duration: 900.ms),
              const SizedBox(width: 8),
              if (data.obj('scope')?.str('label') != null)
                Flexible(
                  child: HeroStat(
                    icon: Iconsax.building_4,
                    text: data.obj('scope')!.str('label')!,
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        KpiGrid(
          children: [
            KpiTile(
              label: tr('Fleet in service'),
              value: headline.number('fleet'),
              icon: Iconsax.truck,
              color: Accents.blue,
              caption: fleet == null
                  ? null
                  : '${fmtNum(fleet.number('onTrip'), decimals: 0)} ${tr('on trip')} · ${fmtNum(fleet.number('delayed'), decimals: 0)} ${tr('delayed')}',
            ),
            KpiTile(
              label: tr('Overall readiness'),
              value: data.flag('readinessPending') ? null : readiness,
              suffix: '%',
              icon: Iconsax.shield_tick,
              color: Accents.green,
            ),
            KpiTile(
              label: tr('Active holds'),
              value: totalHolds,
              icon: Iconsax.lock,
              color: Accents.amber,
            ),
            KpiTile(
              label: tr('Priority exceptions'),
              value: priority,
              icon: Iconsax.danger,
              color: Accents.red,
            ),
          ],
        ),
        if (readiness != null) ...[
          const SizedBox(height: 12),
          _ReadinessRing(
            percent: readiness.toDouble(),
            ready: fleet?.number('ready'),
            total: fleet?.number('total'),
          ).animateIn(i++),
        ],
        if (totalHolds > 0) ...[
          SectionHeader(tr('Hold mix')),
          HoldBars(
            holds: {
              for (final k in holdKeys)
                if (headline.number(k) != null)
                  k.replaceAll('Hold', ''): headline.number(k),
            },
            total: headline.number('fleet') ?? 0,
          ).animateIn(i++),
        ],
        if (attention.isNotEmpty) ...[
          SectionHeader(
            tr('Needs attention'),
            count: attention.where((a) => (a.number('value') ?? 1) != 0).length,
          ),
          for (final item in attention)
            if (item['value'] != 0)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: TileCard(
                  icon: _attentionIcon(item.str('key')),
                  iconColor: _severityColor(item.str('severity')),
                  title: item.str('label') ?? '',
                  trailing: Text(
                    '${item['value'] ?? ''}',
                    style: TextStyle(
                      fontWeight: FontWeight.w900,
                      fontSize: 18,
                      color: _severityColor(item.str('severity')),
                    ),
                  ),
                  onTap: () => openAttention(context, ref, item, modules),
                ).animateIn(i++),
              ),
        ],
        SectionHeader(tr('Modules')),
        _ModuleGrid(modules: modules),
        if (management != null) ...[
          SectionHeader(
            '${tr('Finance')} · ${management.obj('period')?.str('label') ?? 'MTD'}',
          ),
          _FinanceStrip(management: management).animateIn(i++),
        ],
        if (companies.length > 1) ...[
          SectionHeader(tr('Company comparison'), count: companies.length),
          for (final row in companies)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: _CompanyRow(row: row).animateIn(i++),
            ),
          Text(
            tr('Tap a company to focus the whole app on it.'),
            style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
          ),
        ],
      ],
    );
  }
}

int _rank(String? s) => switch (s) {
  'critical' => 0,
  'warning' => 1,
  'info' => 2,
  _ => 3,
};

Color _severityColor(String? s) => switch (s) {
  'critical' => Accents.red,
  'warning' => Accents.amber,
  'healthy' => Accents.green,
  _ => Accents.blue,
};

IconData _attentionIcon(String? key) => switch (key) {
  'criticalExceptions' => Iconsax.danger,
  'borderDelays' => Iconsax.flag,
  'fuelExceptions' => Iconsax.gas_station,
  'workshopReleases' => Iconsax.setting_2,
  'documents30' => Iconsax.document_text,
  'ictTracking' => Iconsax.radar_2,
  'financeApprovals' => Iconsax.wallet_check,
  _ => Iconsax.info_circle,
};

class _ReadinessRing extends ConsumerWidget {
  const _ReadinessRing({required this.percent, this.ready, this.total});
  final double percent;
  final num? ready;
  final num? total;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final color = percent >= 80
        ? Accents.green
        : (percent >= 60 ? Accents.amber : Accents.red);
    return SectionCard(
      child: Row(
        children: [
          SizedBox(
            width: 96,
            height: 96,
            child: TweenAnimationBuilder<double>(
              tween: Tween(begin: 0, end: percent / 100),
              duration: const Duration(milliseconds: 1200),
              curve: Curves.easeOutCubic,
              builder: (_, v, _) => Stack(
                alignment: Alignment.center,
                children: [
                  SizedBox.expand(
                    child: CircularProgressIndicator(
                      value: v,
                      strokeWidth: 10,
                      strokeCap: StrokeCap.round,
                      color: color,
                      backgroundColor: color.withValues(alpha: .12),
                    ),
                  ),
                  Text(
                    '${(v * 100).round()}%',
                    style: const TextStyle(
                      fontWeight: FontWeight.w900,
                      fontSize: 22,
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(width: 18),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  tr('Fleet readiness'),
                  style: const TextStyle(
                    fontWeight: FontWeight.w800,
                    fontSize: 16,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  '${fmtNum(ready, decimals: 0)} / ${fmtNum(total, decimals: 0)} ${tr('trucks ready to dispatch')}',
                  style: TextStyle(
                    color: Theme.of(context).colorScheme.onSurfaceVariant,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _ModuleGrid extends ConsumerWidget {
  const _ModuleGrid({required this.modules});
  final Json modules;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final cards = <Widget>[];
    final fleet = modules.obj('fleet');
    if (fleet != null) {
      cards.add(
        _ModuleCard(
          onTap: () => openModule(context, ref, 'fleet', fleet),
          icon: Iconsax.truck,
          color: Accents.blue,
          title: tr('Fleet'),
          lines: [
            (
              fmtNum(fleet.number('deliveriesToday'), decimals: 0),
              tr('deliveries today'),
            ),
            (
              fmtNum(fleet.number('borderDelays'), decimals: 0),
              tr('border delays'),
            ),
            (
              fmtNum(fleet.number('fuelExceptions'), decimals: 0),
              tr('fuel exceptions'),
            ),
          ],
        ),
      );
    }
    final workshop = modules.obj('workshop');
    if (workshop != null) {
      cards.add(
        _ModuleCard(
          onTap: () => openModule(context, ref, 'workshop', workshop),
          icon: Iconsax.setting_2,
          color: Accents.amber,
          title: tr('Workshop'),
          lines: [
            (fmtNum(workshop.number('openJobs'), decimals: 0), tr('open jobs')),
            (
              fmtNum(workshop.number('safetyCritical'), decimals: 0),
              tr('safety critical'),
            ),
            (fmtMoneyCompact(workshop.number('mtdCost')), tr('cost MTD')),
          ],
        ),
      );
    }
    final compliance = modules.obj('compliance');
    if (compliance != null) {
      cards.add(
        _ModuleCard(
          onTap: () => openModule(context, ref, 'compliance', compliance),
          icon: Iconsax.document_text,
          color: Accents.violet,
          title: tr('Compliance'),
          lines: [
            (
              '${fmtNum(compliance.number('compliantPercent'), decimals: 0)}%',
              tr('compliant'),
            ),
            (
              fmtNum(compliance.number('expiring'), decimals: 0),
              tr('expiring'),
            ),
            (fmtNum(compliance.number('expired'), decimals: 0), tr('expired')),
          ],
        ),
      );
    }
    final sheq = modules.obj('sheq');
    if (sheq != null) {
      cards.add(
        _ModuleCard(
          onTap: () => openModule(context, ref, 'sheq', sheq),
          icon: Iconsax.shield_tick,
          color: Accents.red,
          title: 'SHEQ',
          lines: [
            (fmtNum(sheq.number('openCases'), decimals: 0), tr('open cases')),
            (fmtNum(sheq.number('criticalOpen'), decimals: 0), tr('critical')),
            (
              fmtNum(sheq.number('overdueCapa'), decimals: 0),
              tr('overdue CAPA'),
            ),
          ],
        ),
      );
    }
    final people = modules.obj('people');
    if (people != null) {
      cards.add(
        _ModuleCard(
          onTap: () => openModule(context, ref, 'people', people),
          icon: Iconsax.people,
          color: Accents.teal,
          title: tr('Drivers'),
          lines: [
            (
              fmtNum(people.number('activeDrivers'), decimals: 0),
              tr('active drivers'),
            ),
            (
              fmtNum(people.number('driversOnTrip'), decimals: 0),
              tr('on trip'),
            ),
            (
              '${fmtNum(people.number('driverUtilizationPercent'), decimals: 0)}%',
              tr('utilisation'),
            ),
          ],
        ),
      );
    }
    final ict = modules.obj('ict');
    if (ict != null) {
      cards.add(
        _ModuleCard(
          onTap: () => openModule(context, ref, 'ict', ict),
          icon: Iconsax.cpu_setting,
          color: Accents.slate,
          title: 'ICT',
          lines: [
            (fmtNum(ict.number('openIssues'), decimals: 0), tr('open issues')),
            (
              '${fmtNum(ict.number('trackingHealthy'), decimals: 0)}/${fmtNum(ict.number('trackingTotal'), decimals: 0)}',
              tr('trackers online'),
            ),
          ],
        ),
      );
    }
    if (cards.isEmpty) return const SizedBox.shrink();
    return GridView.count(
      crossAxisCount: 2,
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      padding: EdgeInsets.zero,
      mainAxisSpacing: 12,
      crossAxisSpacing: 12,
      childAspectRatio: 1.04,
      children: [for (var i = 0; i < cards.length; i++) cards[i].animateIn(i)],
    );
  }
}

class _ModuleCard extends StatelessWidget {
  const _ModuleCard({
    required this.icon,
    required this.color,
    required this.title,
    required this.lines,
    this.onTap,
  });
  final IconData icon;
  final Color color;
  final String title;
  final List<(String, String)> lines;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Pressable(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.all(13),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(22),
          gradient: LinearGradient(
            colors: [
              color.withValues(
                alpha: scheme.brightness == Brightness.dark ? .16 : .09,
              ),
              scheme.surface,
            ],
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
          ),
          border: Border.all(
            color: color.withValues(
              alpha: scheme.brightness == Brightness.dark ? .25 : .16,
            ),
          ),
          boxShadow: [
            BoxShadow(
              color: color.withValues(
                alpha: scheme.brightness == Brightness.dark ? .07 : .045,
              ),
              blurRadius: 18,
              offset: const Offset(0, 7),
            ),
          ],
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Container(
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(
                    color: color.withValues(alpha: .14),
                    borderRadius: BorderRadius.circular(13),
                  ),
                  child: Icon(icon, color: color, size: 19),
                ),
                const SizedBox(width: 9),
                Expanded(
                  child: Text(
                    title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontWeight: FontWeight.w800,
                      fontSize: 14,
                      color: scheme.onSurface,
                    ),
                  ),
                ),
                if (onTap != null)
                  Container(
                    width: 27,
                    height: 27,
                    decoration: BoxDecoration(
                      color: color.withValues(alpha: .12),
                      shape: BoxShape.circle,
                    ),
                    child: Icon(Iconsax.arrow_right_3, size: 14, color: color),
                  ),
              ],
            ),
            const SizedBox(height: 13),
            Container(height: 1, color: color.withValues(alpha: .13)),
            const SizedBox(height: 8),
            for (final (value, label) in lines)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 3),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    Flexible(
                      flex: 2,
                      child: Text(
                        value,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontWeight: FontWeight.w900,
                          fontSize: 13,
                          color: color,
                        ),
                      ),
                    ),
                    const SizedBox(width: 7),
                    Expanded(
                      child: Text(
                        label,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 11.5,
                          height: 1.15,
                          fontWeight: FontWeight.w500,
                          color: scheme.onSurfaceVariant,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _FinanceStrip extends ConsumerWidget {
  const _FinanceStrip({required this.management});
  final Json management;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final profit = management.str('resultType') != 'LOSS';
    return KpiGrid(
      children: [
        KpiTile(
          label: tr('Revenue'),
          value: management.number('revenue'),
          compact: true,
          prefix: 'TZS ',
          icon: Iconsax.money_recive,
          color: Accents.green,
        ),
        KpiTile(
          label: tr('Operating cost'),
          value: management.number('directOperatingExpenses'),
          compact: true,
          prefix: 'TZS ',
          icon: Iconsax.money_send,
          color: Accents.amber,
        ),
        KpiTile(
          label: tr('Operating result'),
          value: management.number('operatingResult'),
          compact: true,
          prefix: 'TZS ',
          icon: profit ? Iconsax.trend_up : Iconsax.trend_down,
          color: profit ? Accents.green : Accents.red,
        ),
        KpiTile(
          label: tr('Margin'),
          value: management.number('marginPercent'),
          decimals: 1,
          suffix: '%',
          icon: Iconsax.percentage_circle,
          color: Accents.violet,
        ),
      ],
    );
  }
}

class _CompanyRow extends ConsumerWidget {
  const _CompanyRow({required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final company = row.obj('company') ?? const {};
    final score = row.number('healthScore') ?? 0;
    final color = score >= 80
        ? Accents.green
        : (score >= 60 ? Accents.amber : Accents.red);
    return TileCard(
      icon: Iconsax.building_4,
      iconColor: AppTheme.parseHex(company.str('brandPrimary')),
      title: company.str('shortName') ?? company.str('name') ?? '',
      subtitle:
          '${fmtNum(row.number('activeTrips'), decimals: 0)} ${tr('active trips')} · ${fmtNum(row.number('readinessPercent'), decimals: 0)}% ${tr('ready')} · ${fmtNum(row.number('holds'), decimals: 0)} ${tr('holds')}',
      trailing: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            '${score.round()}',
            style: TextStyle(
              fontWeight: FontWeight.w900,
              fontSize: 20,
              color: color,
            ),
          ),
          Text(tr('health'), style: const TextStyle(fontSize: 11)),
        ],
      ),
      onTap: company.str('id') == null
          ? null
          : () async {
              await ref
                  .read(actingCompanyProvider.notifier)
                  .set(company.str('id'));
              if (context.mounted)
                showMessage(
                  context,
                  '${tr('Focused on')} ${company.str('shortName') ?? company.str('name')}',
                );
            },
    );
  }
}
