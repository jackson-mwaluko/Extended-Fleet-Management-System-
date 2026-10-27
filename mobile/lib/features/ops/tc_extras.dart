import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/resource.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/contact_actions.dart';
import '../../widgets/photo_field.dart';
import '../../widgets/search_picker.dart';
import '../../widgets/ui.dart';
import 'ops_data.dart';
import 'trips_screens.dart';
import 'truck_detail_screen.dart';

// ── Insights (web: My Transport Desk snapshot + Fleet Intelligence) ─────────

/// GET /fleet/my-fleet/insights?days= — mileage, fuel, cost, fines, overstay,
/// driver scorecards and next actions for the TC's own trucks.
final tcInsightsProvider = FutureProvider.autoDispose.family<Json, int>((ref, days) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/fleet/my-fleet/insights', query: {'days': days}));
});

class TcInsightsScreen extends ConsumerStatefulWidget {
  const TcInsightsScreen({super.key});

  @override
  ConsumerState<TcInsightsScreen> createState() => _TcInsightsScreenState();
}

class _TcInsightsScreenState extends ConsumerState<TcInsightsScreen> {
  int _days = 30;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final index = ref.watch(fleetIndexProvider).value;
    return Scaffold(
      appBar: AppBar(title: Text(tr('My fleet insights'))),
      floatingActionButton: session.canAny(['fleet.fine.create', 'fleet.fine.manage'])
          ? FloatingActionButton.extended(
              onPressed: () async {
                if (await showRecordFine(context, ref) == true) ref.invalidate(tcInsightsProvider(_days));
              },
              icon: const Icon(Iconsax.judge),
              label: Text(tr('Record fine')),
            )
          : null,
      body: AsyncBody<Json>(
        value: ref.watch(tcInsightsProvider(_days)),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(tcInsightsProvider(_days).future).then((_) {}),
        builder: (data) {
          final s = data.obj('summary') ?? const {};
          final currency = data.str('currency') ?? 'TZS';
          final actions = data.list('nextActions');
          final cards = data.list('driverScorecards');
          final fines = data.list('fines').where((f) => !const {'PAID', 'CANCELLED'}.contains(f.str('status'))).toList();
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 100), children: [
            SegmentedButton<int>(
              segments: [
                ButtonSegment(value: 7, label: Text(tr('7 days'))),
                ButtonSegment(value: 30, label: Text(tr('30 days'))),
                ButtonSegment(value: 90, label: Text(tr('90 days'))),
              ],
              selected: {_days},
              showSelectedIcon: false,
              onSelectionChanged: (v) => setState(() => _days = v.first),
            ),
            const SizedBox(height: 12),
            KpiGrid(children: [
              KpiTile(label: tr('Mileage'), value: s.number('mileageKm'), suffix: ' km', icon: Iconsax.routing, color: Accents.blue),
              KpiTile(
                label: tr('Fuel'),
                value: s.number('fuelLitres'),
                suffix: ' L',
                icon: Iconsax.gas_station,
                color: Accents.amber,
                caption: fmtMoneyCompact(s.number('fuelCost'), currency),
              ),
              KpiTile(
                label: tr('Operating cost'),
                value: s.number('totalOperatingCost'),
                prefix: '$currency ',
                icon: Iconsax.wallet_money,
                color: Accents.violet,
                caption: s.number('costPerKm') == null ? null : '${fmtMoney(s.number('costPerKm'), currency)} / km',
              ),
              KpiTile(
                label: tr('Unpaid fines'),
                value: s.number('unpaidFines'),
                icon: Iconsax.judge,
                color: Accents.red,
                caption: fmtMoneyCompact(s.number('fineAmount'), currency),
              ),
              KpiTile(
                label: tr('Overstay'),
                value: s.number('overstay'),
                icon: Iconsax.timer_1,
                color: Accents.red,
                caption: '${fmtNum(s.number('overstayWarning'), decimals: 0)} ${tr('approaching')}',
              ),
              KpiTile(
                label: tr('Driver score'),
                value: s.number('avgDriverScore'),
                icon: Iconsax.medal_star,
                color: Accents.teal,
                caption: '${fmtNum(s.number('driversNeedAttention'), decimals: 0)} ${tr('need attention')}',
              ),
            ]),
            if (actions.isNotEmpty) ...[
              SectionHeader(tr('Needs your attention'), count: actions.length),
              for (final a in actions.take(15))
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: TileCard(
                    icon: _actionIcon(a.str('type')),
                    iconColor: _priorityColor(a.str('priority')),
                    title: a.str('title') ?? '',
                    subtitle: [a.str('truck') == null || a.str('truck') == '—' ? null : PlateChip.format(a.str('truck')!), a.str('detail')].whereType<String>().join(' · '),
                    trailing: Tag(tr.code(a.str('priority')), color: _priorityColor(a.str('priority'))),
                    onTap: () {
                      final row = index?.rowForVehicle(a.str('vehicleId'));
                      if (row != null) {
                        Navigator.of(context).push(MaterialPageRoute(builder: (_) => TruckDetailScreen(row: row)));
                      } else if (a.str('tripId') != null) {
                        openTrip(context, a.str('tripId')!);
                      }
                    },
                  ).animateIn(i++),
                ),
            ],
            if (cards.isNotEmpty) ...[
              SectionHeader(tr('Driver scorecards'), count: cards.length),
              for (final c in cards) Padding(padding: const EdgeInsets.only(bottom: 8), child: _ScorecardTile(card: c).animateIn(i++)),
            ],
            if (fines.isNotEmpty) ...[
              SectionHeader(tr('Open fines'), count: fines.length),
              for (final f in fines.take(20))
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: TileCard(
                    icon: Iconsax.judge,
                    iconColor: Accents.red,
                    title: '${tr.code(f.str('category'))} · ${fmtMoney(f.number('amount'), f.str('currency'))}',
                    subtitle: [f.str('truck'), f.str('driver'), f.str('location')].whereType<String>().where((x) => x != '—').join(' · '),
                    trailing: StatusChip(f.str('approvalStatus') ?? f.str('status')),
                  ).animateIn(i++),
                ),
            ],
          ]);
        },
      ),
    );
  }

  static Color _priorityColor(String? p) => switch (p) { 'CRITICAL' => Accents.red, 'HIGH' => const Color(0xFFEA580C), 'MEDIUM' => Accents.amber, _ => Accents.slate };

  static IconData _actionIcon(String? type) => switch (type) {
        'OVERSTAY' || 'OVERSTAY_WARNING' || 'MANUAL_OVERSTAY' => Iconsax.timer_1,
        'START_JOURNEY' => Iconsax.truck_fast,
        'MISSING_TONNAGE' || 'OFFLOADING_TONNAGE' => Iconsax.weight,
        'BORDER' => Iconsax.flag,
        'REFUEL_PLAN' => Iconsax.gas_station,
        'LOCATION' => Iconsax.location_slash,
        'FINE' => Iconsax.judge,
        'DRIVER_PERFORMANCE' || 'DRIVER_DOCUMENT' || 'POST_TRIP_CHECK' => Iconsax.user_edit,
        _ => Iconsax.info_circle,
      };
}

