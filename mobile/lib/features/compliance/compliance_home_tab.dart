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
import '../common/sync_status.dart';
import 'closeout_screens.dart';
import 'compliance_actions_tab.dart';
import 'compliance_asset_screen.dart';
import 'compliance_data.dart';
import 'compliance_registers.dart';
import 'dispatch_check_screen.dart';
import 'insurance_review_screen.dart';
import 'new_assets.dart';

/// Opens the full compliance dashboard from another role's screen.
Future<void> openComplianceHome(BuildContext context) =>
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ComplianceHomeTab(standalone: true)));

/// The Compliance control centre, as on the web dashboard: how compliant the
/// fleet is, what expires when, what blocks dispatch and where to act.
class ComplianceHomeTab extends ConsumerWidget {
  const ComplianceHomeTab({super.key, this.standalone = false});

  /// Pushed from another role's screen rather than shown as a tab.
  final bool standalone;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final gates = ref.watch(complianceGateEventsProvider).value ?? const <Json>[];

    final body = AsyncBody<Json>(
      immersive: !standalone,
      value: ref.watch(complianceDashboardProvider),
      resource: complianceDashboardResource,
      provider: complianceDashboardProvider,
      onRefresh: () {
        ref.invalidate(newAssetsProvider);
        return ref.refresh(complianceDashboardProvider.future).then((_) {});
      },
      builder: (data) {
        final s = data.obj('summary') ?? const {};
        final policy = data.obj('policy') ?? const {};
        final percent = s.number('compliantPercent') ?? 0;
        void push(Widget screen) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
        void registers(String owner, [String? status]) => push(ComplianceRegistersScreen(initialOwner: owner, initialStatus: status));
        var i = 0;

        final stats = Wrap(spacing: 8, runSpacing: 8, children: [
          HeroStat(icon: Iconsax.timer_1, text: '${tr('Min. validity')} ${fmtNum(policy.number('minimumValidityDays'), decimals: 0)} ${tr('days')}'),
          if (policy.flag('requireVerifiedDocuments')) HeroStat(icon: Iconsax.verify, text: tr('Verified documents required')),
        ]);

        final children = <Widget>[
          if (standalone)
            HeroHeader(subtitle: tr('Fleet compliance'), title: '${percent.round()}% ${tr('compliant')}', bottom: stats)
          else
            GreetingHero(
              page: tr('Compliance'),
              actions: const [AlertsBell(onHero: true)],
              stat: percent,
              statLabel: '% ${tr('compliant')}',
              progress: percent / 100,
              bottom: stats,
            ),
          if (data.flag('needsCompany')) ...[
            const SizedBox(height: 12),
            AlertStrip(message: tr('Select a company to see its compliance.'), tone: AlertTone.warning),
          ],
          const SizedBox(height: 14),
          _Shortcuts(children: [
            (tr('Registers'), Iconsax.document_text, Accents.blue, () => registers('VEHICLE')),
            (tr('Actions'), Iconsax.task_square, Accents.violet, () => push(const ComplianceActionsTab(standalone: true))),
            if (canSeeCloseouts(session)) (tr('Closeout'), Iconsax.flag, Accents.teal, () => push(const CloseoutListScreen())),
            // Only while the Compliance review stage is switched on (Fleet Settings).
            if (canDecideInsurance(session) && ref.watch(fleetFeaturesProvider).value?['complianceReviewEnabled'] != false) (tr('Insurance'), Iconsax.shield_tick, Accents.amber, () => push(const InsuranceReviewScreen())),
            if (canCheckDispatch(session)) (tr('Dispatch'), Iconsax.truck_tick, Accents.green, () => push(const DispatchCheckScreen())),
          ]),
          const SizedBox(height: 14),
          // New trucks, trailers and drivers still without documents.
          const NewAssetsStripe(),
          const SizedBox(height: 14),
          // Status mix bar, as on the web compliance dashboard.
          MixBar(
            title: tr('Compliance status mix'),
            trailing: fmtNum((s.number('trucks') ?? 0) + (s.number('trailers') ?? 0) + (s.number('drivers') ?? 0), decimals: 0),
            parts: [
              MixPart(tr('Compliant'), s.number('compliant') ?? 0, Accents.green),
              MixPart(tr('Expiring'), s.number('expiring') ?? 0, Accents.amber),
              MixPart(tr('Expired'), s.number('expired') ?? 0, Accents.red),
              MixPart(tr('Missing'), s.number('missing') ?? 0, Accents.red.withValues(alpha: .55)),
              MixPart(tr('Unverified'), s.number('unverified') ?? 0, Accents.blue),
              MixPart(tr('Rejected'), s.number('rejected') ?? 0, Accents.violet),
            ],
          ).animateIn(i++),
          const SizedBox(height: 10),
          // How many of each are compliant and how many are not (summary.byOwner;
          // older servers: counted from the register rows).
          for (final (key, owner, label, icon, color) in [
            ('trucks', 'VEHICLE', tr('Trucks'), Iconsax.truck, Accents.blue),
            ('trailers', 'TRAILER', tr('Trailers'), Iconsax.box, Accents.teal),
            ('drivers', 'DRIVER', tr('Drivers'), Iconsax.profile_2user, Accents.violet),
          ])
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: _OwnerSplitCard(
                label: label, icon: icon, color: color,
                split: s.obj('byOwner')?.obj(key) ?? _splitOf(data.list(key)),
                onTap: () => registers(owner),
              ).animateIn(i++),
            ),
          const SizedBox(height: 10),
          KpiGrid(children: [
            KpiTile(
              label: tr('Dispatch holds (30 days)'),
              value: s.number('renewalHold30'),
              icon: Iconsax.lock,
              color: Accents.red,
              highlight: (s.number('renewalHold30') ?? 0) > 0,
              caption: '${fmtNum(s.number('renewalHold30Percent'), decimals: 0)}% ${tr('of assets')}',
            ),
            KpiTile(
              label: tr('Awaiting verification'),
              value: s.number('unverifiedDocuments'),
              icon: Iconsax.search_status,
              color: Accents.amber,
              onTap: () => push(const ComplianceActionsTab(standalone: true)),
            ),
            KpiTile(label: tr('Expired documents'), value: s.number('overdueDocuments'), icon: Iconsax.close_circle, color: Accents.red, onTap: () => registers('VEHICLE', 'EXPIRED')),
            KpiTile(label: tr('Missing documents'), value: s.number('missingDocuments'), icon: Iconsax.document_forward, color: Accents.red, onTap: () => registers('VEHICLE', 'MISSING')),
          ]),
          const SizedBox(height: 14),
          MixBar(title: tr('Status mix'), parts: [
            MixPart(tr('Compliant'), s.number('compliant') ?? 0, Accents.green, onTap: () => registers('VEHICLE', 'COMPLIANT')),
            MixPart(tr('Expiring'), s.number('expiring') ?? 0, Accents.amber, onTap: () => registers('VEHICLE', 'EXPIRING')),
            MixPart(tr('Unverified'), s.number('unverified') ?? 0, Accents.violet, onTap: () => registers('VEHICLE', 'UNVERIFIED')),
            MixPart(tr('Rejected'), s.number('rejected') ?? 0, Accents.slate, onTap: () => registers('VEHICLE', 'REJECTED')),
            MixPart(tr('Expired'), s.number('expired') ?? 0, Accents.red, onTap: () => registers('VEHICLE', 'EXPIRED')),
            MixPart(tr('Missing'), s.number('missing') ?? 0, const Color(0xFF7F1D1D), onTap: () => registers('VEHICLE', 'MISSING')),
          ]).animateIn(i++),
          const SizedBox(height: 10),
          MixBar(title: tr('Expiry horizon'), parts: [
            MixPart(tr('Overdue'), s.number('overdueDocuments') ?? 0, Accents.red),
            MixPart('0–7 ${tr('days')}', s.number('due7') ?? 0, const Color(0xFFEA580C)),
            MixPart('8–14', s.number('due14') ?? 0, Accents.amber),
            MixPart('15–30', s.number('due30') ?? 0, const Color(0xFFCA8A04)),
            MixPart('31–60', s.number('due60') ?? 0, Accents.teal),
            MixPart('61–90', s.number('due90') ?? 0, Accents.blue),
          ]).animateIn(i++),
          if (data.list('operationReadiness').isNotEmpty) ...[
            SectionHeader(tr('Ready to dispatch, by operation')),
            for (final op in data.list('operationReadiness')) Padding(padding: const EdgeInsets.only(bottom: 8), child: _ReadinessCard(op: op).animateIn(i++)),
          ],
          if (data.list('upcoming').isNotEmpty) ...[
            SectionHeader(tr('Upcoming & overdue'), count: data.list('upcoming').length),
            for (final u in data.list('upcoming').take(12))
              Padding(padding: const EdgeInsets.only(bottom: 8), child: ExpiryTile(row: u).animateIn(i++)),
          ],
          if (data.list('topRiskKinds').isNotEmpty) ...[
            SectionHeader(tr('Top compliance risks')),
            SectionCard(
              child: Column(children: [
                for (final r in data.list('topRiskKinds'))
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 5),
                    child: Row(children: [
                      Expanded(child: Text(r.str('label') ?? tr.code(r.str('typeCode')), style: const TextStyle(fontWeight: FontWeight.w700))),
                      Tag('${r.number('count')?.round() ?? 0}', color: Accents.red),
                    ]),
                  ),
              ]),
            ).animateIn(i++),
          ],
          if (gates.isNotEmpty) ...[
            SectionHeader(tr('Recent dispatch blocks'), count: gates.length),
            for (final g in gates.take(8))
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: TileCard(
                  icon: Iconsax.lock,
                  iconColor: Accents.red,
                  title: '${tr.code(g.str('operation'))} · ${tr.code(g.str('gate'))}',
                  subtitle: asJsonList(g['blockers']).map((b) => b.str('message')).whereType<String>().take(2).join('\n'),
                  trailing: Text(fmtAgo(g.date('createdAt')), style: const TextStyle(fontSize: 12)),
                ).animateIn(i++),
              ),
          ],
        ];
        return standalone
            ? ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: children)
            : AuroraListView(children: children);
      },
    );

    return Scaffold(
      appBar: standalone ? AppBar(title: Text(tr('Compliance'))) : null,
      body: body,
    );
  }
}

