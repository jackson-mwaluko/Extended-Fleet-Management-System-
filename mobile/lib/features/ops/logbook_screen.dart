import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/search_picker.dart';
import '../../widgets/ui.dart';
import 'ops_data.dart';

/// GET /fleet/logbook (optionally for one truck): fuel, oil and repair
/// entries plus a summary; for a single truck the summary includes the fuel
/// expected from its km/L standard and the variance against it.
final logbookProvider = FutureProvider.autoDispose.family<Json, String>((ref, vehicleId) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/fleet/logbook', query: {if (vehicleId.isNotEmpty) 'vehicleId': vehicleId}));
});

/// Vehicle logbook: verify fuel entries, authorize repairs, and see a truck's
/// fuel use against its standard.
class LogbookScreen extends ConsumerStatefulWidget {
  const LogbookScreen({super.key});

  @override
  ConsumerState<LogbookScreen> createState() => _LogbookScreenState();
}

class _LogbookScreenState extends ConsumerState<LogbookScreen> {
  String _vehicleId = '';
  String _status = 'OPEN';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final trucks = (ref.watch(fleetIndexProvider).value?.rows ?? const <Json>[])
        .map((r) => r.obj('vehicle'))
        .whereType<Json>()
        .toList()
      ..sort((a, b) => (a.str('registrationNumber') ?? '').compareTo(b.str('registrationNumber') ?? ''));
    final index = ref.watch(fleetIndexProvider).value;
    final canVerify = session.can('fleet.logbook.verify');
    final canAuthorize = session.can('fleet.logbook.authorize');

    return Scaffold(
      appBar: AppBar(title: Text(tr('Vehicle logbook'))),
      body: AsyncBody<Json>(
        value: ref.watch(logbookProvider(_vehicleId)),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(logbookProvider(_vehicleId).future).then((_) {}),
        builder: (data) {
          final s = data.obj('summary') ?? const {};
          bool open(Json r) => const {'SUBMITTED', 'VERIFIED'}.contains(r.str('status'));
          final all = data.list('rows');
          final counts = {'OPEN': all.where(open).length, 'ALL': all.length};
          final rows = _status == 'OPEN' ? all.where(open).toList() : all;
          final variance = s.number('fuelVariance');
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            SearchPickerField<String>(
              label: tr('Truck'),
              icon: Iconsax.truck,
              searchHint: tr('Search truck or driver'),
              noneLabel: tr('All trucks'),
              value: _vehicleId.isEmpty ? null : _vehicleId,
              options: [
                for (final t in trucks)
                  if (t.str('id') != null)
                    PickerOption(t.str('id')!, PlateChip.format(t.str('registrationNumber') ?? '—'),
                        subtitle: t.obj('driver')?.str('displayName') ?? t.obj('driver')?.str('name'),
                        keywords: [t.str('registrationNumber'), PlateChip.format(t.str('registrationNumber') ?? ''), t.obj('driver')?.str('displayName'), t.obj('driver')?.str('name')].whereType<String>().join(' ')),
              ],
              onChanged: (v) => setState(() => _vehicleId = v ?? ''),
            ),
            const SizedBox(height: 12),
            KpiGrid(columns: 3, height: 100, children: [
              KpiTile(label: tr('Distance'), value: s.number('totalKm'), suffix: ' km', icon: Iconsax.routing, color: Accents.blue, compact: true),
              KpiTile(label: tr('Fuel'), value: s.number('totalFuel'), suffix: ' L', icon: Iconsax.gas_station, color: Accents.amber, compact: true),
              KpiTile(label: 'km/L', value: s.number('avgKmPerLitre'), decimals: 2, icon: Iconsax.speedometer, color: Accents.teal, compact: true),
            ]),
            if (_vehicleId.isNotEmpty) ...[
              const SizedBox(height: 10),
              SectionCard(
                child: Column(children: [
                  _line(tr('Expected fuel (truck standard)'), s.number('expectedFuel') == null ? '—' : '${fmtNum(s.number('expectedFuel'), decimals: 0)} L'),
                  _line(
                    tr('Fuel variance'),
                    variance == null ? '—' : '${variance > 0 ? '+' : ''}${fmtNum(variance, decimals: 1)} L',
                    color: variance == null ? null : variance > 0 ? Accents.red : Accents.green,
                  ),
                  _line(tr('Cost per km'), s.number('costPerKm') == null ? '—' : fmtMoney(s.number('costPerKm'))),
                  _line(tr('Repair cost'), fmtMoney(s.number('repairCost'))),
                  _line(tr('Open workshop jobs'), '${s.number('openJobs')?.round() ?? '—'}'),
                ]),
              ),
              if (variance != null && variance > 0)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: AlertStrip(tone: AlertTone.warning, message: tr('This truck used more fuel than its standard for the distance logged.')),
                ),
            ],
            const SizedBox(height: 12),
            FilterPills<String>(
              options: const ['OPEN', 'ALL'],
              value: _status,
              counts: counts,
              label: (k) => k == 'OPEN' ? tr('To verify / authorize') : tr('All'),
              onChanged: (k) => setState(() => _status = k),
            ),
            const SizedBox(height: 12),
            if (rows.isEmpty) EmptyView(title: tr('No logbook entries'), icon: Iconsax.book),
            for (final r in rows.take(200))
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: _EntryCard(
                  row: r,
                  truck: index?.truck(r.str('vehicleId')),
                  canVerify: canVerify,
                  canAuthorize: canAuthorize,
                  onDone: () {
                    ref.invalidate(logbookProvider(_vehicleId));
                    ref.invalidate(approvalsProvider);
                  },
                ).animateIn(i++),
              ),
          ]);
        },
      ),
    );
  }

  Widget _line(String label, String value, {Color? color}) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Row(children: [
          Expanded(child: Text(label, style: const TextStyle(fontWeight: FontWeight.w600))),
          Text(value, style: TextStyle(fontWeight: FontWeight.w900, color: color)),
        ]),
      );
}

