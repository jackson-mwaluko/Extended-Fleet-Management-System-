// Reserve-pool drivers on the phone, as on the web:
//   • reservePoolAction — the Request / Pick / Allocate button on a reserve
//     driver: pick one of my trucks, give a clear reason if its driver comes off,
//     then send a request (admin chose "request") or put the driver on.
//   • PoolRequestsScreen — every request: waiting, approved, rejected, cancelled,
//     with who decided and why. Managers and Driver Pool officers approve or
//     reject; a TC cancels their own.
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import 'allocation.dart';

/// The button words for each action, or null for no button.
String? poolActionLabel(String? action, Tr tr) => switch (action) {
      'REQUEST' => tr('Request driver'),
      'PICK' => tr('Pick for my truck'),
      'ALLOCATE' => tr('Allocate to a truck'),
      _ => null,
    };

/// Request, pick or allocate a reserve-pool driver. Returns true when something was saved.
Future<bool> reservePoolAction(BuildContext context, WidgetRef ref, {required Json driver}) async {
  final tr = ref.read(trProvider);
  final mode = await poolMode(ref);
  final action = mode.str('action');
  if (!context.mounted || poolActionLabel(action, tr) == null) return false;
  final trucks = asJsonList(await ref.read(apiProvider).get('/fleet/vehicles', cache: false));
  if (!context.mounted) return false;
  final truck = await showActionSheet<Json>(context, title: action == 'ALLOCATE' ? tr('Pick the truck') : tr('Pick one of your trucks'), builder: (ctx) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    if (trucks.isEmpty) EmptyView(title: tr('No trucks'), icon: Iconsax.truck),
    for (final t in trucks)
      ListTile(
        contentPadding: EdgeInsets.zero,
        leading: const CircleAvatar(child: Icon(Iconsax.truck, size: 18)),
        title: Text(t.str('registrationNumber') ?? '', style: const TextStyle(fontWeight: FontWeight.w800)),
        subtitle: Text(t.obj('assignedDriver')?.str('name') != null ? '${tr('Driver')}: ${t.obj('assignedDriver')!.str('name')}' : tr('No driver')),
        onTap: () => Navigator.pop(ctx, t),
      ),
  ]));
  if (truck == null || !context.mounted) return false;
  final name = driverName(driver);
  final reg = truck.str('registrationNumber') ?? '';
  final hasDriver = truck.obj('assignedDriver') != null;
  if (action == 'REQUEST') {
    await requestPoolDriver(context, ref, driverId: driver.str('id')!, driverName: name, vehicleId: truck.str('id')!, truck: reg, truckHasDriver: hasDriver);
    return true;
  }
  String reason = 'Picked from the reserve pool';
  if (hasDriver) {
    final r = (await askText(context, title: '${tr('Why should the current driver come off')} $reg?', confirm: tr('Save')))?.trim();
    if (r == null || !context.mounted) return false;
    if (r.length < 10) {
      showMessage(context, tr('Give a clear reason of at least 10 characters'), error: true);
      return false;
    }
    reason = r;
  }
  try {
    await ref.read(apiProvider).post('/fleet/vehicles/${truck.str('id')}/assign-driver', {'driverId': driver.str('id'), 'reason': reason});
    if (context.mounted) showMessage(context, '$name → $reg');
    return true;
  } catch (e) {
    if (context.mounted) showMessage(context, e.toString(), error: true);
    return false;
  }
}

Future<void> openPoolRequests(BuildContext context) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const PoolRequestsScreen()));

final _requestsProvider = FutureProvider.autoDispose<Json>((ref) async {
  final api = ref.watch(apiProvider);
  final rows = asJsonList(await api.get('/fleet/pool-requests', cache: false));
  final mode = await api.get('/fleet/reserve-pool/mode', cache: false).catchError((_) => <String, dynamic>{});
  return {'rows': rows, 'canApprove': mode is Map && mode['canApprove'] == true};
});

const _status = {'PENDING': ('Waiting', Colors.orange), 'APPROVED': ('Approved', Colors.green), 'REJECTED': ('Rejected', Colors.red), 'CANCELLED': ('Cancelled', Colors.grey)};

class PoolRequestsScreen extends ConsumerStatefulWidget {
  const PoolRequestsScreen({super.key});

  @override
  ConsumerState<PoolRequestsScreen> createState() => _PoolRequestsScreenState();
}

class _PoolRequestsScreenState extends ConsumerState<PoolRequestsScreen> {
  String _tab = 'PENDING';

