import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import 'mileage_paid.dart';
import 'trip_timeline_screen.dart' show tripTimelineProvider;

/// The dates a trip is measured by — loading, departure, each border in / out
/// (one pair per crossing on the route, e.g. Tunduma → Nakonde), arrival and
/// offloading. The server works out which dates this trip has and who may
/// record them (PATCH /fleet/trips/:id/milestones).
///
/// [bordersOnly] keeps just the border posts: the driver's home shows those.
class TripDatesCard extends ConsumerWidget {
  const TripDatesCard({super.key, required this.tripId, this.bordersOnly = false, this.onRecorded});
  final String tripId;
  final bool bordersOnly;
  final VoidCallback? onRecorded;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(tripTimelineProvider(tripId));
    return value.when(
      loading: () => bordersOnly ? const SizedBox.shrink() : const Padding(padding: EdgeInsets.all(20), child: Center(child: CircularProgressIndicator())),
      error: (e, _) => bordersOnly ? const SizedBox.shrink() : AlertStrip(message: e.toString(), tone: AlertTone.error),
      data: (data) {
        final all = data.list('milestones');
        final rows = bordersOnly ? all.where((m) => m['border'] != null).toList() : all;
        if (rows.isEmpty) return const SizedBox.shrink();
        final canRecord = data.flag('canRecord');
        // The next date to record: the first one still empty.
        final nextKey = rows.where((m) => m.str('at') == null).map((m) => m.str('key')).firstOrNull;
        final borders = data.obj('route')?.list('borders') ?? const <Json>[];
        return SectionCard(
          title: bordersOnly ? tr('Border crossings') : tr('Trip dates'),
          icon: bordersOnly ? Iconsax.flag : Iconsax.calendar_tick,
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            if (bordersOnly && borders.isNotEmpty) ...[
              Text(
                borders.map((b) => [b.str('borderIn'), b.str('borderOut')].whereType<String>().join(' → ')).join(' · '),
                style: TextStyle(fontSize: 12.5, color: Theme.of(context).colorScheme.onSurfaceVariant, fontWeight: FontWeight.w600),
              ),
              const SizedBox(height: 6),
            ],
            for (final m in rows)
              _DateRow(
                tripId: tripId,
                milestone: m,
                isNext: m.str('key') == nextKey,
                canRecord: canRecord && m.str('at') == null,
                loadedTonnes: data.obj('trip')?.number('loadedTonnes'),
                onRecorded: () {
                  ref.invalidate(tripTimelineProvider(tripId));
                  onRecorded?.call();
                },
              ),
          ]),
        );
      },
    );
  }
}

class _DateRow extends ConsumerStatefulWidget {
  const _DateRow({required this.tripId, required this.milestone, required this.isNext, required this.canRecord, required this.onRecorded, this.loadedTonnes});
  final String tripId;
  final double? loadedTonnes;
  final Json milestone;
  final bool isNext;
  final bool canRecord;
  final VoidCallback onRecorded;

  @override
  ConsumerState<_DateRow> createState() => _DateRowState();
}

class _DateRowState extends ConsumerState<_DateRow> {
  bool _saving = false;

  Future<void> _record() async {
    final tr = ref.read(trProvider);
    final m = widget.milestone;
    final now = DateTime.now();
    final day = await showDatePicker(context: context, initialDate: now, firstDate: now.subtract(const Duration(days: 60)), lastDate: now);
    if (day == null || !mounted) return;
    final time = await showTimePicker(context: context, initialTime: TimeOfDay.fromDateTime(now));
    if (time == null || !mounted) return;
    var at = DateTime(day.year, day.month, day.day, time.hour, time.minute);
    if (at.isAfter(now)) at = now;
    // Offloaded on a cargo shipment: the tonnes come with it (they are billed).
    double? tonnes;
    if (m['needsTonnes'] == true) {
      tonnes = await showActionSheet<double>(context, title: tr('Record offloading'), builder: (_) => _OffloadTonnes(loaded: widget.loadedTonnes));
      if (tonnes == null || !mounted) return;
    }
    setState(() => _saving = true);
    try {
      final res = asJson(await ref.read(apiProvider).patch('/fleet/trips/${widget.tripId}/milestones', {
        'milestone': m.str('key'),
        'at': at.toUtc().toIso8601String(),
        'offloadedTonnes': ?tonnes,
      }));
      if (!mounted) return;
      final off = res.obj('offload');
      showMessage(
        context,
        off == null
            ? '${m.str('label') ?? tr('Date')} ${tr('recorded')}'
            : [
                '${tr('Offloaded')} ${fmtNum(off.number('offloadedTonnes'), decimals: 3)} t',
                if (off.number('differenceTonnes') != null) diffWords(tr, off.number('differenceTonnes')!, off.number('differencePct')),
                if (off.number('revenue') != null) '${tr('revenue')} ${fmtMoney(off.number('revenue'), off.str('currency'))}',
              ].join(' · '),
      );
      if (off?.flag('reviewRequired') == true && off?.str('reviewReason') != null) showMessage(context, off!.str('reviewReason')!, error: true);
      widget.onRecorded();
      // Recording the departure started the journey: ask about the driver's mileage.
      if (res.str('movedTo') == 'IN_TRANSIT' && mounted) await askMileagePaid(context, ref, widget.tripId);
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final m = widget.milestone;
    final at = m.date('at');
    final done = at != null;
    final border = m['border'] != null;
    final color = done ? Accents.green : widget.isNext ? Accents.amber : Accents.slate;
    final by = m.obj('recorded')?.str('by');
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Row(children: [
        Icon(done ? Iconsax.tick_circle : (border ? Iconsax.flag : Iconsax.record), color: color, size: 22),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(m.str('label') ?? '', style: TextStyle(fontWeight: widget.isNext ? FontWeight.w900 : FontWeight.w700, fontSize: 14)),
            Text(
              done ? [fmtDateTime(at, lang: tr.lang), ?by].join(' · ') : tr('Not recorded yet'),
              style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant),
            ),
          ]),
        ),
        if (widget.canRecord)
          widget.isNext
              ? FilledButton(
                  onPressed: _saving ? null : _record,
                  style: FilledButton.styleFrom(minimumSize: const Size(0, 38), padding: const EdgeInsets.symmetric(horizontal: 14)),
                  child: Text(_saving ? tr('Saving…') : tr('Record')),
                )
              : TextButton(onPressed: _saving ? null : _record, child: Text(tr('Record'))),
      ]),
    );
  }
}