class _EntryCard extends ConsumerWidget {
  const _EntryCard({required this.row, required this.truck, required this.canVerify, required this.canAuthorize, required this.onDone});
  final Json row;
  final String? truck;
  final bool canVerify;
  final bool canAuthorize;
  final VoidCallback onDone;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final type = row.str('type');
    final status = row.str('status');

    Future<void> act(String action) async {
      String? note;
      if (action == 'REJECT') {
        note = await askText(context, title: tr('Why is it rejected?'), confirm: tr('Reject'));
        if (note == null || note.trim().isEmpty) return;
      }
      try {
        await ref.read(apiProvider).patch('/fleet/logbook/${row.str('id')}', {'action': action, 'notes': ?note});
        if (context.mounted) showMessage(context, tr.code(action == 'REJECT' ? 'REJECTED' : action == 'VERIFY' ? 'VERIFIED' : 'AUTHORIZED'));
        onDone();
      } catch (e) {
        if (context.mounted) showMessage(context, e.toString(), error: true);
      }
    }

    final canV = canVerify && status == 'SUBMITTED';
    final canA = canAuthorize && (status == 'SUBMITTED' || status == 'VERIFIED');
    return TileCard(
      icon: switch (type) { 'FUEL' => Iconsax.gas_station, 'OIL' => Iconsax.drop, _ => Iconsax.setting_2 },
      iconColor: switch (type) { 'FUEL' => Accents.amber, 'OIL' => Accents.teal, _ => Accents.violet },
      title: [
        truck == null ? null : PlateChip.format(truck!),
        switch (type) {
          'FUEL' => '${fmtNum(row.number('fuelLitres'), decimals: 0)} L',
          'OIL' => '${fmtNum(row.number('oilLitres'), decimals: 1)} L ${row.str('oilType') ?? ''}',
          _ => row.str('repairDescription') ?? tr('Repair'),
        },
      ].whereType<String>().join(' · '),
      subtitle: [
        fmtDateTime(row.date('entryDate'), lang: tr.lang),
        row.str('fuelStation'),
        if (row.number('distanceKm') != null) '${fmtNum(row.number('distanceKm'), decimals: 0)} km',
        if (row.number('fuelCost') != null) fmtMoney(row.number('fuelCost')),
        if (row.number('repairCost') != null) fmtMoney(row.number('repairCost')),
        row.str('workshopJobNumber'),
      ].whereType<String>().join(' · '),
      trailing: StatusChip(status),
      footer: canV || canA
          ? Row(children: [
              Expanded(child: OutlinedButton(onPressed: () => act('REJECT'), child: Text(tr('Reject')))),
              const SizedBox(width: 8),
              if (canV && !canA) Expanded(child: FilledButton(onPressed: () => act('VERIFY'), child: Text(tr('Verify')))),
              if (canA) Expanded(child: FilledButton(onPressed: () => act('AUTHORIZE'), child: Text(tr('Authorize')))),
            ])
          : null,
    );
  }
}
