import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:printing/printing.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import 'sub_route_form.dart';
import 'trip_budget.dart';

/// The Trip Plan, as on the web: one trip's own plan beside how it is going.
/// Route & allowance, days per stage (from loading), refuel stops, rest points
/// and overnights, planned charges (weighbridges, tolls, facilitation…) against
/// what was spent; sub routes (the client changed the offloading point after
/// departure); and the full Trip Report to print, save or share.
/// Reads and saves /fleet/trips/:id/plan; the report is /fleet/trips/:id/report.
Future<void> openTripPlan(BuildContext context, String tripId) =>
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => TripPlanScreen(tripId: tripId)));

/// Who may change a plan; the server checks again (a coordinator: their own trucks only).
bool canEditTripPlan(Session s) => s.role != 'DRIVER' && s.canAny(['fleet.trip.update', 'fleet.tc.trip.update']);

const stopKinds = {'REST': 'Rest point', 'OVERNIGHT': 'Overnight', 'WEIGHBRIDGE': 'Weighbridge', 'BORDER': 'Border', 'CHECKPOINT': 'Checkpoint', 'OTHER': 'Other'};
const chargeKinds = {
  'WEIGHBRIDGE': 'Weighbridge', 'TOLL': 'Toll', 'BORDER_FEE': 'Border fee', 'FACILITATION': 'Facilitation', 'PARKING': 'Parking',
  'ROAD_PERMIT': 'Road permit', 'CUSTOMS': 'Customs', 'ACCOMMODATION': 'Accommodation', 'MEALS': 'Meals', 'LOADING': 'Loading', 'OFFLOADING': 'Offloading', 'OTHER': 'Other',
};
const _stageStatus = {
  'ON_TIME': ('On time', Accents.green), 'LATE': ('Late', Accents.red), 'BREACHED': ('Over', Accents.red), 'APPROACHING': ('Nearly due', Accents.amber),
  'IN_PROGRESS': ('Running', Accents.blue), 'NOT_STARTED': ('Not started', Accents.slate), 'NO_TARGET': ('No plan', Accents.slate),
};

String _num(Object? v) => v == null ? '' : (v is num && v == v.roundToDouble() ? v.round().toString() : v.toString());

/// One editable row: its text fields by key, plus a fixed choice (kind / category).
class _Row {
  _Row(Map<String, Object?> values, {this.choice}) {
    for (final e in values.entries) {
      fields[e.key] = TextEditingController(text: _num(e.value));
    }
  }
  final fields = <String, TextEditingController>{};
  String? choice;
  String text(String k) => fields[k]?.text.trim() ?? '';
  void dispose() {
    for (final c in fields.values) {
      c.dispose();
    }
  }
}

class TripPlanScreen extends ConsumerStatefulWidget {
  const TripPlanScreen({super.key, required this.tripId});
  final String tripId;

  @override
  ConsumerState<TripPlanScreen> createState() => _TripPlanScreenState();
}

