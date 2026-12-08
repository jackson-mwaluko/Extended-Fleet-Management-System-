import 'package:flutter/material.dart';
import '../../widgets/document_field.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../widgets/common.dart';
import '../ops/mileage_paid.dart';
import '../ops/trip_dates.dart' show diffWords;
import '../ops/ops_data.dart';
import '../../core/sync.dart';
import 'driver_data.dart';
import 'journey.dart';

/// Opens the confirmation sheet for a journey stage and refreshes the home
/// screen once the backend has recorded it.
Future<void> runJourneyStage(BuildContext context, WidgetRef ref, Json trip, JourneyStage stage) async {
  final tr = ref.read(trProvider);
  final saved = await showActionSheet<SubmitResult>(
    context,
    title: tr(stage.label),
    builder: (_) => _StageForm(trip: trip, stage: stage),
  );
  if (saved != null && context.mounted) {
    showMessage(context, savedMessage(tr, tr(stage.label), saved));
    ref.invalidate(driverHomeProvider);
  }
}

/// "Loaded · Saved", or that it is stored on the phone until signal returns.
String savedMessage(Tr tr, String what, SubmitResult result) =>
    result == SubmitResult.queued ? '$what · ${tr('Saved on phone — will send when online')}' : '$what · ${tr('Saved')}';

/// Coordinator records a stage the driver reported by phone/radio
/// (POST /fleet/trips/:id/updates/on-behalf). A reason is mandatory.
Future<bool> runOnBehalfStage(BuildContext context, WidgetRef ref, Json trip, JourneyStage stage) async {
  final tr = ref.read(trProvider);
  final saved = await showActionSheet<SubmitResult>(
    context,
    title: '${tr(stage.label)} · ${tr('On behalf')}',
    builder: (_) => _StageForm(trip: trip, stage: stage, onBehalf: true),
  );
  if (saved != null && context.mounted) showMessage(context, savedMessage(tr, tr(stage.label), saved));
  // The TC just started the journey: ask whether the driver has been paid mileage
  // (only once it has reached the server; a queued start is asked from the trip later).
  if (saved == SubmitResult.sent && stage.code == 'STARTED_JOURNEY' && context.mounted) {
    final id = trip.str('id');
    if (id != null) await askMileagePaid(context, ref, id);
  }
  return saved != null;
}

Future<void> reportRoadEvent(BuildContext context, WidgetRef ref, Json trip, RoadEvent event) async {
  final tr = ref.read(trProvider);
  final saved = await showActionSheet<SubmitResult>(
    context,
    title: tr(event.label),
    builder: (_) => _StageForm(trip: trip, event: event),
  );
  if (saved != null && context.mounted) {
    showMessage(context, savedMessage(tr, tr(event.label), saved));
    ref.invalidate(driverHomeProvider);
  }
}

class _StageForm extends ConsumerStatefulWidget {
  const _StageForm({required this.trip, this.stage, this.event, this.onBehalf = false});
  final Json trip;
  final JourneyStage? stage;
  final RoadEvent? event;
  final bool onBehalf;

  @override
  ConsumerState<_StageForm> createState() => _StageFormState();
}

class _StageFormState extends ConsumerState<_StageForm> {
  final _tonnes = TextEditingController();
  final _odometer = TextEditingController();
  final _location = TextEditingController();
  final _note = TextEditingController();
  final _reason = TextEditingController();
  XFile? _pod;
  XFile? _doc; // loading / offloading document (delivery note, weighbridge ticket…)
  String? _existingPodKey;
  bool _loadingPod = false;
  bool _saving = false;
  String? _error;

  String get _code => widget.stage?.code ?? widget.event!.code;
  bool get _needsLoadedTonnes => _code == 'LOADED';
  bool get _needsOffloadedTonnes => _code == 'OFFLOADING' || _code == 'DELIVERY_COMPLETED';
  bool get _needsPod => _code == 'DELIVERY_COMPLETED' || _code == 'TRIP_COMPLETED';
  bool get _takesDocument => !_needsPod && (_code == 'LOADED' || _code == 'OFFLOADING');
  bool get _asksOdometer => _code != 'TRIP_COMPLETED';
  double? get _loaded => widget.trip.number('loadedTonnes') ?? widget.trip.obj('cargoMetrics')?.number('loadedTonnes');

  @override
  void initState() {
    super.initState();
    final offloaded = widget.trip.number('offloadedTonnes');
    if (_needsLoadedTonnes && _loaded != null) _tonnes.text = fmtNum(_loaded, decimals: 2);
    if (_needsOffloadedTonnes && offloaded != null) _tonnes.text = offloaded.toString();
    if (_needsPod) _findExistingPod();
  }

