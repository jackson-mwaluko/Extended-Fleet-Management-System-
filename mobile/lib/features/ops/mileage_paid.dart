import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';

/// Driver mileage paid at the start of the journey, as on the web. When a TC
/// starts a trip, they are asked whether the driver has been paid the trip's
/// mileage: "Yes" posts it as paid (it was agreed when the trip was
/// allocated, so no approval); "Not yet" leaves it owed to the driver.
/// GET /fleet/trips/:id/mileage · POST /fleet/trips/:id/mileage/pay

const _methods = [('CASH', 'Cash'), ('MOBILE_MONEY', 'Mobile money'), ('BANK', 'Bank transfer'), ('CARD', 'Card')];

bool canPayMileage(Session s) => s.role != 'DRIVER' && s.canAny(['fleet.trip.update', 'fleet.mileage.approve', 'fleet.expense.submit']);

/// Ask right after a journey starts. Stays silent when there is nothing to
/// ask (no allowance, no driver, already paid).
Future<void> askMileagePaid(BuildContext context, WidgetRef ref, String tripId, {VoidCallback? onPaid}) async {
  if (!canPayMileage(ref.read(sessionProvider))) return;
  Json data;
  try {
    data = asJson(await ref.read(apiProvider).get('/fleet/trips/$tripId/mileage', cache: false));
  } catch (_) {
    return; // the start itself succeeded; the mileage can be posted from the trip later
  }
  final payable = data.list('legs').where((l) => (l.number('amount') ?? 0) > 0 && l.str('state') != 'PAID').toList();
  if (payable.isEmpty || !data.flag('hasDriver') || !context.mounted) return;
  final tr = ref.read(trProvider);
  final paid = await showActionSheet<bool>(context, title: tr('Has the driver been paid mileage?'), builder: (_) => _MileageSheet(tripId: tripId, data: data, prompt: true));
  if (!context.mounted) return;
  if (paid == true) {
    onPaid?.call();
  } else {
    showMessage(context, tr('Mileage stays owed to the driver. Post it as paid from the trip once paid.'));
  }
}

class _MileageSheet extends ConsumerStatefulWidget {
  const _MileageSheet({required this.tripId, required this.data, this.prompt = false});
  final String tripId;
  final Json data;
  final bool prompt;

  @override
  ConsumerState<_MileageSheet> createState() => _MileageSheetState();
}

class _MileageSheetState extends ConsumerState<_MileageSheet> {
  late final Map<String, bool> _picked;
  String _method = 'CASH';
  DateTime _paidOn = DateTime.now();
  bool _saving = false;
  String? _error;

  List<Json> get _legs => widget.data.list('legs').where((l) => (l.number('amount') ?? 0) > 0).toList();

  @override
  void initState() {
    super.initState();
    final open = _legs.where((l) => l.str('state') != 'PAID').toList();
    // Outbound is ticked; the return leg too when it is the only one left.
    _picked = {for (final l in open) l.str('kind')!: l.str('kind') == 'ONGOING_MILEAGE' || open.length == 1};
  }

  double get _total => _legs.where((l) => _picked[l.str('kind')] == true).fold(0, (s, l) => s + (l.number('amount') ?? 0));

