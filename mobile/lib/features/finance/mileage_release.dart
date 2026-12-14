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

/// Finance releases a loaded truck's driver mileage; the truck cannot leave
/// before. GET /finance/mileage/pending, POST /finance/mileage/:tripId/release.

/// MILEAGE_RELEASE_ROLES on the server.
const mileageReleaseRoles = {'SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY', 'GCFO'};
bool canReleaseMileage(Session s) => mileageReleaseRoles.contains(s.role);

const mileagePaymentMethods = ['MOBILE_MONEY', 'CASH', 'BANK', 'CARD', 'VOUCHER', 'COMPANY_ACCOUNT'];

final pendingMileageProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await ref.read(apiProvider).get('/finance/mileage/pending', cache: false)));

String _tzs(num? v) => 'TZS ${fmtNum(v, decimals: 0)}';

/// On the Finance desk: how many loaded trucks wait for their mileage. Hidden when none.
class MileageReleaseBanner extends ConsumerWidget {
  const MileageReleaseBanner({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (!canReleaseMileage(ref.watch(sessionProvider))) return const SizedBox.shrink();
    final data = ref.watch(pendingMileageProvider).value;
    final rows = data?.list('rows') ?? const [];
    if (rows.isEmpty) return const SizedBox.shrink();
    final tr = ref.watch(trProvider);
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: TileCard(
        key: const Key('mileage-release-banner'),
        icon: Iconsax.wallet_money,
        iconColor: Accents.amber,
        title: '${rows.length} ${tr(rows.length == 1 ? 'loaded truck waiting for mileage' : 'loaded trucks waiting for mileage')}',
        subtitle: '${_tzs(data!.number('total'))} · ${tr('A truck cannot leave until its mileage is released')}',
        trailing: const Icon(Icons.chevron_right),
        onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const MileageReleaseScreen())),
      ),
    );
  }
}

class MileageReleaseScreen extends ConsumerWidget {
  const MileageReleaseScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(pendingMileageProvider);
    final canRelease = canReleaseMileage(ref.watch(sessionProvider));
    return Scaffold(
      appBar: AppBar(title: Text(tr('Mileage to release'))),
      body: value.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => EmptyView(title: tr('Could not load'), subtitle: '$e', icon: Iconsax.warning_2),
        data: (d) {
          final rows = d.list('rows');
          if (rows.isEmpty) return EmptyView(title: tr('No loaded truck is waiting for mileage'), icon: Iconsax.tick_circle);
          return RefreshIndicator(
            onRefresh: () async => ref.invalidate(pendingMileageProvider),
            child: ListView(padding: const EdgeInsets.all(16), children: [
              for (final r in rows)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: TileCard(
                    icon: Iconsax.truck_fast,
                    iconColor: Accents.amber,
                    title: '${r.str('registrationNumber') ?? tr('Truck')} · ${r.str('shipmentNumber') ?? r.str('number') ?? ''}',
                    subtitle: [
                      r.str('driverName'),
                      [r.str('origin'), r.str('destination')].whereType<String>().join(' → '),
                      if (r.number('loadedTonnes') != null) '${fmtNum(r.number('loadedTonnes'), decimals: 1)} t',
                    ].whereType<String>().where((s) => s.isNotEmpty).join(' · '),
                    footer: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      Wrap(spacing: 6, runSpacing: 6, children: [
                        if (r.obj('expected')?.number('totalCost') != null) Tag('${tr('Cost')} ${_tzs(r.obj('expected')!.number('totalCost'))}', color: Accents.amber),
                        if (r.obj('expected')?.number('revenue') != null) Tag('${tr('Revenue')} ${_tzs(r.obj('expected')!.number('revenue'))}', color: Accents.blue),
                        if (r.obj('expected')?.number('profit') != null)
                          Tag('${tr('Profit')} ${_tzs(r.obj('expected')!.number('profit'))}', color: (r.obj('expected')!.number('profit') ?? 0) < 0 ? Accents.red : Accents.green),
                      ]),
                      const SizedBox(height: 10),
                      Row(children: [
                        Expanded(child: Text(_tzs(r.number('amount')), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 17))),
                        if (canRelease)
                          FilledButton(
                            key: Key('release-${r.str('id')}'),
                            onPressed: () => _release(context, ref, r),
                            child: Text(tr('Release')),
                          ),
                      ]),
                    ]),
                  ),
                ),
            ]),
          );
        },
      ),
    );
  }

  Future<void> _release(BuildContext context, WidgetRef ref, Json row) async {
    final tr = ref.read(trProvider);
    final done = await showActionSheet<bool>(context, title: tr('Release mileage'), builder: (_) => _ReleaseSheet(row: row));
    if (done == true) {
      ref.invalidate(pendingMileageProvider);
      if (context.mounted) showMessage(context, tr('Mileage released. The driver and the coordinator have been told.'));
    }
  }
}

class _ReleaseSheet extends ConsumerStatefulWidget {
  const _ReleaseSheet({required this.row});
  final Json row;

  @override
  ConsumerState<_ReleaseSheet> createState() => _ReleaseSheetState();
}

class _ReleaseSheetState extends ConsumerState<_ReleaseSheet> {
  String _method = 'MOBILE_MONEY';
  final _note = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    setState(() { _busy = true; _error = null; });
    try {
      await ref.read(apiProvider).post('/finance/mileage/${widget.row.str('id')}/release', {
        'paymentMethod': _method,
        if (_note.text.trim().isNotEmpty) 'note': _note.text.trim(),
      });
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) setState(() { _busy = false; _error = '$e'; });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final r = widget.row;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('${tr('Pay')} ${_tzs(r.number('amount'))} ${tr('to')} ${r.str('driverName') ?? tr('the driver')}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
      const SizedBox(height: 12),
      ChoicePills<String>(options: mileagePaymentMethods, value: _method, label: tr.code, onChanged: (m) => setState(() => _method = m)),
      const SizedBox(height: 12),
      TextField(controller: _note, decoration: InputDecoration(labelText: tr('Reference or note (optional)'))),
      if (_error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error))),
      const SizedBox(height: 14),
      FilledButton(onPressed: _busy ? null : _send, child: Text(tr('Release'))),
    ]);
  }
}
