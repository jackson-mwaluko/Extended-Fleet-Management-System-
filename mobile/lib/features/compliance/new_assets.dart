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
import 'compliance_asset_screen.dart';

/// New trucks, trailers and drivers (added recently, no documents yet), as on
/// the web: a stripe on the Compliance home, a banner on each register, and a
/// list to work through. Reads /fleet/compliance/new-assets.
final newAssetsProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/fleet/compliance/new-assets'));
});

/// owner type → (list key, name, icon, colour)
const newAssetKinds = <String, (String, String, IconData, Color)>{
  'VEHICLE': ('trucks', 'Trucks', Iconsax.truck, Accents.blue),
  'TRAILER': ('trailers', 'Trailers', Iconsax.box, Accents.teal),
  'DRIVER': ('drivers', 'Drivers', Iconsax.profile_2user, Accents.violet),
};

/// Whole phrases, so they translate well.
const _newLabel = {'VEHICLE': 'New trucks', 'TRAILER': 'New trailers', 'DRIVER': 'New drivers'};

List<Json> newAssetsOf(Json data, String owner) => data.list(newAssetKinds[owner]!.$1);

Future<void> openNewAssets(BuildContext context, [String? only]) =>
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => NewAssetsScreen(only: only)));

/// The slim line on the Compliance home: one count per kind; each opens the list.
/// Shown only while something new is unattended; gone once all have documents.
class NewAssetsStripe extends ConsumerWidget {
  const NewAssetsStripe({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final data = ref.watch(newAssetsProvider).value;
    if (data == null) return const SizedBox.shrink();
    final total = newAssetKinds.keys.fold<int>(0, (n, k) => n + newAssetsOf(data, k).length);
    if (total == 0) return const SizedBox.shrink();
    final tone = Theme.of(context).colorScheme.primary;
    return Container(
      margin: const EdgeInsets.only(bottom: 14),
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
      decoration: BoxDecoration(
        color: tone.withValues(alpha: .07),
        borderRadius: BorderRadius.circular(16),
        border: Border(left: BorderSide(color: tone, width: 4)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(Iconsax.star_1, size: 18, color: tone),
          const SizedBox(width: 6),
          Text(tr('New in the system'), style: TextStyle(fontWeight: FontWeight.w900, fontSize: 14, color: tone)),
          const Spacer(),
          Tag('$total', color: tone),
        ]),
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final MapEntry(key: owner, value: (_, name, icon, color)) in newAssetKinds.entries)
            if (newAssetsOf(data, owner).isNotEmpty)
              _CountChip(
                count: newAssetsOf(data, owner).length,
                label: tr(name),
                icon: icon,
                color: color,
                onTap: () => openNewAssets(context, owner),
              ),
        ]),
        const SizedBox(height: 6),
        Text(
          tr('Added recently with no compliance documents yet. Tap one to add them.'),
          style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant),
        ),
      ]),
    );
  }
}

class _CountChip extends StatelessWidget {
  const _CountChip({required this.count, required this.label, required this.icon, required this.color, this.onTap});
  final int count;
  final String label;
  final IconData icon;
  final Color color;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final on = count > 0;
    final muted = Theme.of(context).colorScheme.onSurfaceVariant;
    return Material(
      color: on ? color.withValues(alpha: .12) : Colors.transparent,
      shape: StadiumBorder(side: BorderSide(color: color.withValues(alpha: on ? .4 : .18))),
      child: InkWell(
        customBorder: const StadiumBorder(),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(icon, size: 15, color: on ? color : muted),
            const SizedBox(width: 5),
            Text('$count $label', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13, color: on ? color : muted)),
          ]),
        ),
      ),
    );
  }
}

/// On a register: "3 new trucks need documents" — opens the list. Nothing when none.
class NewAssetsBanner extends ConsumerWidget {
  const NewAssetsBanner({super.key, required this.owner});
  final String owner;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final data = ref.watch(newAssetsProvider).value;
    final n = data == null ? 0 : newAssetsOf(data, owner).length;
    if (n == 0) return const SizedBox.shrink();
    final (_, _, icon, color) = newAssetKinds[owner]!;
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: TileCard(
        icon: icon,
        iconColor: color,
        title: '${tr(_newLabel[owner]!)} · $n',
        subtitle: tr('Added recently with no compliance documents yet.'),
        trailing: Icon(Iconsax.arrow_right_3, size: 18, color: color),
        onTap: () => openNewAssets(context, owner),
      ),
    );
  }
}

/// Everything new still without documents, newest first; `only` keeps one kind.
class NewAssetsScreen extends ConsumerWidget {
  const NewAssetsScreen({super.key, this.only});
  final String? only;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final title = only == null ? tr('New in the system') : tr(_newLabel[only]!);
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: AsyncBody<Json>(
        value: ref.watch(newAssetsProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(newAssetsProvider.future).then((_) {}),
        builder: (data) {
          final items = [
            for (final owner in newAssetKinds.keys)
              if (only == null || only == owner)
                for (final item in newAssetsOf(data, owner)) (owner, item),
          ]..sort((a, b) => (b.$2.date('createdAt') ?? DateTime(0)).compareTo(a.$2.date('createdAt') ?? DateTime(0)));
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
            Text(
              tr('Added recently with no compliance documents yet. Open one to add its documents.'),
              style: TextStyle(fontSize: 13, color: Theme.of(context).colorScheme.onSurfaceVariant),
            ),
            const SizedBox(height: 12),
            if (items.isEmpty) EmptyView(title: tr('Nothing new is waiting for documents.'), icon: Iconsax.tick_circle),
            for (final (owner, item) in items)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: TileCard(
                  icon: newAssetKinds[owner]!.$3,
                  iconColor: newAssetKinds[owner]!.$4,
                  title: owner == 'DRIVER' ? (item.str('label') ?? '—') : PlateChip.format(item.str('label') ?? '—'),
                  subtitle: '${tr(newAssetKinds[owner]!.$2)} · ${tr('Added')} ${fmtDateTime(item.date('createdAt'), lang: tr.lang).split(',').first}',
                  trailing: Tag(tr('Add documents'), color: newAssetKinds[owner]!.$4, icon: Iconsax.add),
                  onTap: item.str('id') == null ? null : () => openComplianceAsset(context, owner, item.str('id')!),
                ).animateIn(i++),
              ),
          ]);
        },
      ),
    );
  }
}
