import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';

/// Post planned route charges for many trucks at once, as on the web. Every
/// active trip is listed with its route's planned charges; pick a charge type
/// (say every weighbridge), select all unpaid, confirm once, and each posts to
/// its shipment as paid at the planned amount (no approval). A TC sees only
/// their own trucks — the server enforces that.
/// GET/POST /fleet/expenses/planned-charges

bool canPostBulkCharges(Session s) => s.role != 'DRIVER' && s.can('fleet.expense.submit');

const _methods = [('CASH', 'Cash'), ('MOBILE_MONEY', 'Mobile money'), ('CARD', 'Card'), ('BANK', 'Bank'), ('VOUCHER', 'Voucher'), ('COMPANY_ACCOUNT', 'Company account')];

String _typeOf(Json c) => '${c.str('code')}|${(c.str('label') ?? '').trim().toLowerCase()}';
String _key(String tripId, String chargeId) => '$tripId|$chargeId';

class BulkRouteChargesScreen extends ConsumerStatefulWidget {
  const BulkRouteChargesScreen({super.key});

  @override
  ConsumerState<BulkRouteChargesScreen> createState() => _BulkRouteChargesScreenState();
}

class _BulkRouteChargesScreenState extends ConsumerState<BulkRouteChargesScreen> {
  Json? _data;
  String? _error;
  String _route = '';
  String _type = '';
  String _q = '';
  final Set<String> _picked = {};
  DateTime _paidOn = DateTime.now();
  String _method = 'CASH';
  bool _posting = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final d = asJson(await ref.read(apiProvider).get('/fleet/expenses/planned-charges', cache: false));
      if (mounted) setState(() => _data = d);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    }
  }

  List<Json> get _trips => _data?.list('trips') ?? const [];

  /// Trips shown under the filters, each with only the charges that match.
  List<(Json, List<Json>)> get _visible {
    final needle = _q.trim().toLowerCase();
    return [
      for (final t in _trips)
        if ((_route.isEmpty || t.obj('route')?.str('id') == _route) &&
            (needle.isEmpty || [t.str('truck'), t.str('shipmentNumber'), t.str('number'), t.str('driver'), t.obj('route')?.str('name')].any((v) => (v ?? '').toLowerCase().contains(needle))))
          (t, t.list('charges').where((c) => _type.isEmpty || _typeOf(c) == _type).toList()),
    ].where((e) => e.$2.isNotEmpty).toList();
  }

  bool _open(Json c) => c['recorded'] == null && c['fixed'] != false;

  List<(Json, Json)> get _selection => [
        for (final t in _trips)
          for (final c in t.list('charges'))
            if (_picked.contains(_key(t.str('id')!, c.str('id')!))) (t, c),
      ];

  String _sumText(List<(Json, Json)> sel) {
    final m = <String, double>{};
    for (final (_, c) in sel) {
      final cur = c.str('currency') ?? 'TZS';
      m[cur] = (m[cur] ?? 0) + (c.number('amount') ?? 0);
    }
    return m.entries.map((e) => fmtMoney(e.value, e.key)).join(' + ');
  }

  Future<void> _post() async {
    final tr = ref.read(trProvider);
    final sel = _selection;
    final trucks = sel.map((e) => e.$1.str('id')).toSet().length;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('${tr('Post')} ${sel.length} ${tr('charges as paid?')}'),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(_sumText(sel), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 18)),
          Text('${sel.length} ${tr('planned charges on')} $trucks ${tr(trucks == 1 ? 'truck' : 'trucks')}'),
          const SizedBox(height: 10),
          Text(tr('Each posts to its shipment at the planned amount, with no approval needed.')),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
          FilledButton(style: FilledButton.styleFrom(backgroundColor: Accents.green), onPressed: () => Navigator.pop(ctx, true), child: Text(tr('Yes, post them'))),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    setState(() => _posting = true);
    try {
      final res = asJson(await ref.read(apiProvider).post('/fleet/expenses/planned-charges', {
        'items': [for (final (t, c) in sel) {'tripId': t.str('id'), 'routeChargeId': c.str('id')}],
        'expenseDate': DateTime(_paidOn.year, _paidOn.month, _paidOn.day, 12).toUtc().toIso8601String(),
        'paymentMethod': _method,
      }));
      if (!mounted) return;
      final posted = res.list('posted').length;
      final skipped = res.list('skipped');
      showMessage(context, '$posted ${tr('posted as paid')}${skipped.isEmpty ? '' : ' · ${skipped.length} ${tr('not posted')}: ${skipped.first.str('reason') ?? ''}'}', error: skipped.isNotEmpty);
      _picked.clear();
      await _load();
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _posting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final routes = _data?.list('routes') ?? const <Json>[];
    final types = <String, String>{};
    for (final t in _trips) {
      for (final c in t.list('charges')) {
        types.putIfAbsent(_typeOf(c), () => c.str('label') ?? '');
      }
    }
    final visible = _visible;
    final openKeys = [for (final (t, cs) in visible) for (final c in cs) if (_open(c)) _key(t.str('id')!, c.str('id')!)];
    final allPicked = openKeys.isNotEmpty && openKeys.every(_picked.contains);
    final sel = _selection;
    final trucks = sel.map((e) => e.$1.str('id')).toSet().length;

    return Scaffold(
      appBar: AppBar(title: Text(tr('Route charges for many trucks'))),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 140), children: [
          Text(tr('Planned charges were approved with the route: pick them across trucks and post them as paid in one go.'), style: TextStyle(fontSize: 12.5, color: scheme.onSurfaceVariant)),
          const SizedBox(height: 10),
          if (_error != null) AlertStrip(message: _error!, tone: AlertTone.error),
          if (_data == null && _error == null) const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator())),
          if (_data != null) ...[
            Row(children: [
              Expanded(
                child: DropdownButtonFormField<String>(
                  isExpanded: true,
                  initialValue: _route,
                  decoration: InputDecoration(labelText: tr('Route')),
                  items: [DropdownMenuItem(value: '', child: Text(tr('All routes'))), for (final r in routes) DropdownMenuItem(value: r.str('id')!, child: Text(r.str('name') ?? '', overflow: TextOverflow.ellipsis))],
                  onChanged: (v) => setState(() => _route = v ?? ''),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: DropdownButtonFormField<String>(
                  isExpanded: true,
                  initialValue: _type,
                  decoration: InputDecoration(labelText: tr('Charge')),
                  items: [DropdownMenuItem(value: '', child: Text(tr('All charges'))), for (final e in types.entries) DropdownMenuItem(value: e.key, child: Text(e.value, overflow: TextOverflow.ellipsis))],
                  onChanged: (v) => setState(() => _type = v ?? ''),
                ),
              ),
            ]),
            const SizedBox(height: 10),
            TextField(decoration: InputDecoration(prefixIcon: const Icon(Iconsax.search_normal_1), hintText: tr('Truck, shipment or driver')), onChanged: (v) => setState(() => _q = v)),
            const SizedBox(height: 10),
            Align(
              alignment: Alignment.centerLeft,
              child: OutlinedButton.icon(
                onPressed: openKeys.isEmpty ? null : () => setState(() => allPicked ? _picked.removeAll(openKeys) : _picked.addAll(openKeys)),
                icon: Icon(allPicked ? Iconsax.close_square : Iconsax.tick_square, size: 18),
                label: Text(allPicked ? tr('Clear selection') : '${tr('Select all')} ${openKeys.length} ${tr('unpaid')}'),
              ),
            ),
            const SizedBox(height: 8),
            if (visible.isEmpty)
              Padding(
                padding: const EdgeInsets.all(24),
                child: Text(_trips.isEmpty ? tr('No active trips with planned route charges.') : tr('No trucks match these filters.'), textAlign: TextAlign.center),
              ),
            for (final (t, cs) in visible) _truckCard(t, cs, tr),
          ],
        ]),
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              Expanded(
                child: InkWell(
                  onTap: () async {
                    final now = DateTime.now();
                    final d = await showDatePicker(context: context, initialDate: _paidOn, firstDate: now.subtract(const Duration(days: 60)), lastDate: now);
                    if (d != null) setState(() => _paidOn = d);
                  },
                  child: InputDecorator(decoration: InputDecoration(labelText: tr('Date paid'), isDense: true), child: Text(fmtDate(_paidOn, lang: tr.lang))),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: DropdownButtonFormField<String>(
                  isExpanded: true,
                  initialValue: _method,
                  isDense: true,
                  decoration: InputDecoration(labelText: tr('Paid by'), isDense: true),
                  items: [for (final (v, l) in _methods) DropdownMenuItem(value: v, child: Text(tr(l)))],
                  onChanged: (v) => setState(() => _method = v ?? 'CASH'),
                ),
              ),
            ]),
            const SizedBox(height: 8),
            FilledButton(
              style: FilledButton.styleFrom(backgroundColor: Accents.green),
              onPressed: sel.isEmpty || _posting ? null : _post,
              child: Text(_posting
                  ? tr('Posting…')
                  : sel.isEmpty
                      ? tr('Nothing selected')
                      : '${tr('Post')} ${sel.length} ${tr('as paid')} · $trucks ${tr(trucks == 1 ? 'truck' : 'trucks')} · ${_sumText(sel)}'),
            ),
          ]),
        ),
      ),
    );
  }

  Widget _truckCard(Json t, List<Json> cs, Tr tr) {
    final id = t.str('id')!;
    final keys = [for (final c in cs) if (_open(c)) _key(id, c.str('id')!)];
    final all = keys.isNotEmpty && keys.every(_picked.contains);
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: SectionCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Checkbox(value: all ? true : keys.any(_picked.contains) ? null : false, tristate: true, onChanged: keys.isEmpty ? null : (_) => setState(() => all ? _picked.removeAll(keys) : _picked.addAll(keys))),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${t.str('truck') ?? '—'} · ${t.str('shipmentNumber') ?? t.str('number') ?? ''}', style: const TextStyle(fontWeight: FontWeight.w900)),
                Text([t.str('driver'), t.obj('route')?.str('name')].whereType<String>().join(' · '), style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
              ]),
            ),
          ]),
          const SizedBox(height: 6),
          Wrap(spacing: 6, runSpacing: 6, children: [for (final c in cs) _chip(id, c, tr)]),
        ]),
      ),
    );
  }

  Widget _chip(String tripId, Json c, Tr tr) {
    final k = _key(tripId, c.str('id')!);
    final rec = c.obj('recorded');
    final paid = rec?.str('status') == 'PAID';
    final on = _picked.contains(k);
    final blocked = rec != null || c['fixed'] == false;
    final color = paid ? Accents.green : rec != null ? Accents.amber : on ? Accents.blue : Accents.slate;
    final sub = paid
        ? '${tr('paid')} ${fmtDate(rec!.date('date'), lang: tr.lang)}'
        : rec != null
            ? tr('waiting approval')
            : c['fixed'] == false
                ? tr('add on the shipment')
                : fmtMoney(c.number('amount'), c.str('currency'));
    return Opacity(
      opacity: c['fixed'] == false && rec == null ? .55 : 1,
      child: FilterChip(
        selected: on,
        showCheckmark: !blocked,
        avatar: paid ? const Icon(Iconsax.tick_circle, size: 16, color: Accents.green) : rec != null ? const Icon(Iconsax.clock, size: 16, color: Accents.amber) : null,
        label: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
          Text(c.str('label') ?? '', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5)),
          Text(sub, style: TextStyle(fontSize: 11, color: color, fontWeight: rec != null ? FontWeight.w800 : FontWeight.w500)),
        ]),
        side: BorderSide(color: color.withValues(alpha: .5)),
        backgroundColor: color.withValues(alpha: .06),
        selectedColor: Accents.blue.withValues(alpha: .14),
        onSelected: blocked ? null : (v) => setState(() => v ? _picked.add(k) : _picked.remove(k)),
      ),
    );
  }
}