class _TripPlanScreenState extends ConsumerState<TripPlanScreen> {
  Json? _data;
  String? _error;
  bool _saving = false;
  bool _printing = false;
  final _distance = TextEditingController();
  final _overstay = TextEditingController();
  final _warning = TextEditingController();
  final _notes = TextEditingController();
  final _stages = <String, TextEditingController>{};
  List<_Row> _fuel = [];
  List<_Row> _stops = [];
  List<_Row> _charges = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final c in [_distance, _overstay, _warning, _notes, ..._stages.values]) {
      c.dispose();
    }
    for (final r in [..._fuel, ..._stops, ..._charges]) {
      r.dispose();
    }
    super.dispose();
  }

  void _fill(Json data) {
    final p = data.obj('plan') ?? const {};
    _distance.text = _num(p['distanceKm']);
    _overstay.text = _num(p['overstayDays']);
    _warning.text = _num(p['warningDays']);
    _notes.text = p.str('notes') ?? '';
    for (final c in _stages.values) {
      c.dispose();
    }
    _stages
      ..clear()
      ..addAll({for (final s in p.list('stages')) s.str('stage')!: TextEditingController(text: _num(s['targetDays']))});
    for (final r in [..._fuel, ..._stops, ..._charges]) {
      r.dispose();
    }
    _fuel = [for (final f in p.list('fuelPoints')) _Row({'locationName': f['locationName'], 'stationName': f['stationName'], 'expectedLitres': f['expectedLitres']})];
    _stops = [for (final s in p.list('stops')) _Row({'locationName': s['locationName'], 'nights': s['nights'] ?? 0}, choice: s.str('kind') ?? 'REST')];
    _charges = [for (final c in p.list('charges')) _Row({'location': c['location'], 'description': c['description'], 'plannedAmount': c['plannedAmount']}, choice: c.str('category') ?? 'WEIGHBRIDGE')];
    _data = data;
  }

  Future<void> _load() async {
    try {
      final data = asJson(await ref.read(apiProvider).get('/fleet/trips/${widget.tripId}/plan', cache: false));
      if (mounted) setState(() => _fill(data));
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    }
  }

  num? _n(String v) => v.trim().isEmpty ? null : num.tryParse(v.trim());

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    setState(() => _saving = true);
    try {
      final body = {
        'distanceKm': _n(_distance.text),
        'overstayDays': _n(_overstay.text),
        'warningDays': _n(_warning.text),
        'notes': _notes.text.trim(),
        'stages': [for (final e in _stages.entries) {'stage': e.key, 'targetDays': _n(e.value.text)}],
        'fuelPoints': [
          for (final f in _fuel)
            if (f.text('locationName').isNotEmpty) {'locationName': f.text('locationName'), 'stationName': f.text('stationName'), 'expectedLitres': _n(f.text('expectedLitres'))},
        ],
        'stops': [
          for (final s in _stops)
            if (s.text('locationName').isNotEmpty) {'kind': s.choice ?? 'REST', 'locationName': s.text('locationName'), 'nights': _n(s.text('nights')) ?? 0},
        ],
        'charges': [
          for (final c in _charges)
            if (c.text('plannedAmount').isNotEmpty)
              {'category': c.choice ?? 'WEIGHBRIDGE', 'location': c.text('location'), 'description': c.text('description'), 'plannedAmount': _n(c.text('plannedAmount')) ?? 0, 'currency': _data?.obj('trip')?.str('currency') ?? 'TZS'},
        ],
      };
      final data = asJson(await ref.read(apiProvider).put('/fleet/trips/${widget.tripId}/plan', body));
      if (!mounted) return;
      setState(() => _fill(data));
      showMessage(context, tr('Trip plan saved'));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _report() async {
    final tr = ref.read(trProvider);
    setState(() => _printing = true);
    try {
      final bytes = await ref.read(apiProvider).getBytes('/fleet/trips/${widget.tripId}/report', query: {'format': 'pdf'});
      final t = _data?.obj('trip');
      await Printing.layoutPdf(name: 'trip-report-${t?.str('shipmentNumber') ?? t?.str('number') ?? widget.tripId}.pdf', onLayout: (_) async => bytes);
    } catch (e) {
      if (mounted) showMessage(context, '${tr('Could not get the trip report')}: $e', error: true);
    } finally {
      if (mounted) setState(() => _printing = false);
    }
  }

  Widget _section(IconData icon, Color color, String title, String? sub, List<Widget> children, {VoidCallback? onAdd, String? addLabel}) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: SectionCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Container(width: 34, height: 34, decoration: BoxDecoration(color: color.withValues(alpha: .12), borderRadius: BorderRadius.circular(10)), child: Icon(icon, size: 18, color: color)),
            const SizedBox(width: 10),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                if (sub != null) Text(sub, style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
              ]),
            ),
            if (onAdd != null) TextButton.icon(onPressed: onAdd, icon: const Icon(Iconsax.add, size: 18), label: Text(addLabel ?? '')),
          ]),
          const SizedBox(height: 10),
          ...children,
        ]),
      ),
    );
  }

  Widget _field(TextEditingController c, String label, {bool number = false, bool enabled = true}) => TextField(
        controller: c,
        enabled: enabled,
        keyboardType: number ? const TextInputType.numberWithOptions(decimal: true) : TextInputType.text,
        decoration: InputDecoration(labelText: label, isDense: true),
      );

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final edit = canEditTripPlan(ref.watch(sessionProvider));
    final data = _data;
    final scheme = Theme.of(context).colorScheme;
    final t = data?.obj('trip');
    final cur = t?.str('currency') ?? 'TZS';
    final totals = data?.obj('totals') ?? const {};
    final actual = data?.obj('actual') ?? const {};
    final plan = data?.obj('plan') ?? const {};
    String money(Object? v) => '$cur ${fmtNum(v is num ? v : num.tryParse('$v'), decimals: 0)}';
    Widget remove(VoidCallback fn) => edit ? IconButton(icon: const Icon(Iconsax.trash, size: 18), tooltip: tr('Remove'), onPressed: fn) : const SizedBox.shrink();

    return Scaffold(
      appBar: AppBar(
        title: Text(t == null ? tr('Trip plan') : '${tr('Trip plan')} · ${t.str('shipmentNumber') ?? t.str('number') ?? ''}'),
        actions: [
          IconButton(
            tooltip: tr('Trip report'),
            onPressed: data == null || _printing ? null : _report,
            icon: _printing ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.printer),
          ),
        ],
      ),
      bottomNavigationBar: data != null && edit
          ? SafeArea(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                child: FilledButton.icon(
                  onPressed: _saving ? null : _save,
                  icon: _saving ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.tick_circle),
                  label: Text(tr('Save plan')),
                ),
              ),
            )
          : null,
      body: _error != null
          ? EmptyView(title: _error!, icon: Iconsax.warning_2)
          : data == null
              ? const Center(child: CircularProgressIndicator())
              : ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 24), children: [
                  Text([t?.str('truck'), t?.str('trailer'), t?.str('driver'), '${t?.str('origin') ?? '—'} → ${t?.str('destination') ?? '—'}', data.obj('route')?.str('name')].whereType<String>().join(' · '),
                      style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 13)),
                  const SizedBox(height: 10),
                  if (!plan.flag('saved') && edit)
                    Padding(padding: const EdgeInsets.only(bottom: 12), child: AlertStrip(message: tr("This plan comes from the route. Change anything for this trip and save; the route itself stays as it is."))),
                  if (data.obj('budget')?.number('totalCost') != null) Padding(padding: const EdgeInsets.only(bottom: 12), child: TripBudgetCard(budget: data.obj('budget')!)),

                  _section(Iconsax.routing, Accents.violet, tr('Route and allowance'), data.obj('route') == null ? tr('Custom route') : '${tr('Route')} ${data.obj('route')!.str('name')}', [
                    Row(children: [
                      Expanded(child: _field(_distance, tr('Distance (km)'), number: true, enabled: edit)),
                      const SizedBox(width: 10),
                      Expanded(child: _field(_overstay, tr('Overstay after (days)'), number: true, enabled: edit)),
                      const SizedBox(width: 10),
                      Expanded(child: _field(_warning, tr('Warn after (days)'), number: true, enabled: edit)),
                    ]),
                    const SizedBox(height: 10),
                    _field(_notes, tr('Notes for this trip'), enabled: edit),
                    if (actual.obj('overstay')?.str('status') != null)
                      Padding(padding: const EdgeInsets.only(top: 8), child: Text('${tr('Overstay now')}: ${tr.code(actual.obj('overstay')!.str('status'))}', style: TextStyle(fontSize: 12.5, color: scheme.onSurfaceVariant))),
                  ]),

                  _section(
                    Iconsax.routing_2, Accents.red, tr('Sub routes'),
                    data.list('subRoutes').isEmpty
                        ? tr('When the client changes where to offload after the truck has left')
                        : '${tr('Sold as')} ${t?.str('originalDestination') ?? '—'} · ${_num(t?['originalDistanceKm'])} km → ${t?.str('destination') ?? '—'} · ${_num(plan['distanceKm'])} km',
                    [
                      for (final r in data.list('subRoutes'))
                        Padding(
                          padding: const EdgeInsets.only(bottom: 8),
                          child: TileCard(
                            title: '${_num(r['sequence'])}. ${r.str('fromPoint') ?? '—'} → ${r.str('toPoint') ?? ''}',
                            subtitle: [
                              if (r.date('changedAt') != null) fmtDateTime(r.date('changedAt'), lang: tr.lang),
                              if (r.str('truckLocation') != null) '${tr('truck at')} ${r.str('truckLocation')}',
                              r.str('clientReference'),
                            ].whereType<String>().join(' · '),
                            footer: Wrap(spacing: 6, runSpacing: 6, children: [
                              Tag('${(r.number('extraKm') ?? 0) > 0 ? '+' : ''}${_num(r['extraKm'])} km', color: Accents.blue),
                              Tag(
                                r.str('chargeMode') == 'NONE'
                                    ? tr('No charge')
                                    : r.str('chargeMode') == 'RERATE'
                                        ? '${tr('Re-rated')} ${money(r['newRevenue'])}'
                                        : '+${money(r['chargeAmount'])}',
                                color: r.str('chargeMode') == 'NONE' ? Accents.slate : Accents.green,
                              ),
                              if (r['extraFuelLitres'] != null) Tag('${(r.number('extraFuelLitres') ?? 0) > 0 ? '+' : ''}${_num(r['extraFuelLitres'])} L', color: Accents.teal),
                              if ((r.number('extraDays') ?? 0) > 0) Tag('+${_num(r['extraDays'])} ${tr('days')}', color: Accents.amber),
                            ]),
                          ),
                        ),
                      if (data.list('subRoutes').isEmpty) Text('${tr('No sub routes. The trip still offloads at')} ${t?.str('destination') ?? '—'}.', style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 13)),
                    ],
                    onAdd: edit && t != null && !subRouteClosedStatuses.contains(t.str('status'))
                        ? () async {
                            final fresh = await recordSubRoute(context, title: tr('Record a sub route'), trip: t, distanceKm: plan.number('distanceKm'));
                            if (fresh != null && mounted) setState(() => _fill(fresh));
                          }
                        : null,
                    addLabel: tr('Record'),
                  ),

                  _section(Iconsax.timer_1, Accents.teal, tr('Days per stage'), tr('How long each stage may take, from loading onwards, beside what it actually took'), [
                    for (final s in plan.list('stages'))
                      Padding(
                        padding: const EdgeInsets.only(bottom: 10),
                        child: Row(children: [
                          Expanded(
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text(tr(s.str('label') ?? ''), style: const TextStyle(fontWeight: FontWeight.w700)),
                              Text(
                                '${tr('Actual')}: ${s['actualDays'] == null ? '—' : '${((s.number('actualDays') ?? 0) * 10).round() / 10} d'}',
                                style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
                              ),
                            ]),
                          ),
                          Tag(tr((_stageStatus[s.str('status')] ?? _stageStatus['NOT_STARTED']!).$1), color: (_stageStatus[s.str('status')] ?? _stageStatus['NOT_STARTED']!).$2),
                          const SizedBox(width: 10),
                          SizedBox(width: 92, child: _field(_stages[s.str('stage')] ?? TextEditingController(), tr('Days'), number: true, enabled: edit)),
                        ]),
                      ),
                  ]),

                  _section(Iconsax.gas_station, Accents.green, tr('Refuel stops'), '${tr('Planned')} ${fmtNum(totals.number('plannedFuelLitres'), decimals: 0)} L · ${tr('issued so far')} ${fmtNum(actual.number('fuelIssuedLitres'), decimals: 0)} L', [
                    for (final f in _fuel)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 8),
                        child: Row(children: [
                          Expanded(flex: 3, child: _field(f.fields['locationName']!, tr('Place'), enabled: edit)),
                          const SizedBox(width: 8),
                          Expanded(flex: 2, child: _field(f.fields['expectedLitres']!, tr('Litres'), number: true, enabled: edit)),
                          remove(() => setState(() => _fuel.remove(f..dispose()))),
                        ]),
                      ),
                    if (_fuel.isEmpty) Text(tr('No refuel stops planned.'), style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 13)),
                  ], onAdd: edit ? () => setState(() => _fuel.add(_Row({'locationName': '', 'stationName': '', 'expectedLitres': ''}))) : null, addLabel: tr('Add')),

                  _section(Iconsax.moon, Accents.violet, tr('Rest points, overnights and stops'), '${fmtNum(totals.number('plannedNights'), decimals: 0)} ${tr('nights on the road planned')}', [
                    for (final s in _stops)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 8),
                        child: Row(children: [
                          SizedBox(
                            width: 120,
                            child: DropdownButtonFormField<String>(
                              initialValue: s.choice,
                              isExpanded: true,
                              decoration: InputDecoration(labelText: tr('Kind'), isDense: true),
                              items: [for (final e in stopKinds.entries) DropdownMenuItem(value: e.key, child: Text(tr(e.value), overflow: TextOverflow.ellipsis))],
                              onChanged: edit ? (v) => setState(() => s.choice = v) : null,
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(child: _field(s.fields['locationName']!, tr('Place'), enabled: edit)),
                          const SizedBox(width: 8),
                          SizedBox(width: 64, child: _field(s.fields['nights']!, tr('Nights'), number: true, enabled: edit)),
                          remove(() => setState(() => _stops.remove(s..dispose()))),
                        ]),
                      ),
                    if (_stops.isEmpty) Text(tr('No stops planned.'), style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 13)),
                  ], onAdd: edit ? () => setState(() => _stops.add(_Row({'locationName': '', 'nights': 0}, choice: 'REST'))) : null, addLabel: tr('Add')),

                  _section(Iconsax.money_4, Accents.amber, tr('Planned charges'), tr('Weighbridges, tolls, border fees, facilitation and more'), [
                    for (final c in _charges)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 10),
                        child: Column(children: [
                          Row(children: [
                            Expanded(
                              child: DropdownButtonFormField<String>(
                                initialValue: c.choice,
                                isExpanded: true,
                                decoration: InputDecoration(labelText: tr('Kind'), isDense: true),
                                items: [for (final e in chargeKinds.entries) DropdownMenuItem(value: e.key, child: Text(tr(e.value), overflow: TextOverflow.ellipsis))],
                                onChanged: edit ? (v) => setState(() => c.choice = v) : null,
                              ),
                            ),
                            const SizedBox(width: 8),
                            Expanded(child: _field(c.fields['plannedAmount']!, '${tr('Amount')} ($cur)', number: true, enabled: edit)),
                            remove(() => setState(() => _charges.remove(c..dispose()))),
                          ]),
                          const SizedBox(height: 6),
                          _field(c.fields['location']!, tr('Where'), enabled: edit),
                        ]),
                      ),
                    if (_charges.isEmpty) Text(tr('No charges planned.'), style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 13)),
                    const SizedBox(height: 6),
                    Wrap(spacing: 8, runSpacing: 8, children: [
                      Tag('${tr('Planned')} ${money(totals['plannedCharges'])}', color: Accents.amber),
                      Tag('${tr('Spent so far')} ${money(totals['spent'])}', color: Accents.green),
                      Tag('${tr('Fines')} ${money(totals['fines'])}', color: (totals.number('fines') ?? 0) > 0 ? Accents.red : Accents.slate),
                    ]),
                  ], onAdd: edit ? () => setState(() => _charges.add(_Row({'location': '', 'description': '', 'plannedAmount': ''}, choice: 'WEIGHBRIDGE'))) : null, addLabel: tr('Add')),
                ]),
    );
  }
}
