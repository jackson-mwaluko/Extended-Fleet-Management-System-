import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../common/sync_status.dart';
import 'compliance_asset_screen.dart';
import 'compliance_data.dart';
import 'new_assets.dart';

/// Truck, trailer and driver compliance registers: every asset with its
/// compliance %, status and next expiry, searchable and filterable.
class ComplianceRegistersScreen extends ConsumerStatefulWidget {
  const ComplianceRegistersScreen({super.key, this.initialOwner = 'VEHICLE', this.initialStatus, this.asTab = false});
  final String initialOwner;
  final String? initialStatus;

  /// Shown as a bottom-bar tab (room for the nav bar, alerts in the app bar).
  final bool asTab;

  @override
  ConsumerState<ComplianceRegistersScreen> createState() => _ComplianceRegistersScreenState();
}

class _ComplianceRegistersScreenState extends ConsumerState<ComplianceRegistersScreen> {
  late String _owner = widget.initialOwner;
  late String _status = widget.initialStatus ?? 'ALL';
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(complianceDashboardProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Compliance registers')), actions: [if (widget.asTab) const AlertsBell()]),
      body: AsyncBody<Json>(
        value: value,
        skeletonHeader: false,
        resource: complianceDashboardResource,
        provider: complianceDashboardProvider,
        onRefresh: () => ref.refresh(complianceDashboardProvider.future).then((_) {}),
        builder: (data) {
          final all = data.list(switch (_owner) { 'TRAILER' => 'trailers', 'DRIVER' => 'drivers', _ => 'trucks' });
          final q = _query.toLowerCase();
          final searched = q.isEmpty
              ? all
              : all.where((r) => [r.str('registrationNumber'), r.str('name'), r.str('make'), r.str('chassisNumber'), r.str('phone'), r.str('coordinatorName'), r.str('employeeNumber')]
                  .any((v) => v?.toLowerCase().contains(q) ?? false)).toList();
          final counts = {'ALL': searched.length, for (final s in assetStatuses) s: searched.where((r) => assetDisplayStatus(r) == s).length};
          final rows = _status == 'ALL' ? searched : searched.where((r) => assetDisplayStatus(r) == _status).toList()
            ..sort((a, b) => (a.number('compliancePercent') ?? 0).compareTo(b.number('compliancePercent') ?? 0));
          var i = 0;
          return ListView(padding: EdgeInsets.fromLTRB(16, 4, 16, widget.asTab ? 130 : 40), children: [
            SegmentedButton<String>(
              segments: [
                ButtonSegment(value: 'VEHICLE', label: Text(tr('Trucks')), icon: const Icon(Iconsax.truck, size: 18)),
                ButtonSegment(value: 'TRAILER', label: Text(tr('Trailers')), icon: const Icon(Iconsax.box, size: 18)),
                ButtonSegment(value: 'DRIVER', label: Text(tr('Drivers')), icon: const Icon(Iconsax.profile_2user, size: 18)),
              ],
              selected: {_owner},
              showSelectedIcon: false,
              onSelectionChanged: (s) => setState(() => _owner = s.first),
            ),
            const SizedBox(height: 12),
            NewAssetsBanner(owner: _owner),
            SearchField(
              hint: _owner == 'DRIVER' ? tr('Search name, phone, truck or TC') : tr('Search plate, make or chassis'),
              onChanged: (v) => setState(() => _query = v.trim()),
            ),
            const SizedBox(height: 12),
            FilterPills<String>(
              options: ['ALL', ...assetStatuses],
              value: _status,
              counts: counts,
              label: (k) => k == 'ALL' ? tr('All') : tr.code(k),
              onChanged: (k) => setState(() => _status = k),
            ),
            const SizedBox(height: 12),
            if (rows.isEmpty) EmptyView(title: tr('Nothing matches'), icon: Iconsax.document_text),
            for (final r in rows.take(200)) Padding(padding: const EdgeInsets.only(bottom: 10), child: ComplianceAssetCard(row: r).animateIn(i++)),
          ]);
        },
      ),
    );
  }
}

/// One truck / trailer / driver in a register or "My compliance".
class ComplianceAssetCard extends ConsumerWidget {
  const ComplianceAssetCard({super.key, required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final owner = row.str('ownerType') ?? 'VEHICLE';
    final status = assetDisplayStatus(row);
    final color = complianceColor(context, status);
    final percent = row.number('compliancePercent') ?? 0;
    final problems = [
      ('expiredCount', 'expired', Accents.red),
      ('missingCount', 'missing', Accents.red),
      ('rejectedCount', 'rejected', Accents.red),
      ('unverifiedCount', 'unverified', Accents.violet),
      ('expiringCount', 'expiring', Accents.amber),
    ].where((p) => (row.number(p.$1) ?? 0) > 0);
    return TileCard(
      icon: owner == 'DRIVER' ? Iconsax.personalcard : owner == 'TRAILER' ? Iconsax.box : Iconsax.truck,
      iconColor: color,
      title: owner == 'DRIVER' ? assetTitle(row) : PlateChip.format(assetTitle(row)),
      subtitle: owner == 'DRIVER'
          ? [row.str('registrationNumber'), row.str('coordinatorName') == null ? null : 'TC ${row.str('coordinatorName')}'].whereType<String>().join(' · ')
          : [row.str('make'), row.str('model'), row.str('companyName')].whereType<String>().where((s) => s.isNotEmpty).join(' · '),
      trailing: StatusChip(status),
      onTap: row.str('id') == null ? null : () => openComplianceAsset(context, owner, row.str('id')!),
      footer: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Expanded(
            child: ClipRRect(
              borderRadius: BorderRadius.circular(6),
              child: LinearProgressIndicator(value: (percent / 100).clamp(0, 1).toDouble(), minHeight: 7, color: color, backgroundColor: color.withValues(alpha: .12)),
            ),
          ),
          const SizedBox(width: 10),
          Text('${percent.round()}%', style: const TextStyle(fontWeight: FontWeight.w800)),
        ]),
        const SizedBox(height: 8),
        Wrap(spacing: 6, runSpacing: 6, children: [
          for (final (key, label, c) in problems) Tag('${row.number(key)!.round()} ${tr(label)}', color: c),
          if (row.date('nextExpiryDate') != null)
            Tag('${tr('Next')} ${fmtDateTime(row.date('nextExpiryDate'), lang: tr.lang).split(',').first}', color: Accents.slate, icon: Iconsax.timer_1),
          if (blockingCountOf(row) > 0) Tag(tr('Blocks dispatch'), color: Accents.red, icon: Iconsax.lock),
        ]),
      ]),
    );
  }
}
