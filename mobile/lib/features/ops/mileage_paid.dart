import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';

/// Driver mileage, as on the web: Finance's one approval. Finance pays it with
/// a reference and a photo of the receipt (Treasury off) or approves it into
/// the Treasury queue (Treasury on). Everyone else sees whether it waits for
/// Finance or Treasury. Amounts are net of the driver's advances on the trip.
/// GET /fleet/trips/:id/mileage (canPay, treasury) · POST /fleet/trips/:id/mileage/pay

const _methods = [('CASH', 'Cash'), ('MOBILE_MONEY', 'Mobile money'), ('BANK', 'Bank transfer'), ('CARD', 'Card')];

/// Who may ask the server at all (drivers never); the server's `canPay` decides.
bool canPayMileage(Session s) => s.role != 'DRIVER' && s.canAny(['fleet.trip.update', 'fleet.mileage.approve', 'fleet.expense.submit', 'fleet.trip.view']);

/// What is left to pay on a leg: net of advances.
double legToPay(Json l) => l.number('net') ?? l.number('amount') ?? 0;

/// A leg Finance can still act on (not paid, not already with Treasury).
bool legPayable(Json l) => (l.number('amount') ?? 0) > 0 && l.str('state') != 'PAID' && l.str('status') != 'APPROVED';

/// Where the leg stands, for people.
(String, Color) legState(Json l, Tr tr) {
  if (l.str('state') == 'PAID') return (l.str('paidVia') == 'ADVANCE' ? tr('Covered by advance') : tr('Paid'), Accents.green);
  if (l.str('status') == 'APPROVED') return (tr('With Treasury to pay'), Accents.blue);
  if (l.str('state') == 'OWED') return (tr('Waiting for Finance'), Accents.amber);
  return (tr('Not released yet'), Accents.slate);
}

