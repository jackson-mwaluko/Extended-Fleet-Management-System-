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

/// The Pulse modules as a horizontal carousel of large Bento cards: swipe
/// sideways, the next card peeks in from the right.
class _ModuleGrid extends ConsumerStatefulWidget {
  const _ModuleGrid({required this.modules});
  final Json modules;

  @override
  ConsumerState<_ModuleGrid> createState() => _ModuleGridState();
}

class _ModuleGridState extends ConsumerState<_ModuleGrid> {
  final _pages = PageController(viewportFraction: .76);
  int _page = 0;

  @override
  void dispose() {
    _pages.dispose();
    super.dispose();
  }

  List<_ModuleCard> _cards(Tr tr) {
    final modules = widget.modules;
    num n(Json m, String k) => m.number(k) ?? 0;
    String count(Json m, String k) => fmtNum(m.number(k), decimals: 0);
    double? ratio(num part, num whole) => whole > 0 ? (part / whole).clamp(0, 1).toDouble() : null;
    return [
      if (modules.obj('fleet') case final m?)
        _ModuleCard(
          module: 'fleet',
          data: m,
          icon: Iconsax.truck,
          color: Accents.blue,
          title: tr('Fleet'),
          headline: count(m, 'deliveriesToday'),
          headlineLabel: tr('deliveries today'),
          stats: [
            (count(m, 'borderDelays'), tr('border delays'), n(m, 'borderDelays') > 0),
            (count(m, 'fuelExceptions'), tr('fuel exceptions'), n(m, 'fuelExceptions') > 0),
          ],
        ),
      if (modules.obj('compliance') case final m?)
        _ModuleCard(
          module: 'compliance',
          data: m,
          icon: Iconsax.document_text,
          color: Accents.violet,
          title: tr('Compliance'),
          headline: '${fmtNum(n(m, 'compliantPercent'), decimals: 0)}%',
          headlineLabel: tr('compliant'),
          progress: ratio(n(m, 'compliantPercent'), 100),
          alert: n(m, 'compliantPercent') < 80,
          stats: [
            (count(m, 'expiring'), tr('expiring'), n(m, 'expiring') > 0),
            (count(m, 'expired'), tr('expired'), n(m, 'expired') > 0),
            (count(m, 'missing'), tr('missing'), n(m, 'missing') > 0),
          ],
        ),
      if (modules.obj('sheq') case final m?)
        _ModuleCard(
          module: 'sheq',
          data: m,
          icon: Iconsax.shield_tick,
          color: Accents.red,
          title: 'SHEQ',
          headline: count(m, 'openCases'),
          headlineLabel: tr('open cases'),
          stats: [
            (count(m, 'criticalOpen'), tr('critical'), n(m, 'criticalOpen') > 0),
            (count(m, 'overdueCapa'), tr('overdue CAPA'), n(m, 'overdueCapa') > 0),
          ],
        ),
      if (modules.obj('workshop') case final m?)
        _ModuleCard(
          module: 'workshop',
          data: m,
          icon: Iconsax.setting_2,
          color: Accents.amber,
          title: tr('Workshop'),
          headline: count(m, 'openJobs'),
          headlineLabel: tr('open jobs'),
          stats: [
            (count(m, 'safetyCritical'), tr('safety critical'), n(m, 'safetyCritical') > 0),
            (fmtMoneyCompact(m.number('mtdCost')), tr('cost MTD'), false),
          ],
        ),
      if (modules.obj('people') case final m?)
        _ModuleCard(
          module: 'people',
          data: m,
          icon: Iconsax.people,
          color: Accents.teal,
          title: tr('Drivers'),
          headline: count(m, 'activeDrivers'),
          headlineLabel: tr('active drivers'),
          progress: ratio(n(m, 'driverUtilizationPercent'), 100),
          stats: [
            (count(m, 'driversOnTrip'), tr('on trip'), false),
            ('${fmtNum(m.number('driverUtilizationPercent'), decimals: 0)}%', tr('utilisation'), false),
          ],
        ),
      if (modules.obj('ict') case final m?)
        _ModuleCard(
          module: 'ict',
          data: m,
          icon: Iconsax.cpu_setting,
          color: Accents.slate,
          title: 'ICT',
          headline: '${count(m, 'trackingHealthy')}/${count(m, 'trackingTotal')}',
          headlineLabel: tr('trackers online'),
          progress: ratio(n(m, 'trackingHealthy'), n(m, 'trackingTotal')),
          alert: n(m, 'trackingTotal') > 0 && n(m, 'trackingHealthy') < n(m, 'trackingTotal'),
          stats: [(count(m, 'openIssues'), tr('open issues'), n(m, 'openIssues') > 0)],
        ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final cards = _cards(tr);
    if (cards.isEmpty) return const SizedBox.shrink();
    // Card height follows the phone's text size so large text still fits.
    final scale = MediaQuery.textScalerOf(context).scale(1).clamp(1.0, 1.8);
    final height = 112 + 150 * scale;
    final ink = onInkSurface(context);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SizedBox(
        height: height,
        child: PageView.builder(
          controller: _pages,
          padEnds: false,
          itemCount: cards.length,
          onPageChanged: (p) => setState(() => _page = p),
          itemBuilder: (_, i) => Padding(
            padding: const EdgeInsets.only(right: 12),
            child: cards[i].animateIn(i),
          ),
        ),
      ),
      const SizedBox(height: 12),
      Row(mainAxisAlignment: MainAxisAlignment.center, children: [
        for (var i = 0; i < cards.length; i++)
          AnimatedContainer(
            duration: const Duration(milliseconds: 250),
            margin: const EdgeInsets.symmetric(horizontal: 3),
            width: i == _page ? 22 : 7,
            height: 7,
            decoration: BoxDecoration(
              color: i == _page ? ink : ink.withValues(alpha: .18),
              borderRadius: BorderRadius.circular(4),
            ),
          ),
      ]),
    ]);
  }
}