class _ScorecardTile extends ConsumerWidget {
  const _ScorecardTile({required this.card});
  final Json card;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final score = card.number('overallScore');
    final color = score == null ? Accents.slate : score >= 75 ? Accents.green : score >= 55 ? Accents.amber : Accents.red;
    final parts = [
      ('safetyScore', tr('Safety')),
      ('reliabilityScore', tr('Reliability')),
      ('inspectionScore', tr('Inspections')),
      ('deliveryScore', tr('Delivery')),
      ('fuelScore', tr('Fuel')),
    ].where((p) => card.number(p.$1) != null);
    return TileCard(
      icon: Iconsax.user,
      iconColor: color,
      title: card.str('driverName') ?? tr('Driver'),
      subtitle: [card.str('truck') == '—' ? null : card.str('truck'), '${card.number('completedTrips')?.round() ?? 0} ${tr('trips')}'].whereType<String>().join(' · '),
      trailing: Text(score == null ? '—' : '${score.round()}', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w900, color: color)),
      footer: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Wrap(spacing: 6, runSpacing: 6, children: [for (final (key, label) in parts) Tag('$label ${card.number(key)!.round()}', color: Accents.slate)]),
        for (final alert in (card['alerts'] as List? ?? const []).whereType<String>())
          Padding(padding: const EdgeInsets.only(top: 6), child: Text('• $alert', style: const TextStyle(color: Accents.red, fontWeight: FontWeight.w600, fontSize: 13))),
        if (card.str('phone') != null)
          Align(alignment: Alignment.centerRight, child: ContactButtons(name: card.str('driverName') ?? '', phone: card.str('phone'), role: tr('Driver'))),
      ]),
    );
  }
}

// ── Record a fine ───────────────────────────────────────────────────────────

const fineCategories = ['OVERSPEEDING', 'OVERLOADING', 'PARKING', 'DOCUMENTATION', 'DANGEROUS_DRIVING', 'WEIGHBRIDGE', 'PERMIT', 'OTHER'];

