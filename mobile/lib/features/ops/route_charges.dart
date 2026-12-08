import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';

/// The route's planned charges for one trip (tolls, weighbridges, border fees),
/// as on the web. A planned charge was approved with the route: tapping it
/// only asks to confirm it was paid, and it posts to the trip as paid (no
/// approval). Charges already recorded show as paid (or waiting).
/// GET /fleet/routes/:id/charges?tripId= · POST /fleet/expenses { routeChargeId }

const _methods = [('CASH', 'Cash'), ('MOBILE_MONEY', 'Mobile money'), ('CARD', 'Card'), ('BANK', 'Bank'), ('VOUCHER', 'Voucher'), ('COMPANY_ACCOUNT', 'Company account')];

bool canPostRouteCharges(Session s) => s.role != 'DRIVER' && s.can('fleet.expense.submit') && s.canAny(['fleet.route.view', 'fleet.trip.view']);

class RouteChargesCard extends ConsumerStatefulWidget {
  const RouteChargesCard({super.key, required this.trip, this.onChanged});
  final Json trip;
  final VoidCallback? onChanged;

  @override
  ConsumerState<RouteChargesCard> createState() => _RouteChargesCardState();
}

class _RouteChargesCardState extends ConsumerState<RouteChargesCard> {
  List<Json>? _charges;

  String? get _routeId => widget.trip.str('routeId');
  String get _tripId => widget.trip.str('id')!;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    if (_routeId == null) return setState(() => _charges = const []);
    try {
      final rows = await ref.read(apiProvider).get('/fleet/routes/$_routeId/charges', query: {'tripId': _tripId}, cache: false);
      if (mounted) setState(() => _charges = (rows is List ? rows : const []).map(asJson).toList());
    } catch (_) {
      if (mounted) setState(() => _charges = const []);
    }
  }

  Future<void> _tap(Json c) async {
    final tr = ref.read(trProvider);
    if (c['fixed'] == false) {
      showMessage(context, tr('This charge depends on the load: add it as an expense with the amount paid.'));
      return;
    }
    final paid = await showActionSheet<bool>(context, title: tr('Mark as paid?'), builder: (_) => _ConfirmCharge(trip: widget.trip, charge: c));
    if (paid == true) {
      await _load();
      widget.onChanged?.call();
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final charges = _charges;
    if (charges == null || charges.isEmpty) return const SizedBox.shrink();
    final open = charges.where((c) => c['recorded'] == null).length;
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: SectionCard(
        title: tr('Charges on this route'),
        icon: Iconsax.receipt_2,
        trailing: Text(open == 0 ? tr('All paid') : '$open ${tr('to pay')}', style: TextStyle(fontWeight: FontWeight.w800, color: open == 0 ? Accents.green : Accents.amber)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(tr('Planned and approved with the route · tap one when it is paid'), style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
          const SizedBox(height: 8),
          for (final c in charges) _chargeTile(c, tr),
        ]),
      ),
    );
  }

  Widget _chargeTile(Json c, Tr tr) {
    final rec = c.obj('recorded');
    final paid = rec?.str('status') == 'PAID';
    final color = paid ? Accents.green : rec != null ? Accents.amber : Accents.blue;
    final where = [c.str('location')].whereType<String>().where((l) => l != c.str('label')).join();
    final state = paid
        ? '${tr('Paid')} ${fmtDate(rec!.date('date'), lang: tr.lang)}'
        : rec != null
            ? tr(rec.str('status') == 'DRAFT' ? 'Saved as draft' : 'Waiting for approval')
            : c['fixed'] == false
                ? '${tr('per')} ${(c.str('basis') ?? '').replaceAll('PER_', '').toLowerCase()}'
                : tr('Tap when paid');
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Material(
        color: color.withValues(alpha: rec != null ? .08 : .04),
        borderRadius: BorderRadius.circular(12),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: rec != null ? null : () => _tap(c),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            child: Row(children: [
              Icon(paid ? Iconsax.tick_circle : rec != null ? Iconsax.clock : Iconsax.add_circle, color: color, size: 22),
              const SizedBox(width: 10),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(c.str('label') ?? '', style: const TextStyle(fontWeight: FontWeight.w800)),
                  Text([if (where.isNotEmpty) where, state].join(' · '), style: TextStyle(fontSize: 12, color: rec != null ? color : Theme.of(context).colorScheme.onSurfaceVariant, fontWeight: rec != null ? FontWeight.w700 : FontWeight.w500)),
                ]),
              ),
              Text(fmtMoney(rec?.number('amount') ?? c.number('amount'), c.str('currency')), style: const TextStyle(fontWeight: FontWeight.w900)),
            ]),
          ),
        ),
      ),
    );
  }
}

