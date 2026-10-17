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
import 'closeout_screens.dart';
import 'compliance_asset_screen.dart';
import 'compliance_data.dart';
import 'dispatch_check_screen.dart';

Future<void> openMyCompliance(BuildContext context) =>
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => const MyComplianceScreen()));

enum _Kind { all, drivers, trucks, trailers }

const _kindType = {_Kind.drivers: 'DRIVER', _Kind.trucks: 'VEHICLE', _Kind.trailers: 'TRAILER'};

/// Text a search can match: names, plates, numbers and document names.
String _searchText(Json a) => [
      a.str('name'), a.str('registrationNumber'), a.str('employeeNumber'), a.str('licenceNumber'),
      a.str('passportNumber'), a.str('phone'), a.str('make'), a.str('model'), a.str('ownerName'),
      for (final it in a.list('items')) it.str('label'),
    ].whereType<String>().join(' ').toLowerCase().replaceAll(' ', '');

/// A driver's own truck, trailer and licence documents, or a TC's trucks:
/// what is valid, what expires soon and what would stop a dispatch.
class MyComplianceScreen extends ConsumerStatefulWidget {
  const MyComplianceScreen({super.key});

  @override
  ConsumerState<MyComplianceScreen> createState() => _MyComplianceScreenState();
}

class _MyComplianceScreenState extends ConsumerState<MyComplianceScreen> {
  _Kind _kind = _Kind.all;
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    return Scaffold(
      appBar: AppBar(title: Text(session.isDriver ? tr('My documents') : tr('My fleet compliance'))),
      body: AsyncBody<Json>(
        value: ref.watch(myComplianceProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(myComplianceProvider.future).then((_) {}),
        builder: (data) {
          final s = data.obj('summary') ?? const {};
          final assets = data.list('assets')
            ..sort((a, b) => (a.number('compliancePercent') ?? 0).compareTo(b.number('compliancePercent') ?? 0));
          final percent = s.number('compliantPercent') ?? 100;
          final holds = s.number('dispatchHold30')?.round() ?? 0;
          final q = _query.toLowerCase().replaceAll(' ', '');
          final searched = q.isEmpty ? assets : assets.where((a) => _searchText(a).contains(q)).toList();
          final counts = {
            for (final k in _Kind.values) k: k == _Kind.all ? searched.length : searched.where((a) => a.str('ownerType') == _kindType[k]).length,
          };
          final shown = _kind == _Kind.all ? searched : searched.where((a) => a.str('ownerType') == _kindType[_kind]).toList();
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            HeroHeader(
              subtitle: session.isDriver ? tr('My truck, trailer and licence') : tr('Trucks you run'),
              title: '${percent.round()}% ${tr('compliant')}',
              bottom: Wrap(spacing: 8, runSpacing: 8, children: [
                HeroStat(icon: Iconsax.truck, text: '${fmtNum(s.number('trucks'), decimals: 0)} ${tr('trucks')}'),
                if ((s.number('expiring') ?? 0) > 0) HeroStat(icon: Iconsax.timer_1, text: '${s.number('expiring')!.round()} ${tr('expiring')}'),
                if (holds > 0) HeroStat(icon: Iconsax.lock, text: '$holds ${tr('at risk of dispatch hold')}'),
              ]),
            ),
            if (holds > 0) ...[
              const SizedBox(height: 12),
              AlertStrip(
                tone: AlertTone.warning,
                message: session.isDriver
                    ? tr('Some documents expire within 30 days. Tell your coordinator so the truck is not held.')
                    : tr('Some trucks have documents expiring within 30 days and may be held at dispatch.'),
              ),
            ],
            const SizedBox(height: 12),
            Row(children: [
              if (canSeeCloseouts(session))
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const CloseoutListScreen())),
                    icon: const Icon(Iconsax.flag, size: 18),
                    label: Text(tr('Trip closeouts')),
                  ),
                ),
              if (canSeeCloseouts(session) && canCheckDispatch(session)) const SizedBox(width: 8),
              if (canCheckDispatch(session))
                Expanded(
                  child: FilledButton.tonalIcon(
                    onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const DispatchCheckScreen())),
                    icon: const Icon(Iconsax.truck_tick, size: 18),
                    label: Text(tr('Dispatch check')),
                  ),
                ),
            ]),
            if (assets.isEmpty)
              EmptyView(title: session.isDriver ? tr('No truck assigned to you yet') : tr('No trucks under you right now'), icon: Iconsax.truck)
            else ...[
              if (!session.isDriver) ...[
                const SizedBox(height: 16),
                SearchField(hint: tr('Search driver, truck or trailer'), onChanged: (v) => setState(() => _query = v.trim())),
                const SizedBox(height: 10),
                FilterPills<_Kind>(
                  options: _Kind.values,
                  value: _kind,
                  counts: counts,
                  label: (k) => switch (k) {
                    _Kind.all => tr('All'),
                    _Kind.drivers => tr('Drivers'),
                    _Kind.trucks => tr('Trucks'),
                    _Kind.trailers => tr('Trailers'),
                  },
                  onChanged: (k) => setState(() => _kind = k),
                ),
              ],
              if (shown.isEmpty) EmptyView(title: tr('Nothing matches your search'), icon: Iconsax.search_normal),
              for (final a in shown) Padding(padding: const EdgeInsets.only(top: 12), child: AwarenessAssetCard(key: ValueKey('${a.str('ownerType')}:${a.str('id')}'), asset: a).animateIn(i++)),
            ],
          ]);
        },
      ),
    );
  }
}

