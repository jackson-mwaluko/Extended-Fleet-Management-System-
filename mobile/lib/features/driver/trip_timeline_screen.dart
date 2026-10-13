import 'package:flutter/material.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../widgets/common.dart';
import 'driver_data.dart';

/// Every journey update recorded on a trip, newest first — by the driver, or
/// by the TC on the driver's behalf.
class TripTimelineScreen extends ConsumerWidget {
  const TripTimelineScreen({super.key, required this.trip});
  final Json trip;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final tripId = trip.str('id')!;
    final updates = ref.watch(tripUpdatesProvider(tripId));
    return Scaffold(
      appBar: AppBar(title: Text(trip.str('number') ?? tr('Trip timeline'))),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(tripUpdatesProvider(tripId).future),
        child: ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(
            title: '${trip.str('origin') ?? '—'} → ${trip.str('destination') ?? '—'}',
            icon: Iconsax.routing,
            trailing: StatusChip(trip.str('status')),
            child: Wrap(spacing: 8, runSpacing: 8, children: [
              if (trip.obj('client')?.str('name') != null) Chip(label: Text(trip.obj('client')!.str('name')!)),
              if (trip.str('cargoDescription') != null) Chip(label: Text(trip.str('cargoDescription')!)),
              if (trip.number('loadedTonnes') != null) Chip(label: Text('${tr('Loaded tonnes')}: ${fmtNum(trip.number('loadedTonnes'), decimals: 2)} t')),
              if (trip.number('offloadedTonnes') != null) Chip(label: Text('${tr('Offloaded tonnes')}: ${fmtNum(trip.number('offloadedTonnes'), decimals: 2)} t')),
            ]),
          ),
          const SizedBox(height: 16),
          Text(tr('Trip timeline'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
          const SizedBox(height: 8),
          ...updates.when(
            loading: () => [const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))],
            error: (e, _) => [ErrorView(message: e.toString(), onRetry: () => ref.invalidate(tripUpdatesProvider(tripId)))],
            data: (rows) => rows.isEmpty
                ? [EmptyView(title: tr('No updates yet'), icon: Iconsax.activity)]
                : rows.map((u) => _UpdateTile(update: u)).toList(),
          ),
        ]),
      ),
    );
  }
}

class _UpdateTile extends ConsumerWidget {
  const _UpdateTile({required this.update});
  final Json update;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final details = <String>[
      ?update.str('currentLocation'),
      if (update.number('odometer') != null) '${fmtNum(update.number('odometer'))} km',
      if (update.number('loadedTonnes') != null) '${tr('Loaded tonnes')}: ${fmtNum(update.number('loadedTonnes'), decimals: 2)} t',
      if (update.number('offloadedTonnes') != null) '${tr('Offloaded tonnes')}: ${fmtNum(update.number('offloadedTonnes'), decimals: 2)} t',
      ?update.str('remarks'),
    ];
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Card(
        child: ListTile(
          leading: CircleAvatar(
            backgroundColor: scheme.primaryContainer,
            child: Icon(update.flag('onBehalfOfDriver') ? Iconsax.call_calling : Iconsax.routing_2, color: scheme.onPrimaryContainer, size: 20),
          ),
          title: Text(tr.code(update.str('status')), style: const TextStyle(fontWeight: FontWeight.w800)),
          subtitle: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(fmtDateTime(update.date('updateDate') ?? update.date('createdAt'), lang: tr.lang)),
            if (details.isNotEmpty) Text(details.join(' · ')),
            if (update.flag('onBehalfOfDriver')) Text(tr('On behalf'), style: TextStyle(color: Colors.orange.shade800, fontWeight: FontWeight.w700)),
            if (update.str('proofOfDeliveryKey') != null) Text(tr('POD uploaded'), style: TextStyle(color: Colors.green.shade700, fontWeight: FontWeight.w700)),
          ]),
        ),
      ),
    );
  }
}