/// One module in the carousel: pastel Bento block, ink icon circle, a big
/// number with its label, an optional progress bar, and up to three figures
/// (red when they flag a problem).
class _ModuleCard extends ConsumerWidget {
  const _ModuleCard({
    required this.module,
    required this.data,
    required this.icon,
    required this.color,
    required this.title,
    required this.headline,
    required this.headlineLabel,
    this.stats = const [],
    this.progress,
    this.alert = false,
  });
  final String module;
  final Json data;
  final IconData icon;
  final Color color;
  final String title;
  final String headline;
  final String headlineLabel;

  /// (value, label, isProblem)
  final List<(String, String, bool)> stats;

  /// 0–1, for modules measured as a share (compliance, utilisation…).
  final double? progress;

  /// The headline itself is a problem (e.g. compliance below 80%).
  final bool alert;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    final ink = onInkSurface(context);
    final ground = inkSurface(context);
    final numberColor = alert ? Accents.red : ink;
    return Pressable(
      onTap: () => openModule(context, ref, module, data),
      child: Container(
        padding: const EdgeInsets.fromLTRB(18, 16, 18, 16),
        decoration: BoxDecoration(
          color: Color.alphaBlend(color.withValues(alpha: dark ? .22 : .16), ground),
          borderRadius: BorderRadius.circular(28),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(color: ink, shape: BoxShape.circle),
              child: Icon(icon, color: ground, size: 19),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16, color: ink)),
            ),
            Container(
              width: 32,
              height: 32,
              decoration: BoxDecoration(color: ground.withValues(alpha: dark ? .3 : .8), shape: BoxShape.circle),
              child: Icon(Iconsax.arrow_right_3, size: 16, color: ink),
            ),
          ]),
          const Spacer(),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(headline, maxLines: 1, style: headingStyle(40, color: numberColor, height: 1)),
          ),
          const SizedBox(height: 4),
          Text(headlineLabel, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: ink.withValues(alpha: .65))),
          if (progress != null) ...[
            const SizedBox(height: 10),
            ClipRRect(
              borderRadius: BorderRadius.circular(6),
              child: TweenAnimationBuilder<double>(
                tween: Tween(begin: 0, end: progress!),
                duration: const Duration(milliseconds: 900),
                curve: Curves.easeOutCubic,
                builder: (_, v, _) => LinearProgressIndicator(
                  value: v,
                  minHeight: 8,
                  color: alert ? Accents.red : ink,
                  backgroundColor: ground.withValues(alpha: dark ? .25 : .7),
                ),
              ),
            ),
          ],
          const SizedBox(height: 12),
          for (final (value, label, problem) in stats.take(3))
            Padding(
              padding: const EdgeInsets.only(top: 3),
              child: Row(children: [
                Container(width: 7, height: 7, decoration: BoxDecoration(color: problem ? Accents.red : ink.withValues(alpha: .35), shape: BoxShape.circle)),
                const SizedBox(width: 8),
                Text(value, style: TextStyle(fontWeight: FontWeight.w900, fontSize: 13, color: problem ? Accents.red : ink)),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: problem ? Accents.red : ink.withValues(alpha: .7))),
                ),
              ]),
            ),
        ]),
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
          prefix: '${management.str('revenueCurrency') ?? 'TZS'} ',
          icon: Iconsax.money_recive,
          color: Accents.green,
        ),
        KpiTile(
          label: tr('Operating cost'),
          value: management.number('directOperatingExpenses'),
          compact: true,
          prefix: '${management.str('currency') ?? 'TZS'} ',
          icon: Iconsax.money_send,
          color: Accents.amber,
        ),
        KpiTile(
          label: tr('Operating result'),
          value: management.number('operatingResult'),
          compact: true,
          prefix: '${management.str('currency') ?? 'TZS'} ',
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