/// Records a traffic/authority fine against one of the user's trucks
/// (POST /fleet/fines, evidence via /fleet/uploads/fine-evidence).
Future<bool?> showRecordFine(BuildContext context, WidgetRef ref, {String? vehicleId}) {
  final tr = ref.read(trProvider);
  return showActionSheet<bool>(context, title: tr('Record fine'), builder: (_) => _FineForm(vehicleId: vehicleId));
}

class _FineForm extends ConsumerStatefulWidget {
  const _FineForm({this.vehicleId});
  final String? vehicleId;

  @override
  ConsumerState<_FineForm> createState() => _FineFormState();
}

class _FineFormState extends ConsumerState<_FineForm> {
  late String? _vehicleId = widget.vehicleId;
  String _category = 'OVERSPEEDING';
  String _party = 'DRIVER';
  final _amount = TextEditingController();
  final _authority = TextEditingController();
  final _control = TextEditingController();
  final _location = TextEditingController();
  final _description = TextEditingController();
  DateTime _date = DateTime.now();
  XFile? _photo;
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_amount, _authority, _control, _location, _description]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save(List<Json> rows) async {
    final tr = ref.read(trProvider);
    final amount = double.tryParse(_amount.text.replaceAll(',', '').trim());
    if (_vehicleId == null || amount == null || amount <= 0) {
      showMessage(context, tr('Choose the truck and enter the amount'), error: true);
      return;
    }
    setState(() => _busy = true);
    try {
      final api = ref.read(apiProvider);
      final row = rows.where((r) => r.obj('vehicle')?.str('id') == _vehicleId).firstOrNull;
      final attachments = <Json>[];
      if (_photo != null) {
        final f = await api.upload(_photo!, path: '/fleet/uploads/fine-evidence');
        attachments.add({'key': f['key'], 'url': f['url'], 'fileName': f['fileName'], 'mimeType': f['mimeType']});
      }
      String? text(TextEditingController c) => c.text.trim().isEmpty ? null : c.text.trim();
      await api.post('/fleet/fines', {
        'vehicleId': _vehicleId,
        'driverId': row?.obj('driver')?.str('id'),
        'tripId': row?.obj('trip')?.str('id'),
        'category': _category,
        'amount': amount,
        'currency': 'TZS',
        'authority': text(_authority),
        'controlNumber': text(_control),
        'location': text(_location),
        'description': text(_description),
        'responsibleParty': _party,
        'fineDate': DateTime.utc(_date.year, _date.month, _date.day).toIso8601String(),
        if (attachments.isNotEmpty) 'attachments': attachments,
      });
      if (!mounted) return;
      showMessage(context, tr('Fine recorded — sent for approval'));
      Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final rows = ref.watch(myFleetProvider).value?.list('rows') ?? const <Json>[];
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SearchPickerField<String>(
        label: tr('Truck'),
        icon: Iconsax.truck,
        searchHint: tr('Search truck or driver'),
        value: _vehicleId,
        options: [
          for (final r in rows)
            if (r.obj('vehicle')?.str('id') != null)
              PickerOption(r.obj('vehicle')!.str('id')!, PlateChip.format(r.obj('vehicle')!.str('registrationNumber') ?? '—'),
                  subtitle: r.obj('driver')?.str('displayName'),
                  keywords: [r.obj('vehicle')!.str('registrationNumber'), PlateChip.format(r.obj('vehicle')!.str('registrationNumber') ?? ''), r.obj('driver')?.str('displayName'), r.obj('trailer')?.str('registrationNumber')].whereType<String>().join(' ')),
        ],
        onChanged: (v) => setState(() => _vehicleId = v),
      ),
      const SizedBox(height: 12),
      ChoicePills<String>(options: fineCategories, value: _category, label: (c) => tr.code(c), onChanged: (c) => setState(() => _category = c)),
      const SizedBox(height: 12),
      TextField(controller: _amount, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: '${tr('Amount')} (TZS) *')),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(child: TextField(controller: _authority, decoration: InputDecoration(labelText: tr('Authority')))),
        const SizedBox(width: 10),
        Expanded(child: TextField(controller: _control, decoration: InputDecoration(labelText: tr('Control number')))),
      ]),
      const SizedBox(height: 12),
      TextField(controller: _location, decoration: InputDecoration(labelText: tr('Location'), prefixIcon: const Icon(Iconsax.location, size: 20))),
      const SizedBox(height: 12),
      OutlinedButton.icon(
        onPressed: () async {
          final now = DateTime.now();
          final picked = await showDatePicker(context: context, initialDate: _date, firstDate: now.subtract(const Duration(days: 365)), lastDate: now);
          if (picked != null) setState(() => _date = picked);
        },
        icon: const Icon(Iconsax.calendar_1, size: 18),
        label: Text('${tr('Fine date')} ${fmtDateTime(_date, lang: tr.lang).split(',').first}'),
      ),
      const SizedBox(height: 12),
      Text(tr('Who is responsible?'), style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 6),
      ChoicePills<String>(options: const ['DRIVER', 'COMPANY'], value: _party, label: (c) => tr.code(c), onChanged: (c) => setState(() => _party = c)),
      const SizedBox(height: 12),
      TextField(controller: _description, maxLines: 2, decoration: InputDecoration(labelText: tr('Description'))),
      const SizedBox(height: 12),
      PhotoField(label: 'Fine evidence (photo of the ticket)', file: _photo, onChanged: (f) => setState(() => _photo = f)),
      const SizedBox(height: 16),
      GradientButton(label: _busy ? tr('Saving…') : tr('Record fine'), onPressed: _busy ? null : () => _save(rows)),
    ]);
  }
}

