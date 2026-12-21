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
import 'trip_control.dart';
import 'trips_screens.dart';

/// GET /fleet/trip-control/centre: every trip's open control items, grouped
/// by the department that has to act, with loss-making trips.
final tripControlCentreProvider = FutureProvider.autoDispose<Json>(
  (ref) async => asJson(await ref.watch(apiProvider).get('/fleet/trip-control/centre', cache: false)),
);

/// The Trip Control Centre is for managers and Finance (as the server).
bool canSeeTripControlCentre(String role) => role.isNotEmpty && role != 'DRIVER' && role != 'TRANSPORT_COORDINATOR';

/// Any one of these opens the centre (as the server's route).
const tripControlCentrePermissions = ['fleet.trip.view', 'fleet.financials.view', 'fleet.finance.view'];

/// "TZS 40,000 · USD 120" from a {currency: amount} map; null when empty.
String? moneyMap(Json? m) {
  if (m == null || m.isEmpty) return null;
  final parts = [for (final e in m.entries) if ((num.tryParse('${e.value}') ?? 0) != 0) '${e.key} ${fmtNum(num.tryParse('${e.value}'), decimals: 0)}'];
  return parts.isEmpty ? null : parts.join(' · ');
}

const _deptIcon = {
  'FLEET': Iconsax.truck,
  'FUEL': Iconsax.gas_station,
  'TREASURY': Iconsax.wallet_money,
  'FINANCE': Iconsax.receipt_2,
  'COMMERCIAL': Iconsax.briefcase,
};
const _priorityColor = {'CRITICAL': Accents.red, 'HIGH': Accents.amber, 'MEDIUM': Accents.blue, 'LOW': Accents.slate};

class TripControlCentreScreen extends ConsumerStatefulWidget {
  const TripControlCentreScreen({super.key, this.initialView = 'QUEUES'});

  /// QUEUES (department work), LOSS (loss-making trips) or BLOCKED (cannot depart).
  final String initialView;

  @override
  ConsumerState<TripControlCentreScreen> createState() => _TripControlCentreScreenState();
}

class _TripControlCentreScreenState extends ConsumerState<TripControlCentreScreen> {
  late String _view = widget.initialView;
  String? _department;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Trip Control Centre'))),
      body: AsyncBody<Json>(
        value: ref.watch(tripControlCentreProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(tripControlCentreProvider.future).then((_) {}),
        builder: (data) {
          final t = data.obj('totals') ?? const {};
          final health = t.obj('health') ?? const {};
          final queues = data.list('queues');
          final trips = data.list('trips');
          final losses = trips.where((r) => r.obj('loss') != null).toList();
          final blocked = trips.where((r) => r['blockedDeparture'] == true).toList();
          final active = queues.where((q) => (q.number('open') ?? 0) > 0).toList();
          final dept = _department ?? (active.isNotEmpty ? active.first.str('department') : null);
          final queue = queues.where((q) => q.str('department') == dept).firstOrNull;
          var i = 0;
          void show(String view) => setState(() => _view = view);
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            KpiGrid(columns: 3, height: 96, children: [
              KpiTile(label: tr('Critical trips'), value: health.number('CRITICAL') ?? 0, icon: Iconsax.danger, color: Accents.red, compact: true),
              KpiTile(label: tr('At risk'), value: health.number('AT_RISK') ?? 0, icon: Iconsax.warning_2, color: Accents.amber, compact: true),
              KpiTile(label: tr('Overdue items'), value: t.number('overdueActions') ?? 0, icon: Iconsax.timer_1, color: Accents.red, compact: true, onTap: () => show('QUEUES')),
              KpiTile(label: tr('Escalated'), value: t.number('escalatedActions') ?? 0, icon: Iconsax.arrow_up_3, color: Accents.violet, compact: true, onTap: () => show('QUEUES')),
              KpiTile(label: tr('Cannot depart'), value: t.number('blockedDeparture') ?? 0, icon: Iconsax.lock_1, color: Accents.amber, compact: true, onTap: () => show('BLOCKED')),
              KpiTile(label: tr('Making a loss'), value: t.number('lossTrips') ?? 0, icon: Iconsax.trend_down, color: Accents.red, compact: true, onTap: () => show('LOSS')),
            ]),
            const SizedBox(height: 10),
            _MoneyLine(label: tr('Delivered, not invoiced'), count: t.number('deliveredNotInvoiced'), money: moneyMap(t.obj('unbilled')), color: Accents.amber),
            _MoneyLine(label: tr('Owed on open trips'), money: moneyMap(t.obj('owed')), color: Accents.blue),
            _MoneyLine(label: tr('Losses'), count: t.number('lossTrips'), money: moneyMap(t.obj('losses')), color: Accents.red),
            if ((t.number('pendingExceptions') ?? 0) > 0)
              _MoneyLine(label: tr('Exceptions waiting for a decision'), count: t.number('pendingExceptions'), color: Accents.violet),
            const SizedBox(height: 12),
            FilterPills<String>(
              options: const ['QUEUES', 'LOSS', 'BLOCKED'],
              value: _view,
              counts: {'QUEUES': (t.number('openActions') ?? 0).toInt(), 'LOSS': losses.length, 'BLOCKED': blocked.length},
              label: (v) => tr(switch (v) { 'LOSS' => 'Making a loss', 'BLOCKED' => 'Cannot depart', _ => 'Department queues' }),
              onChanged: show,
            ),
            const SizedBox(height: 12),
            if (_view == 'QUEUES') ...[
              if (active.isEmpty)
                EmptyView(title: tr('No open trip control items'), icon: Iconsax.tick_circle)
              else ...[
                FilterPills<String>(
                  options: [for (final q in active) q.str('department') ?? ''],
                  value: dept ?? '',
                  counts: {for (final q in active) q.str('department') ?? '': (q.number('open') ?? 0).toInt()},
                  label: (d) => tr(active.firstWhere((q) => q.str('department') == d).str('label') ?? controlWords(d)),
                  onChanged: (d) => setState(() => _department = d),
                ),
                const SizedBox(height: 10),
                if (queue != null) ...[
                  Text(
                    '${fmtNum(queue.number('overdue'), decimals: 0)} ${tr('overdue')} · ${fmtNum(queue.number('escalated'), decimals: 0)} ${tr('escalated')} · ${tr('oldest')} ${fmtNum(queue.number('oldestDays'), decimals: 0)} ${tr('days')}',
                    style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant),
                  ),
                  const SizedBox(height: 8),
                  for (final item in queue.list('items').take(100))
                    Padding(padding: const EdgeInsets.only(bottom: 10), child: _QueueItem(item: item, department: dept).animateIn(i++)),
                ],
              ],
            ],
            if (_view == 'LOSS') ...[
              if (losses.isEmpty) EmptyView(title: tr('No trip is making a loss'), icon: Iconsax.tick_circle),
              for (final r in losses) Padding(padding: const EdgeInsets.only(bottom: 10), child: _TripRow(row: r, loss: true).animateIn(i++)),
            ],
            if (_view == 'BLOCKED') ...[
              if (blocked.isEmpty) EmptyView(title: tr('No trip is held at departure'), icon: Iconsax.tick_circle),
              for (final r in blocked) Padding(padding: const EdgeInsets.only(bottom: 10), child: _TripRow(row: r).animateIn(i++)),
            ],
          ]);
        },
      ),
    );
  }
}