/// An asset with every document listed inline (drivers and TCs cannot open
/// the Compliance detail screen, so everything they need is here).
class AwarenessAssetCard extends ConsumerWidget {
  const AwarenessAssetCard({super.key, required this.asset});
  final Json asset;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final owner = asset.str('ownerType') ?? 'VEHICLE';
    final status = assetDisplayStatus(asset);
    final color = complianceColor(context, status);
    final items = asset.list('items').where((x) => x.str('status') != 'NOT_RECORDED' || x.obj('document') != null).toList();
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: cardDecoration(context, tint: color),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        InkWell(
          onTap: canViewCompliance(session) && asset.str('id') != null ? () => openComplianceAsset(context, owner, asset.str('id')!) : null,
          child: Row(children: [
            Icon(owner == 'DRIVER' ? Iconsax.personalcard : owner == 'TRAILER' ? Iconsax.box : Iconsax.truck, color: color),
            const SizedBox(width: 10),
            Expanded(
              child: Text(owner == 'DRIVER' ? assetTitle(asset) : PlateChip.format(assetTitle(asset)), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
            ),
            Text('${(asset.number('compliancePercent') ?? 0).round()}%', style: TextStyle(fontWeight: FontWeight.w900, color: color)),
            const SizedBox(width: 8),
            StatusChip(status),
          ]),
        ),
        const Divider(height: 20),
        for (final item in items)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 5),
            child: Row(children: [
              Container(width: 8, height: 8, decoration: BoxDecoration(color: complianceColor(context, itemDisplayStatus(item)), shape: BoxShape.circle)),
              const SizedBox(width: 10),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(item.str('label') ?? tr.code(item.str('typeCode')), style: const TextStyle(fontWeight: FontWeight.w700)),
                  Text(
                    [
                      if (item.obj('document')?.date('expiryDate') case final d?) fmtDateTime(d, lang: tr.lang).split(',').first,
                      tr.code(itemDisplayStatus(item)),
                      if (blocksDispatch(item)) tr('blocks dispatch'),
                      ?expiryWarningText(item, tr.call),
                    ].join(' · '),
                    style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
                  ),
                ]),
              ),
              if (daysLeftText(item.number('daysLeft'), tr.call) case final days?)
                Text(days, style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12, color: complianceColor(context, itemDisplayStatus(item)))),
            ]),
          ),
      ]),
    );
  }
}