// ── Odometer ────────────────────────────────────────────────────────────────

/// POST /fleet/vehicles/:id/odometer — the dashboard reading; it can only go up.
Future<void> updateOdometer(BuildContext context, WidgetRef ref, Json vehicle) async {
  final tr = ref.read(trProvider);
  final current = vehicle.number('currentOdometer');
  final value = await askText(
    context,
    title: '${tr('Odometer')} · ${PlateChip.format(vehicle.str('registrationNumber') ?? '')}${current == null ? '' : ' (${fmtNum(current, decimals: 0)} km)'}',
    confirm: tr('Save'),
    number: true,
  );
  final next = double.tryParse((value ?? '').replaceAll(',', '').trim());
  if (next == null || !context.mounted) return;
  try {
    await ref.read(apiProvider).post('/fleet/vehicles/${vehicle.str('id')}/odometer', {'odometer': next});
    await reloadAfterChange(ref, myFleetResource, myFleetProvider);
    if (context.mounted) showMessage(context, '${tr('Odometer')} ${fmtNum(next, decimals: 0)} km');
  } catch (e) {
    if (context.mounted) showMessage(context, e.toString(), error: true);
  }
}

// ── Truck history ───────────────────────────────────────────────────────────

const _historyCategories = ['all', 'trips', 'revenue', 'fuel', 'expenses', 'fines', 'maintenance', 'loading', 'offloading', 'drivers', 'updates'];

/// Key: (vehicleId or '' for "my truck", category, page). Drivers read their
/// own truck from /fleet/me/truck-history: only since they were assigned, no revenue.
final _truckHistoryProvider = FutureProvider.autoDispose.family<Json, (String, String, int)>((ref, key) async {
  final (vehicleId, category, page) = key;
  final path = vehicleId.isEmpty ? '/fleet/me/truck-history' : '/fleet/vehicles/$vehicleId/history';
  return asJson(await ref.watch(apiProvider).get(path, query: {'category': category, 'page': page}));
});

class TruckHistoryScreen extends ConsumerWidget {
  const TruckHistoryScreen({super.key, required this.vehicleId, required this.registration}) : driverView = false;

  /// The signed-in driver's own truck history.
  const TruckHistoryScreen.myTruck({super.key, this.registration = ''})
      : vehicleId = '',
        driverView = true;
  final String vehicleId;
  final String registration;
  final bool driverView;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(registration.isEmpty ? tr('My truck history') : '${tr('Truck history')} · ${PlateChip.format(registration)}')),
      body: TruckHistoryView(vehicleId: vehicleId, driverView: driverView),
    );
  }
}

/// Truck history list with category filters, money totals and paging.
/// [vehicleId] empty + [driverView] = the signed-in driver's own truck.
class TruckHistoryView extends ConsumerStatefulWidget {
  const TruckHistoryView({super.key, required this.vehicleId, this.driverView = false, this.bottomPadding = 40});
  final String vehicleId;
  final bool driverView;
  final double bottomPadding;

  @override
  ConsumerState<TruckHistoryView> createState() => _TruckHistoryViewState();
}