/// A row of square shortcut buttons under the hero.
class _Shortcuts extends StatelessWidget {
  const _Shortcuts({required this.children});
  final List<(String, IconData, Color, VoidCallback)> children;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Row(children: [
      for (var i = 0; i < children.length; i++)
        Expanded(
          child: Pressable(
            onTap: children[i].$4,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 3),
              child: Column(children: [
                Container(
                  height: 52,
                  decoration: cardDecoration(context, tint: children[i].$3, radius: 18),
                  child: Center(child: Icon(children[i].$2, color: children[i].$3)),
                ),
                const SizedBox(height: 6),
                Text(children[i].$1, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: scheme.onSurface)),
              ]),
            ),
          ).animateIn(i),
        ),
    ]);
  }
}

class _ReadinessCard extends ConsumerWidget {
  const _ReadinessCard({required this.op});
  final Json op;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final parts = [('trucks', tr('Trucks'), Iconsax.truck), ('trailers', tr('Trailers'), Iconsax.box), ('drivers', tr('Drivers'), Iconsax.profile_2user)];
    final label = op.obj('trucks')?.str('label') ?? tr.code(op.str('operation'));
    return SectionCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(label, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
        const SizedBox(height: 8),
        for (final (key, name, icon) in parts)
          if (op.obj(key) case final p? when (p.number('total') ?? 0) > 0)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Row(children: [
                Icon(icon, size: 16),
                const SizedBox(width: 8),
                SizedBox(width: 70, child: Text(name, style: const TextStyle(fontWeight: FontWeight.w600))),
                Expanded(
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(6),
                    child: LinearProgressIndicator(
                      value: ((p.number('readyPercent') ?? 0) / 100).clamp(0, 1).toDouble(),
                      minHeight: 8,
                      color: (p.number('held') ?? 0) > 0 ? Accents.amber : Accents.green,
                      backgroundColor: Accents.slate.withValues(alpha: .15),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Text('${p.number('ready')?.round() ?? 0}/${p.number('total')?.round() ?? 0}', style: const TextStyle(fontWeight: FontWeight.w800)),
              ]),
            ),
      ]),
    );
  }
}