class _MoneyLine extends StatelessWidget {
  const _MoneyLine({required this.label, required this.color, this.count, this.money});
  final String label;
  final Color color;
  final num? count;
  final String? money;

  @override
  Widget build(BuildContext context) {
    if ((count ?? 0) == 0 && money == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Row(children: [
        Container(width: 8, height: 8, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
        const SizedBox(width: 8),
        Expanded(child: Text(count == null ? label : '$label (${fmtNum(count, decimals: 0)})', style: const TextStyle(fontWeight: FontWeight.w600))),
        if (money != null) Text(money!, style: TextStyle(fontWeight: FontWeight.w800, color: color)),
      ]),
    );
  }
}

class _QueueItem extends ConsumerWidget {
  const _QueueItem({required this.item, required this.department});
  final Json item;
  final String? department;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final trip = item.obj('trip') ?? const {};
    final id = trip.str('id');
    final color = _priorityColor[item.str('priority')] ?? Accents.slate;
    final level = (item.number('escalationLevel') ?? 0).toInt();
    final amount = item.number('amount');
    return TileCard(
      icon: _deptIcon[department] ?? Iconsax.task_square,
      iconColor: color,
      title: item.str('title') ?? controlWords(item.str('code')),
      subtitle: [trip.str('number'), trip.str('truck'), trip.str('client')].whereType<String>().join(' · '),
      trailing: amount == null || amount == 0 ? null : Text('${item.str('currency') ?? ''} ${fmtNum(amount, decimals: 0)}'.trim(), style: TextStyle(fontWeight: FontWeight.w800, color: color)),
      onTap: id == null ? null : () => openTrip(context, id),
      footer: Wrap(spacing: 6, runSpacing: 4, children: [
        Tag(tr(controlWords(item.str('priority'))), color: color),
        if (item['overdue'] == true) Tag(tr('Overdue'), color: Accents.red),
        if (level > 0) Tag(tr(level >= 2 ? 'Escalated to management' : 'Escalated to the manager'), color: Accents.violet),
        Tag('${fmtNum(item.number('ageDays'), decimals: 0)} ${tr('days')}', color: Accents.slate),
      ]),
    );
  }
}

class _TripRow extends ConsumerWidget {
  const _TripRow({required this.row, this.loss = false});
  final Json row;
  final bool loss;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final l = row.obj('loss');
    final top = row.obj('top');
    final id = row.str('id');
    final health = row.str('health');
    final color = switch (health) { 'CRITICAL' => Accents.red, 'AT_RISK' => Accents.amber, 'ATTENTION_REQUIRED' => Accents.blue, _ => Accents.green };
    return TileCard(
      icon: loss ? Iconsax.trend_down : Iconsax.lock_1,
      iconColor: loss ? Accents.red : color,
      title: [row.str('number'), row.str('truck')].whereType<String>().join(' · '),
      subtitle: loss ? (l?.str('detail') ?? tr('Making a loss')) : (top == null ? row.str('client') : '${tr(top.str('label') ?? '')}: ${top.str('detail') ?? ''}'),
      trailing: loss && l?.number('amount') != null
          ? Text('${l!.str('currency') ?? ''} ${fmtNum(l.number('amount'), decimals: 0)}'.trim(), style: const TextStyle(fontWeight: FontWeight.w800, color: Accents.red))
          : null,
      onTap: id == null ? null : () => openTrip(context, id),
      footer: Wrap(spacing: 6, runSpacing: 4, children: [
        Tag(tr(controlWords(health)), color: color),
        Tag(tr(controlWords(row.str('status'))), color: Accents.slate),
        Tag('${fmtNum(row.number('openCount'), decimals: 0)} ${tr('open items')}', color: Accents.slate),
      ]),
    );
  }
}