/// Ask Finance right after a journey starts. Stays silent for everyone else
/// and when there is nothing to release.
Future<void> askMileagePaid(BuildContext context, WidgetRef ref, String tripId, {VoidCallback? onPaid}) async {
  if (!canPayMileage(ref.read(sessionProvider))) return;
  Json data;
  try {
    data = asJson(await ref.read(apiProvider).get('/fleet/trips/$tripId/mileage', cache: false));
  } catch (_) {
    return; // the start itself succeeded; the mileage can be released from the trip later
  }
  if (!data.flag('canPay')) return;
  final payable = data.list('legs').where(legPayable).toList();
  if (payable.isEmpty || !data.flag('hasDriver') || !context.mounted) return;
  final tr = ref.read(trProvider);
  final paid = await showActionSheet<bool>(context, title: tr('Release the driver\'s mileage?'), builder: (_) => _MileageSheet(tripId: tripId, data: data, prompt: true));
  if (!context.mounted) return;
  if (paid == true) {
    onPaid?.call();
  } else {
    showMessage(context, tr('The mileage stays waiting for Finance. Release it from the trip.'));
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
  String _method = 'MOBILE_MONEY';
  DateTime _paidOn = DateTime.now();
  final _reference = TextEditingController();
  XFile? _proof;
  bool _saving = false;
  String? _error;

  List<Json> get _legs => widget.data.list('legs').where((l) => (l.number('amount') ?? 0) > 0).toList();
  bool get _treasury => widget.data.flag('treasury');
  bool get _direct => !_treasury && _total > 0;

  @override
  void initState() {
    super.initState();
    final open = _legs.where(legPayable).toList();
    // Outbound is ticked; the return leg too when it is the only one left.
    _picked = {for (final l in open) l.str('kind')!: l.str('kind') == 'ONGOING_MILEAGE' || open.length == 1};
  }

  @override
  void dispose() {
    _reference.dispose();
    super.dispose();
  }

  double get _total => _legs.where((l) => _picked[l.str('kind')] == true).fold(0, (s, l) => s + legToPay(l));

  String? _missing(Tr tr) {
    if (!_direct) return null;
    if (_reference.text.trim().length < 3) return tr('Enter the payment reference');
    if (_proof == null) return tr('Attach the receipt or payment screenshot');
    return null;
  }

  Future<void> _pickProof() async {
    final tr = ref.read(trProvider);
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(leading: const Icon(Iconsax.camera), title: Text(tr('Take a photo')), onTap: () => Navigator.pop(ctx, ImageSource.camera)),
          ListTile(leading: const Icon(Iconsax.gallery), title: Text(tr('Choose from gallery')), onTap: () => Navigator.pop(ctx, ImageSource.gallery)),
        ]),
      ),
    );
    if (source == null) return;
    final f = await ImagePicker().pickImage(source: source, imageQuality: 70, maxWidth: 1600);
    if (f != null && mounted) setState(() => _proof = f);
  }

  Future<void> _pay() async {
    final tr = ref.read(trProvider);
    final kinds = _picked.entries.where((e) => e.value).map((e) => e.key).toList();
    if (kinds.isEmpty || _missing(tr) != null) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final api = ref.read(apiProvider);
      final body = <String, dynamic>{'kinds': kinds};
      if (_direct) {
        final up = await api.upload(_proof!, path: '/fleet/uploads/payment-proof');
        body.addAll({
          'paymentMethod': _method,
          'paidOn': DateTime(_paidOn.year, _paidOn.month, _paidOn.day, 12).toUtc().toIso8601String(),
          'reference': _reference.text.trim(),
          'evidenceKey': up['key'],
        });
      }
      await api.post('/fleet/trips/${widget.tripId}/mileage/pay', body);
      if (!mounted) return;
      showMessage(context, _treasury ? '${tr('Mileage approved for Treasury')}: ${fmtMoney(_total)}' : '${tr('Mileage paid')}: ${fmtMoney(_total)}');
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
    final open = _legs.any(legPayable);
    final missing = _missing(tr);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text([widget.data.str('number'), widget.data.str('driver')].whereType<String>().join(' · '), style: TextStyle(color: scheme.onSurfaceVariant, fontWeight: FontWeight.w600)),
      const SizedBox(height: 10),
      for (final l in _legs) _legTile(l, tr),
      if (open && _direct) ...[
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
        const SizedBox(height: 10),
        TextField(controller: _reference, onChanged: (_) => setState(() {}), decoration: InputDecoration(labelText: tr('Payment reference'), hintText: tr('Receipt, transfer or mobile money number'))),
        const SizedBox(height: 8),
        OutlinedButton.icon(
          onPressed: _saving ? null : _pickProof,
          icon: Icon(_proof != null ? Iconsax.tick_circle : Iconsax.receipt_add, size: 18),
          label: Text(_proof != null ? tr('Proof attached') : tr('Attach receipt or screenshot')),
        ),
      ],
      const SizedBox(height: 10),
      Text(_treasury ? tr('This is the mileage\'s one approval. Treasury pays it from its queue.') : tr('This is the mileage\'s one approval. Record the payment with its reference and proof.'),
          style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
      if (_error != null) ...[const SizedBox(height: 10), AlertStrip(message: _error!, tone: AlertTone.error)],
      const SizedBox(height: 14),
      if (open)
        FilledButton.icon(
          onPressed: _saving || _picked.values.every((v) => !v) || missing != null ? null : _pay,
          style: FilledButton.styleFrom(backgroundColor: Accents.green),
          icon: _saving ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.check),
          label: Text(_saving
              ? tr('Saving…')
              : _treasury
                  ? '${tr('Approve for Treasury')} ${fmtMoney(_total)}'
                  : _total > 0
                      ? '${tr('Paid')} ${fmtMoney(_total)}'
                      : tr('Settle from advance')),
        ),
      TextButton(onPressed: _saving ? null : () => Navigator.of(context).pop(false), child: Text(widget.prompt ? tr('Not yet') : tr('Close'))),
    ]);
  }

  Widget _legTile(Json l, Tr tr) {
    final kind = l.str('kind')!;
    final payable = legPayable(l);
    final on = !payable || _picked[kind] == true;
    final label = tr(l.str('label') ?? kind);
    final (stateText, color) = legState(l, tr);
    final advanced = l.number('advanceDeducted') ?? 0;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Material(
        color: on && payable ? Accents.green.withValues(alpha: .07) : Colors.transparent,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12), side: BorderSide(color: on && payable ? Accents.green : Theme.of(context).dividerColor)),
        child: CheckboxListTile(
          value: on,
          onChanged: payable ? (v) => setState(() => _picked[kind] = v == true) : null,
          controlAffinity: ListTileControlAffinity.leading,
          title: Text(label, style: const TextStyle(fontWeight: FontWeight.w800)),
          subtitle: Text(advanced > 0 ? '$stateText · ${fmtMoney(l.number('amount'))} − ${fmtMoney(advanced)} ${tr('advanced')}' : stateText,
              style: TextStyle(color: color, fontWeight: FontWeight.w700, fontSize: 12)),
          secondary: Text(fmtMoney(legToPay(l)), style: const TextStyle(fontWeight: FontWeight.w900)),
        ),
      ),
    );
  }
}

/// The trip's mileage legs and where each stands; Finance releases what is left.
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
    final canPay = _data!.flag('canPay') && legs.any(legPayable);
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
                child: Text(_data!.flag('treasury') ? tr('Approve') : tr('Release')),
              )
            : null,
        child: Column(children: [
          for (final l in legs)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Row(children: [
                Icon(l.str('state') == 'PAID' ? Iconsax.tick_circle : Iconsax.clock, size: 20, color: legState(l, tr).$2),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(tr(l.str('label') ?? ''), style: const TextStyle(fontWeight: FontWeight.w800)),
                    Text(
                      [
                        l.str('state') == 'PAID' && l.date('paidAt') != null ? '${legState(l, tr).$1} ${fmtDate(l.date('paidAt'), lang: tr.lang)}' : legState(l, tr).$1,
                        if ((l.number('advanceDeducted') ?? 0) > 0) '${fmtMoney(l.number('advanceDeducted'))} ${tr('advanced')}',
                        if (l.str('paymentReference') != null) '${tr('Ref')} ${l.str('paymentReference')}',
                      ].join(' · '),
                      style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant),
                    ),
                  ]),
                ),
                Text(fmtMoney(legToPay(l)), style: const TextStyle(fontWeight: FontWeight.w900)),
              ]),
            ),
        ]),
      ),
    );
  }
}