  Future<void> _pay() async {
    final kinds = _picked.entries.where((e) => e.value).map((e) => e.key).toList();
    if (kinds.isEmpty) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await ref.read(apiProvider).post('/fleet/trips/${widget.tripId}/mileage/pay', {
        'kinds': kinds,
        'paymentMethod': _method,
        'paidOn': DateTime(_paidOn.year, _paidOn.month, _paidOn.day, 12).toUtc().toIso8601String(),
      });
      if (!mounted) return;
      showMessage(context, '${ref.read(trProvider)('Mileage posted as paid')}: ${fmtMoney(_total)}');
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
    final scheme = Theme.of(context).colorScheme;
    final open = _legs.any((l) => l.str('state') != 'PAID');
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text([widget.data.str('number'), widget.data.str('driver')].whereType<String>().join(' · '), style: TextStyle(color: scheme.onSurfaceVariant, fontWeight: FontWeight.w600)),
      const SizedBox(height: 10),
      for (final l in _legs) _legTile(l, tr),
      if (open) ...[
        const SizedBox(height: 10),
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
              child: InputDecorator(decoration: InputDecoration(labelText: tr('Paid on')), child: Text(fmtDate(_paidOn, lang: tr.lang))),
            ),
          ),
        ]),
      ],
      const SizedBox(height: 10),
      Text(tr('The mileage was agreed when the trip was allocated, so it posts straight to the trip costs as paid: no approval needed.'),
          style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
      if (_error != null) ...[const SizedBox(height: 10), AlertStrip(message: _error!, tone: AlertTone.error)],
      const SizedBox(height: 14),
      if (open)
        FilledButton.icon(
          onPressed: _saving || _total <= 0 ? null : _pay,
          style: FilledButton.styleFrom(backgroundColor: Accents.green),
          icon: _saving ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.check),
          label: Text(_saving ? tr('Saving…') : '${tr('Yes, paid')} ${fmtMoney(_total)}'),
        ),
      TextButton(onPressed: _saving ? null : () => Navigator.of(context).pop(false), child: Text(widget.prompt ? tr('Not yet') : tr('Close'))),
    ]);
  }

  Widget _legTile(Json l, Tr tr) {
    final kind = l.str('kind')!;
    final state = l.str('state');
    final paid = state == 'PAID';
    final on = paid || _picked[kind] == true;
    final label = tr(l.str('label') ?? kind);
    final (stateText, color) = switch (state) {
      'PAID' => (tr('Paid'), Accents.green),
      'OWED' => (tr('Owed to driver'), Accents.amber),
      _ => (tr('Not paid yet'), Accents.slate),
    };
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Material(
        color: on && !paid ? Accents.green.withValues(alpha: .07) : Colors.transparent,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12), side: BorderSide(color: on && !paid ? Accents.green : Theme.of(context).dividerColor)),
        child: CheckboxListTile(
          value: on,
          onChanged: paid ? null : (v) => setState(() => _picked[kind] = v == true),
          controlAffinity: ListTileControlAffinity.leading,
          title: Text(label, style: const TextStyle(fontWeight: FontWeight.w800)),
          subtitle: Text(stateText, style: TextStyle(color: color, fontWeight: FontWeight.w700, fontSize: 12)),
          secondary: Text(fmtMoney(l.number('amount')), style: const TextStyle(fontWeight: FontWeight.w900)),
        ),
      ),
    );
  }
}

/// The trip's mileage legs, owed or paid, with "Post as paid" for what is left.
class TripMileageCard extends ConsumerStatefulWidget {
  const TripMileageCard({super.key, required this.tripId, this.onChanged});
  final String tripId;
  final VoidCallback? onChanged;

  @override
  ConsumerState<TripMileageCard> createState() => _TripMileageCardState();
}

class _TripMileageCardState extends ConsumerState<TripMileageCard> {
  Json? _data;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final d = asJson(await ref.read(apiProvider).get('/fleet/trips/${widget.tripId}/mileage', cache: false));
      if (mounted) setState(() => _data = d);
    } catch (_) {
      if (mounted) setState(() => _data = const {});
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final legs = (_data?.list('legs') ?? const <Json>[]).where((l) => (l.number('amount') ?? 0) > 0).toList();
    if (_data == null || legs.isEmpty) return const SizedBox.shrink();
    final canPay = canPayMileage(ref.watch(sessionProvider)) && legs.any((l) => l.str('state') != 'PAID');
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: SectionCard(
        title: tr('Driver mileage'),
        icon: Iconsax.wallet_money,
        trailing: canPay
            ? FilledButton(
                style: FilledButton.styleFrom(backgroundColor: Accents.green, minimumSize: const Size(0, 36), padding: const EdgeInsets.symmetric(horizontal: 12)),
                onPressed: () async {
                  final paid = await showActionSheet<bool>(context, title: tr('Driver mileage'), builder: (_) => _MileageSheet(tripId: widget.tripId, data: _data!));
                  if (paid == true) {
                    await _load();
                    widget.onChanged?.call();
                  }
                },
                child: Text(tr('Post as paid')),
              )
            : null,
        child: Column(children: [
          for (final l in legs)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Row(children: [
                Icon(l.str('state') == 'PAID' ? Iconsax.tick_circle : Iconsax.clock, size: 20, color: l.str('state') == 'PAID' ? Accents.green : Accents.amber),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(tr(l.str('label') ?? ''), style: const TextStyle(fontWeight: FontWeight.w800)),
                    Text(
                      l.str('state') == 'PAID'
                          ? '${tr('Paid')} ${fmtDate(l.date('paidAt'), lang: tr.lang)}'
                          : l.str('state') == 'OWED'
                              ? ((l.number('advanceDeducted') ?? 0) > 0
                                  ? '${fmtMoney(l.number('advanceDeducted'))} ${tr('advanced')} · ${fmtMoney((l.number('amount') ?? 0) - (l.number('advanceDeducted') ?? 0))} ${tr('to pay')}'
                                  : tr('Owed to driver'))
                              : tr('Not paid yet'),
                      style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant),
                    ),
                  ]),
                ),
                Text(fmtMoney(l.number('amount')), style: const TextStyle(fontWeight: FontWeight.w900)),
              ]),
            ),
        ]),
      ),
    );
  }
}