  Future<void> _act(Json r, String what) async {
    final tr = ref.read(trProvider);
    String note = '';
    if (what == 'reject') {
      final n = (await askText(context, title: tr('Why is it rejected? The TC sees this.'), confirm: tr('Reject')))?.trim();
      if (n == null || !mounted) return;
      if (n.length < 5) {
        showMessage(context, tr('Give a reason of at least 5 characters'), error: true);
        return;
      }
      note = n;
    }
    try {
      await ref.read(apiProvider).post('/fleet/pool-requests/${r.str('id')}/$what', {'note': note});
      if (!mounted) return;
      showMessage(context, {'approve': tr('Approved: the driver is on the truck'), 'reject': tr('Request rejected'), 'cancel': tr('Request cancelled')}[what] ?? tr('Saved'));
      ref.invalidate(_requestsProvider);
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final me = ref.watch(sessionProvider).user?['id']?.toString();
    return Scaffold(
      appBar: AppBar(title: Text(tr('Driver requests'))),
      body: AsyncBody<Json>(
        value: ref.watch(_requestsProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(_requestsProvider.future).then((_) {}),
        builder: (data) {
          final rows = data.list('rows');
          final canApprove = data['canApprove'] == true;
          int count(String s) => rows.where((r) => r.str('status') == s).length;
          final shown = rows.where((r) => _tab == 'ALL' || r.str('status') == _tab).toList();
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final s in ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'])
                ChoiceChip(
                  selected: _tab == s,
                  onSelected: (_) => setState(() => _tab = _tab == s ? 'ALL' : s),
                  label: Text('${tr(_status[s]!.$1)} · ${count(s)}'),
                ),
            ]),
            const SizedBox(height: 12),
            if (shown.isEmpty) EmptyView(title: _tab == 'PENDING' ? tr('No requests waiting') : tr('Nothing here'), icon: Iconsax.directbox_receive),
            for (final r in shown) _RequestCard(r: r, mine: r.str('requestedById') == me, canApprove: canApprove, onAct: (what) => _act(r, what)),
          ]);
        },
      ),
    );
  }
}

class _RequestCard extends ConsumerWidget {
  const _RequestCard({required this.r, required this.mine, required this.canApprove, required this.onAct});
  final Json r;
  final bool mine;
  final bool canApprove;
  final ValueChanged<String> onAct;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final api = ref.read(apiProvider);
    final s = _status[r.str('status')] ?? _status['CANCELLED']!;
    final photo = api.absoluteUrl(r.obj('driver')?.str('photoUrl'));
    String when(String k) => r.date(k) == null ? '' : fmtDateTime(r.date(k), lang: tr.lang);
    final pending = r.str('status') == 'PENDING';
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border(left: BorderSide(color: s.$2, width: 4), top: BorderSide(color: Theme.of(context).colorScheme.outlineVariant), right: BorderSide(color: Theme.of(context).colorScheme.outlineVariant), bottom: BorderSide(color: Theme.of(context).colorScheme.outlineVariant)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          CircleAvatar(radius: 22, backgroundImage: photo == null ? null : NetworkImage(photo), child: photo == null ? const Icon(Iconsax.user) : null),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('${r.obj('driver')?.str('name') ?? tr('Driver')} → ${r.obj('vehicle')?.str('registrationNumber') ?? ''}', style: const TextStyle(fontWeight: FontWeight.w900)),
              Text('${tr('Asked by')} ${r.str('requestedBy') ?? '—'} · ${when('createdAt')}', style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
            ]),
          ),
          Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3), decoration: BoxDecoration(color: s.$2.withValues(alpha: .12), borderRadius: BorderRadius.circular(99)), child: Text(tr(s.$1), style: TextStyle(color: s.$2, fontWeight: FontWeight.w800, fontSize: 12))),
        ]),
        if (r.str('reason') != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text('${tr('Current driver comes off because')}: ${r.str('reason')}', style: const TextStyle(fontSize: 13))),
        if (r.str('note') != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text('${tr('Note')}: ${r.str('note')}', style: const TextStyle(fontSize: 13))),
        if (!pending && r.str('status') != 'CANCELLED')
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Text('${tr(s.$1)} ${tr('by')} ${r.str('decidedBy') ?? '—'} · ${when('decidedAt')}${r.str('decisionNote') != null ? '\n${r.str('decisionNote')}' : ''}', style: TextStyle(fontSize: 12.5, color: s.$2, fontWeight: FontWeight.w700)),
          ),
        if (pending && canApprove && !mine) ...[
          const SizedBox(height: 10),
          Row(children: [
            Expanded(child: OutlinedButton.icon(onPressed: () => onAct('reject'), icon: const Icon(Iconsax.close_circle, color: Colors.red), label: Text(tr('Reject')))),
            const SizedBox(width: 8),
            Expanded(child: FilledButton.icon(onPressed: () => onAct('approve'), icon: const Icon(Iconsax.tick_circle), label: Text(tr('Approve')))),
          ]),
        ] else if (pending && mine) ...[
          const SizedBox(height: 6),
          Align(alignment: Alignment.centerRight, child: TextButton.icon(onPressed: () => onAct('cancel'), icon: const Icon(Iconsax.undo), label: Text(tr('Cancel my request')))),
        ],
      ]),
    );
  }
}