/// One document's upcoming or overdue expiry; opens its asset.
class ExpiryTile extends ConsumerWidget {
  const ExpiryTile({super.key, required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final days = row.number('daysLeft');
    final color = days == null || days < 0 ? Accents.red : days <= 7 ? const Color(0xFFEA580C) : days <= 30 ? Accents.amber : Accents.teal;
    final owner = row.str('ownerType');
    return TileCard(
      icon: owner == 'DRIVER' ? Iconsax.personalcard : owner == 'TRAILER' ? Iconsax.box : Iconsax.truck,
      iconColor: color,
      title: row.str('label') ?? tr.code(row.str('typeCode')),
      subtitle: [
        row.str('registrationNumber'),
        if (row.date('expiryDate') != null) fmtDateTime(row.date('expiryDate'), lang: tr.lang).split(',').first,
      ].whereType<String>().join(' · '),
      trailing: Tag(daysLeftText(days, tr.call) ?? '—', color: color),
      onTap: row.str('assetId') == null || owner == null ? null : () => openComplianceAsset(context, owner, row.str('assetId')!),
    );
  }
}

Json _splitOf(List<Json> rows) {
  final compliant = rows.where((r) => r.str('overallStatus') == 'COMPLIANT').length;
  return {
    'total': rows.length,
    'compliant': compliant,
    'notCompliant': rows.length - compliant,
    'blocked': rows.where((r) => (r.number('blockingCount') ?? 0) > 0).length,
  };
}

/// "Trucks 595 — 580 compliant · 15 not compliant · 14 blocked" with a green/red bar.
class _OwnerSplitCard extends ConsumerWidget {
  const _OwnerSplitCard({required this.label, required this.icon, required this.color, required this.split, required this.onTap});
  final String label;
  final IconData icon;
  final Color color;
  final Json split;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final total = (split.number('total') ?? 0).round();
    final ok = (split.number('compliant') ?? 0).round();
    final notOk = (split.number('notCompliant') ?? (total - ok)).round();
    final blocked = (split.number('blocked') ?? 0).round();
    final share = total == 0 ? 0.0 : ok / total;
    return TileCard(
      icon: icon,
      iconColor: color,
      title: '$label · ${fmtNum(total, decimals: 0)}',
      subtitle: '${fmtNum(ok, decimals: 0)} ${tr('compliant')} · ${fmtNum(notOk, decimals: 0)} ${tr('not compliant')}${blocked > 0 ? ' · ${fmtNum(blocked, decimals: 0)} ${tr('blocked')}' : ''}',
      trailing: Text('${(share * 100).round()}%', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 18, color: notOk == 0 ? Accents.green : share >= .8 ? Accents.amber : Accents.red)),
      onTap: onTap,
      footer: ClipRRect(
        borderRadius: BorderRadius.circular(6),
        child: SizedBox(
          height: 8,
          child: TweenAnimationBuilder<double>(
            tween: Tween(begin: 0, end: share),
            duration: const Duration(milliseconds: 900),
            curve: Curves.easeOutCubic,
            builder: (_, v, _) => LinearProgressIndicator(value: v, minHeight: 8, color: Accents.green, backgroundColor: total == 0 ? scheme.surfaceContainerHighest : Accents.red.withValues(alpha: .55)),
          ),
        ),
      ),
    );
  }
}
