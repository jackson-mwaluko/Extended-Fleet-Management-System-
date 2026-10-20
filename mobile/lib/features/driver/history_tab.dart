import 'package:flutter/material.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../widgets/common.dart';
import '../../widgets/settings.dart';
import '../ops/tc_extras.dart';
import 'driver_data.dart';
import 'trip_timeline_screen.dart';

/// History: "My trips" (completed trips + fuel averages) and "My truck"
/// (the truck's records since this driver took it over — never revenue).
class DriverHistoryTab extends ConsumerStatefulWidget {
  const DriverHistoryTab({super.key});

  @override
  ConsumerState<DriverHistoryTab> createState() => _DriverHistoryTabState();
}

class _DriverHistoryTabState extends ConsumerState<DriverHistoryTab> {
  String _view = 'TRIPS';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(
        title: Text(
          tr('History'),
          style: const TextStyle(fontWeight: FontWeight.w800),
        ),
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
            child: SlidingToggle<String>(
              options: const ['TRIPS', 'TRUCK'],
              value: _view,
              label: (v) => v == 'TRIPS' ? tr('My trips') : tr('My truck'),
              onChanged: (v) => setState(() => _view = v),
            ),
          ),
          Expanded(
            child: _view == 'TRIPS'
                ? const _TripsView()
                : const TruckHistoryView(
                    vehicleId: '',
                    driverView: true,
                    bottomPadding: 120,
                  ),
          ),
        ],
      ),
    );
  }
}

class _TripsView extends ConsumerWidget {
  const _TripsView();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final home = ref.watch(driverHomeProvider);
    return home.when(
      skipLoadingOnRefresh: true,
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (e, _) => ErrorView(
        message: e.toString(),
        onRetry: () => ref.invalidate(driverHomeProvider),
      ),
      data: (data) => RefreshIndicator(
        onRefresh: () => ref.refresh(driverHomeProvider.future),
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 120),
          children: [
            _Summary(home: data),
            const SizedBox(height: 16),
            if (data.tripHistory.isEmpty)
              EmptyView(
                title: tr('No completed trips'),
                subtitle: tr(
                  'Your assigned truck trip history will appear here.',
                ),
                icon: Iconsax.clock,
              )
            else
              for (final trip in data.tripHistory) _TripTile(trip: trip),
          ],
        ),
      ),
    );
  }
}

class _Summary extends ConsumerWidget {
  const _Summary({required this.home});
  final DriverHome home;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final eff = home.rich.obj('fuelEfficiency');
    String kmL(String bucket) {
      final v = eff?.obj(bucket)?.number('kmPerLitre');
      return v == null ? tr('Building data') : '${fmtNum(v, decimals: 2)} km/L';
    }

    return InfoGrid(
      children: [
        InfoTile(
          label: tr('Completed trips'),
          value: fmtNum(
            home.rich.number('completedTripCount') ?? home.tripHistory.length,
            decimals: 0,
          ),
          icon: Iconsax.flag,
        ),
        InfoTile(
          label: tr('Overall average'),
          value: kmL('overall'),
          icon: Iconsax.gas_station,
        ),
        InfoTile(
          label: tr('Loaded average'),
          value: kmL('loaded'),
          icon: Iconsax.weight,
        ),
        InfoTile(
          label: tr('Empty average'),
          value: kmL('empty'),
          icon: Iconsax.truck_fast,
        ),
      ],
    );
  }
}

class _TripTile extends ConsumerWidget {
  const _TripTile({required this.trip});
  final Json trip;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Card(
        child: ListTile(
          contentPadding: const EdgeInsets.symmetric(
            horizontal: 16,
            vertical: 6,
          ),
          title: Text(
            '${trip.str('number') ?? ''} · ${trip.str('origin') ?? '—'} → ${trip.str('destination') ?? '—'}',
            style: const TextStyle(fontWeight: FontWeight.w800),
          ),
          subtitle: Text(
            [
              trip.obj('client')?.str('name') ?? tr('Client not recorded'),
              trip.str('cargoDescription') ?? tr('Cargo not recorded'),
              if (trip.date('actualArrival') != null)
                fmtDateTime(trip.date('actualArrival'), lang: tr.lang),
            ].join(' · '),
          ),
          trailing: StatusChip(trip.str('status')),
          onTap: () => Navigator.of(context).push(
            MaterialPageRoute(builder: (_) => TripTimelineScreen(trip: trip)),
          ),
        ),
      ),
    );
  }
}