class _ConfirmCharge extends ConsumerStatefulWidget {
  const _ConfirmCharge({required this.trip, required this.charge});
  final Json trip;
  final Json charge;

  @override
  ConsumerState<_ConfirmCharge> createState() => _ConfirmChargeState();
}

class _ConfirmChargeState extends ConsumerState<_ConfirmCharge> {
  String _method = 'CASH';
  DateTime _paidOn = DateTime.now();
  bool _saving = false;
  String? _error;

  Future<void> _post() async {
    final c = widget.charge;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await ref.read(apiProvider).post('/fleet/expenses', {
        'tripId': widget.trip.str('id'),
        'routeChargeId': c.str('id'),
        'categoryCode': c.str('code'),
        'description': [c.str('label'), if (c.str('location') != null && c.str('location') != c.str('label')) c.str('location')].join(' · '),
        'amount': c.number('amount'),
        'currency': c.str('currency') ?? 'TZS',
        'expenseDate': DateTime(_paidOn.year, _paidOn.month, _paidOn.day, 12).toUtc().toIso8601String(),
        'paymentMethod': _method,
        'submit': true,
      });
      if (!mounted) return;
      showMessage(context, '${c.str('label')} · ${ref.read(trProvider)('posted as paid')}');
      Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final c = widget.charge;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(color: Accents.green.withValues(alpha: .08), borderRadius: BorderRadius.circular(12), border: Border.all(color: Accents.green.withValues(alpha: .35))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(c.str('label') ?? '', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
          if (c.str('location') != null && c.str('location') != c.str('label')) Text(c.str('location')!, style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
          const SizedBox(height: 4),
          Text(fmtMoney(c.number('amount'), c.str('currency')), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 22)),
        ]),
      ),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(
          child: DropdownButtonFormField<String>(
            isExpanded: true,
            initialValue: _method,
            decoration: InputDecoration(labelText: tr('Paid by')),
            items: [for (final (v, l) in _methods) DropdownMenuItem(value: v, child: Text(tr(l)))],
            onChanged: (v) => setState(() => _method = v ?? 'CASH'),
          ),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: InkWell(
            onTap: () async {
              final now = DateTime.now();
              final d = await showDatePicker(context: context, initialDate: _paidOn, firstDate: now.subtract(const Duration(days: 60)), lastDate: now);
              if (d != null) setState(() => _paidOn = d);
            },
            child: InputDecorator(decoration: InputDecoration(labelText: tr('Date paid')), child: Text(fmtDate(_paidOn, lang: tr.lang))),
          ),
        ),
      ]),
      const SizedBox(height: 10),
      Text(tr('This charge is planned on the route, so it posts straight to the shipment costs: no approval needed.'), style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
      if (_error != null) ...[const SizedBox(height: 10), AlertStrip(message: _error!, tone: AlertTone.error)],
      const SizedBox(height: 14),
      FilledButton.icon(
        onPressed: _saving ? null : _post,
        style: FilledButton.styleFrom(backgroundColor: Accents.green),
        icon: _saving ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.check),
        label: Text(_saving ? tr('Saving…') : tr('Yes, it is paid')),
      ),
      TextButton(onPressed: _saving ? null : () => Navigator.of(context).pop(false), child: Text(tr('Cancel'))),
    ]);
  }
}