  /// Closing a trip re-sends the POD captured at delivery, as the web does.
  Future<void> _findExistingPod() async {
    setState(() => _loadingPod = true);
    try {
      final updates = await ref.read(driverRepositoryProvider).tripUpdates(widget.trip.str('id')!);
      final withPod = updates.where((u) => u.str('proofOfDeliveryKey') != null || u.str('documentKey') != null);
      if (withPod.isNotEmpty && mounted) {
        setState(() => _existingPodKey = withPod.first.str('proofOfDeliveryKey') ?? withPod.first.str('documentKey'));
      }
    } catch (_) {
      // Driver can still attach a fresh photo.
    } finally {
      if (mounted) setState(() => _loadingPod = false);
    }
  }

  Future<void> _submit() async {
    final tr = ref.read(trProvider);
    final extra = <String, dynamic>{};
    final tonnes = double.tryParse(_tonnes.text.replaceAll(',', '.'));

    if (_needsLoadedTonnes || _needsOffloadedTonnes) {
      final fallback = _needsOffloadedTonnes ? widget.trip.number('offloadedTonnes') : null;
      final value = tonnes ?? fallback;
      if (value == null || value <= 0) {
        return setState(() => _error = tr(_needsLoadedTonnes ? 'Enter the loaded tonnes before marking the truck loaded' : 'Enter the actual offloaded tonnes'));
      }
      if (value > 200) return setState(() => _error = tr('Enter the load in tonnes, not kilograms'));
      if (_needsLoadedTonnes) {
        extra['loadedTonnes'] = value;
        extra['loadState'] = 'LOADED';
      } else {
        extra['offloadedTonnes'] = value;
        extra['loadState'] = 'EMPTY';
      }
    }
    if (widget.onBehalf && _reason.text.trim().length < 3) {
      return setState(() => _error = tr('A reason for submitting on behalf of the driver is required'));
    }
    if (_needsPod && _pod == null && _existingPodKey == null) {
      return setState(() => _error = tr('Upload Proof of Delivery before submitting this status'));
    }
    final odometer = double.tryParse(_odometer.text.replaceAll(',', ''));
    if (odometer != null) extra['odometer'] = odometer;
    if (_location.text.trim().isNotEmpty) extra['currentLocation'] = _location.text.trim();
    if (_note.text.trim().isNotEmpty) extra['remarks'] = _note.text.trim();
    if (_code == 'DELAYED' && _note.text.trim().isNotEmpty) extra['delayReason'] = _note.text.trim();
    if (_code == 'BREAKDOWN') extra['breakdownStatus'] = 'REPORTED';

    setState(() {
      _saving = true;
      _error = null;
    });
    final repo = ref.read(driverRepositoryProvider);
    try {
      if (_needsPod && _pod == null) extra['proofOfDeliveryKey'] = _existingPodKey;
      final label = '${tr(widget.stage?.label ?? widget.event!.label)} · ${widget.trip.str('number') ?? ''}';
      final SubmitResult result;
      if (widget.onBehalf) {
        result = await postOnBehalf(ref.read(syncProvider), widget.trip.str('id')!, _code,
            reason: _reason.text.trim(), extra: extra, proofOfDelivery: _needsPod ? _pod : null, document: _takesDocument ? _doc : null, label: label);
      } else {
        result = await repo.postJourneyUpdate(widget.trip.str('id')!, _code, extra: extra, proofOfDelivery: _needsPod ? _pod : null, document: _takesDocument ? _doc : null, label: label);
      }
      if (mounted) Navigator.of(context).pop(result);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  void dispose() {
    _tonnes.dispose();
    _odometer.dispose();
    _location.dispose();
    _note.dispose();
    _reason.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final hint = widget.stage?.hint;
    final offloadedValue = double.tryParse(_tonnes.text.replaceAll(',', '.'));
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (hint != null && !widget.onBehalf) ...[Text(tr(hint)), const SizedBox(height: 12)],
      if (widget.onBehalf) ...[
        TextField(
          controller: _reason,
          autofocus: !(_needsLoadedTonnes || _needsOffloadedTonnes),
          decoration: InputDecoration(labelText: '${tr('Reason for updating on behalf')} *', hintText: tr('e.g. Driver called — phone battery dead')),
        ),
        const SizedBox(height: 12),
      ],
      if (_code == 'TRIP_COMPLETED')
        AlertStrip(message: tr('Closing the trip sends the truck to the post-trip condition check.'), tone: AlertTone.warning),
      if (_code == 'BREAKDOWN')
        AlertStrip(message: tr('A breakdown opens a Workshop issue. Use Road Assistance if you need help on site.'), tone: AlertTone.error),
      if (_needsLoadedTonnes || _needsOffloadedTonnes) ...[
        const SizedBox(height: 4),
        TextField(
          controller: _tonnes,
          autofocus: true,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800),
          decoration: InputDecoration(labelText: tr(_needsLoadedTonnes ? 'Loaded tonnes' : 'Offloaded tonnes'), suffixText: 't', helperText: tr('Example: 32.5')),
          onChanged: (_) => setState(() {}),
        ),
        if (_needsOffloadedTonnes && _loaded != null) ...[
          const SizedBox(height: 10),
          InfoTile(
            label: tr('Loaded at journey start'),
            value: offloadedValue == null
                ? '${fmtNum(_loaded, decimals: 2)} t'
                : '${fmtNum(_loaded, decimals: 2)} t · ${diffWords(tr, offloadedValue - _loaded!, _loaded! > 0 ? (offloadedValue - _loaded!) / _loaded! * 100 : null)}',
            icon: Iconsax.weight,
          ),
        ],
        const SizedBox(height: 14),
      ],
      if (_needsPod) ...[
        const SizedBox(height: 12),
        if (_loadingPod)
          const LinearProgressIndicator()
        else
          DocumentField(
            label: 'Proof of Delivery — POD',
            file: _pod,
            required: _existingPodKey == null,
            existingLabel: _existingPodKey != null ? tr('Saved Proof of Delivery') : null,
            onChanged: (f) => setState(() => _pod = f),
          ),
        const SizedBox(height: 14),
      ],
      if (_takesDocument) ...[
        const SizedBox(height: 12),
        DocumentField(
          label: _code == 'LOADED' ? 'Loading document (optional)' : 'Offloading document (optional)',
          file: _doc,
          onChanged: (f) => setState(() => _doc = f),
        ),
        const SizedBox(height: 14),
      ],
      if (_asksOdometer) ...[
        TextField(
          controller: _odometer,
          keyboardType: TextInputType.number,
          decoration: InputDecoration(labelText: tr('Current odometer km'), prefixIcon: const Icon(Iconsax.speedometer)),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _location,
          decoration: InputDecoration(labelText: tr('Location / landmark'), prefixIcon: const Icon(Iconsax.location)),
        ),
        const SizedBox(height: 12),
      ],
      TextField(
        controller: _note,
        minLines: 1,
        maxLines: 3,
        decoration: InputDecoration(labelText: tr(_code == 'DELAYED' ? 'Delay reason' : 'Note (optional)')),
      ),
      const SizedBox(height: 8),
      if (!widget.onBehalf) Text(tr('Your location will be attached automatically.'), style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
      if (_error != null) ...[const SizedBox(height: 12), AlertStrip(message: _error!, tone: AlertTone.error)],
      const SizedBox(height: 16),
      FilledButton.icon(
        onPressed: _saving ? null : _submit,
        style: widget.event?.danger == true ? FilledButton.styleFrom(backgroundColor: Theme.of(context).colorScheme.error) : null,
        icon: _saving ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.check),
        label: Text(_saving ? tr('Saving…') : tr('Confirm')),
      ),
    ]);
  }
}

/// Accept or decline a trip the office has offered to this driver.
Future<void> respondToOffer(BuildContext context, WidgetRef ref, String offerId, {required bool accept}) async {
  final tr = ref.read(trProvider);
  String? reason;
  if (!accept) {
    reason = await _askReason(context, tr);
    if (reason == null || reason.trim().isEmpty) return;
  }
  try {
    await ref.read(driverRepositoryProvider).respondOffer(offerId, accept: accept, reason: reason);
    if (context.mounted) showMessage(context, tr(accept ? 'Trip accepted' : 'Trip declined'));
    ref.invalidate(driverHomeProvider);
  } catch (e) {
    if (context.mounted) showMessage(context, e.toString(), error: true);
  }
}

Future<String?> _askReason(BuildContext context, Tr tr) {
  final controller = TextEditingController();
  return showDialog<String>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text(tr('Why are you declining?')),
      content: TextField(controller: controller, autofocus: true, minLines: 2, maxLines: 4),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx), child: Text(tr('Cancel'))),
        FilledButton(onPressed: () => Navigator.pop(ctx, controller.text), child: Text(tr('Decline'))),
      ],
    ),
  );
}