/// Does this trip cross a border? (Its route names border posts.)
bool tripCrossesBorder(Json trip) =>
    trip['isCrossBorder'] == true || const {'CROSS_BORDER', 'TRANSIT'}.contains(trip.str('complianceOperation'));

/// Used where a session decides whether the card is worth loading.
bool canSeeTripDates(Session s) => s.canAny(['fleet.trip.view', 'fleet.dashboard.view']);

/// "0.8 t short (2.7%)", "0.3 t over (1.0%)" or "no difference": plain words, so the
/// reading matches every report whichever way round it subtracts.
String diffWords(Tr tr, double diffTonnes, double? pct) {
  if (diffTonnes.abs() < 0.0005) return tr('no difference');
  final t = '${fmtNum(diffTonnes.abs(), decimals: 3)} t';
  final p = pct == null ? '' : ' (${pct.abs().toStringAsFixed(1)}%)';
  return diffTonnes < 0 ? '$t ${tr('short')}$p' : '$t ${tr('over')}$p';
}

/// Tonnes offloaded, with the difference from what was loaded as it is typed.
class _OffloadTonnes extends ConsumerStatefulWidget {
  const _OffloadTonnes({this.loaded});
  final double? loaded;

  @override
  ConsumerState<_OffloadTonnes> createState() => _OffloadTonnesState();
}

class _OffloadTonnesState extends ConsumerState<_OffloadTonnes> {
  final _ctrl = TextEditingController();
  String? _error;

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  void _save() {
    final tr = ref.read(trProvider);
    final v = double.tryParse(_ctrl.text.replaceAll(',', '.'));
    if (v == null || v <= 0) return setState(() => _error = tr('Enter the tonnes offloaded'));
    if (v > 200) return setState(() => _error = tr('Enter the load in tonnes, not kilograms'));
    Navigator.of(context).pop(v);
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final loaded = widget.loaded;
    final t = double.tryParse(_ctrl.text.replaceAll(',', '.'));
    final has = t != null && t > 0 && loaded != null && loaded > 0;
    final diff = has ? ((t - loaded) * 1000).round() / 1000 : null;
    final pct = has ? diff! / loaded * 100 : null;
    final color = !has ? Theme.of(context).colorScheme.onSurfaceVariant : pct!.abs() < 0.5 ? Accents.green : diff! < 0 ? Accents.red : Accents.amber;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      TextField(
        controller: _ctrl,
        autofocus: true,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800),
        decoration: InputDecoration(labelText: '${tr('Tonnes offloaded')} *', suffixText: 't', helperText: tr('Billed to the customer at the agreed rate')),
        onChanged: (_) => setState(() => _error = null),
      ),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(child: InfoTile(label: tr('Loaded'), value: loaded != null && loaded > 0 ? '${fmtNum(loaded, decimals: 3)} t' : tr('not recorded'), icon: Iconsax.weight)),
        const SizedBox(width: 8),
        Expanded(
          child: Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(borderRadius: BorderRadius.circular(12), border: Border.all(color: has ? color : Theme.of(context).dividerColor)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(tr('Difference'), style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
              Text(has ? diffWords(tr, diff!, pct) : '—', style: TextStyle(fontWeight: FontWeight.w900, color: color)),
            ]),
          ),
        ),
      ]),
      if (_error != null) ...[const SizedBox(height: 10), AlertStrip(message: _error!, tone: AlertTone.error)],
      const SizedBox(height: 14),
      FilledButton.icon(onPressed: _save, icon: const Icon(Icons.check), label: Text(tr('Record offloading'))),
    ]);
  }
}