class _TruckHistoryViewState extends ConsumerState<TruckHistoryView> {
  String _category = 'all';
  int _page = 1;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final key = (widget.vehicleId, _category, _page);
    return AsyncBody<Json>(
        value: ref.watch(_truckHistoryProvider(key)),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(_truckHistoryProvider(key).future).then((_) {}),
        builder: (data) {
          final counts = data.obj('counts') ?? const {};
          // Revenue is hidden from drivers, and from everyone while Finance is switched off.
          final hideRevenue = widget.driverView || !ref.watch(sessionProvider).moduleOn('finance');
          final options = _historyCategories.where((c) => (c == 'all' || (counts.number(c) ?? 0) > 0) && !(hideRevenue && c == 'revenue')).toList();
          final since = data.obj('driverView')?.date('since');
          final total = data.number('total') ?? 0;
          final limit = data.number('limit') ?? 25;
          final records = data.list('records');
          final finances = data.obj('finances') ?? const {};
          var i = 0;
          return ListView(padding: EdgeInsets.fromLTRB(16, 4, 16, widget.bottomPadding), children: [
            if (widget.driverView) ...[
              AlertStrip(
                tone: AlertTone.info,
                icon: Iconsax.truck,
                message: '${data.obj('vehicle')?.str('registrationNumber') ?? ''} · ${tr('Your time on this truck')}${since != null ? ' ${tr('since')} ${fmtDateTime(since, lang: tr.lang)}' : ''}. ${tr('Costs on the truck since you took it over are shown here.')}',
              ),
              const SizedBox(height: 12),
            ],
            FilterPills<String>(
              options: options,
              value: options.contains(_category) ? _category : 'all',
              counts: {'all': (data.number('total') ?? 0).round(), for (final c in options.where((c) => c != 'all')) c: counts.number(c)!.round()},
              label: (c) => c == 'all' ? tr('All') : tr.code(c.toUpperCase()),
              onChanged: (c) => setState(() {
                _category = c;
                _page = 1;
              }),
            ),
            if (finances.isNotEmpty) ...[
              const SizedBox(height: 12),
              Wrap(spacing: 6, runSpacing: 6, children: [
                for (final e in finances.entries.where((e) => !(hideRevenue && e.key == 'revenue')))
                  for (final t in asJsonList(e.value))
                    if (t.number('amount') != null) Tag('${tr.code(e.key.toUpperCase())} ${fmtMoneyCompact(t.number('amount'), t.str('currency'))}', color: Accents.slate),
              ]),
            ],
            const SizedBox(height: 12),
            if (records.isEmpty) EmptyView(title: tr('No history in this period'), icon: Iconsax.clock),
            for (final r in records) Padding(padding: const EdgeInsets.only(bottom: 8), child: _HistoryTile(record: r).animateIn(i++)),
            if (total > _page * limit || _page > 1)
              Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                TextButton.icon(onPressed: _page > 1 ? () => setState(() => _page--) : null, icon: const Icon(Iconsax.arrow_left_2, size: 18), label: Text(tr('Newer'))),
                Text('$_page / ${(total / limit).ceil()}'),
                TextButton.icon(onPressed: total > _page * limit ? () => setState(() => _page++) : null, icon: const Icon(Iconsax.arrow_right_3, size: 18), label: Text(tr('Older'))),
              ]),
          ]);
        },
    );
  }
}

class _HistoryTile extends ConsumerWidget {
  const _HistoryTile({required this.record});
  final Json record;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final details = record.list('details');
    final category = record.str('category');
    return Container(
      decoration: cardDecoration(context),
      child: ExpansionTile(
        shape: const Border(),
        leading: Icon(switch (category) {
          'trips' => Iconsax.routing,
          'fuel' => Iconsax.gas_station,
          'expenses' => Iconsax.receipt_2,
          'fines' => Iconsax.judge,
          'maintenance' => Iconsax.setting_2,
          'loading' || 'offloading' => Iconsax.box,
          'drivers' => Iconsax.user,
          _ => Iconsax.clock,
        }),
        title: Text(record.str('title') ?? tr.code(category?.toUpperCase()), style: const TextStyle(fontWeight: FontWeight.w800)),
        subtitle: Text([
          fmtDateTime(record.date('at'), lang: tr.lang),
          if (record.number('amount') != null) fmtMoney(record.number('amount'), record.str('currency')),
          record.str('status'),
        ].whereType<String>().where((s) => s.isNotEmpty).join(' · ')),
        childrenPadding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
        children: [
          for (final d in details)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 3),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                SizedBox(width: 120, child: Text(tr(d.str('label') ?? ''), style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 13))),
                Expanded(child: Text(_value(d['value'], tr), style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13))),
              ]),
            ),
        ],
      ),
    );
  }

  /// Dates come back as ISO strings; show them like the rest of the app.
  static String _value(Object? v, Tr tr) {
    final s = v?.toString() ?? '';
    final date = RegExp(r'^\d{4}-\d{2}-\d{2}T').hasMatch(s) ? DateTime.tryParse(s)?.toLocal() : null;
    return date == null ? s : fmtDateTime(date, lang: tr.lang);
  }
}
