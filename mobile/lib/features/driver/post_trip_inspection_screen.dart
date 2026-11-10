import 'package:flutter/material.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../widgets/common.dart';
import 'driver_data.dart';

/// GET /fleet/post-trip-inspections — trucks under a TC (or the company for
/// managers) whose trip closed but whose driver condition report is not done. Empty for
/// users who may not complete checklists for drivers.
final pendingChecklistsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  final session = ref.watch(sessionProvider);
  if (session.isDriver || !session.can('fleet.trip.complete')) return const [];
  final rows = await ref.read(apiProvider).get('/fleet/post-trip-inspections', query: {'status': 'PENDING'}, cache: false);
  return rows is List ? rows.whereType<Map>().map((e) => e.cast<String, dynamic>()).toList() : const [];
});

Future<void> openChecklistForDriver(BuildContext context, WidgetRef ref, Json inspection) async {
  final done = await Navigator.of(context).push<bool>(
    MaterialPageRoute(builder: (_) => PostTripInspectionScreen(inspection: inspection, onBehalf: true)),
  );
  if (done == true) ref.invalidate(pendingChecklistsProvider);
}

/// Mandatory post-trip truck condition check.
///
/// SHEQ owns the questions now (SHEQ > Driver Checklists on the web); the
/// screen asks the server for the active list on open. The list below is the
/// one that has always been used and remains the fallback, because a driver
/// closing a trip in a yard with no signal still has to be able to file the
/// report. The codes match the web dialog so the backend's critical
/// brake/steering rules and SHEQ review behave identically either way.
class _CheckItem {
  _CheckItem(this.section, this.code, this.label, {this.critical = false, this.requiresNote = false});

  /// Built from whatever SHEQ has configured for this company.
  factory _CheckItem.fromJson(Json row) => _CheckItem(
        row.str('section') ?? 'General',
        row.str('code') ?? 'ITEM',
        row.str('label') ?? '',
        critical: row.flag('critical'),
        requiresNote: row.flag('requiresNote'),
      );

  final String section;
  final String code;
  final String label;

  /// Failing this grounds the truck rather than merely noting it.
  final bool critical;

  /// SHEQ requires a written reason before this can be reported broken.
  final bool requiresNote;

  int? rating;
  bool? works;
  String notes = '';

  bool get needsAttention => (rating != null && rating! <= 2) || works == false;
  bool get noteMissing => requiresNote && needsAttention && notes.trim().isEmpty;
  Map<String, dynamic> toJson() => {'section': section, 'itemCode': code, 'label': label, 'rating': rating, 'works': works, 'notes': notes};
}

List<_CheckItem> _checklist() => [
      _CheckItem('Brakes', 'SERVICE_BRAKES', 'Service brakes'),
      _CheckItem('Brakes', 'PARKING_BRAKE', 'Parking brake'),
      _CheckItem('Steering', 'STEERING', 'Steering'),
      _CheckItem('Tyres', 'TYRES_FRONT_LEFT', 'Front-left tyre'),
      _CheckItem('Tyres', 'TYRES_FRONT_RIGHT', 'Front-right tyre'),
      _CheckItem('Tyres', 'TYRES_REAR', 'Rear tyres'),
      _CheckItem('Engine', 'ENGINE', 'Engine condition'),
      _CheckItem('Engine', 'OIL_LEAK', 'Oil leaks'),
      _CheckItem('Engine', 'COOLANT', 'Coolant system'),
      _CheckItem('Suspension', 'SUSPENSION', 'Suspension'),
      _CheckItem('Lights & Electrical', 'HEADLIGHTS', 'Headlights'),
      _CheckItem('Lights & Electrical', 'BRAKE_LIGHTS', 'Brake lights'),
      _CheckItem('Lights & Electrical', 'INDICATORS', 'Indicators'),
      _CheckItem('Lights & Electrical', 'BATTERY', 'Battery'),
      _CheckItem('Lights & Electrical', 'DASHBOARD_WARNINGS', 'Dashboard warning lights'),
      _CheckItem('Body', 'MIRRORS', 'Mirrors'),
      _CheckItem('Body', 'WINDSCREEN', 'Windscreen'),
      _CheckItem('Body', 'DOORS', 'Doors'),
      _CheckItem('Safety Equipment', 'FIRE_EXTINGUISHER', 'Fire extinguisher'),
      _CheckItem('Safety Equipment', 'TRIANGLES', 'Reflective triangles'),
      _CheckItem('Safety Equipment', 'FIRST_AID', 'First aid kit'),
    ];

/// A truck waiting for its post-trip condition report, with a button for TC and
/// above to submit it for the driver. SHEQ owns the later review and clearance.
class PendingChecklistTile extends ConsumerWidget {
  const PendingChecklistTile({super.key, required this.inspection});
  final Json inspection;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final trip = inspection.obj('trip');
    final created = DateTime.tryParse(inspection.str('createdAt') ?? '');
    final hours = created == null ? null : DateTime.now().difference(created).inHours;
    final waiting = hours == null ? '' : hours < 24 ? '${hours}h' : '${(hours / 24).round()}d';
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Row(children: [
          Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(color: Colors.orange.withValues(alpha: .15), borderRadius: BorderRadius.circular(14)),
            child: const Icon(Iconsax.clipboard_tick, color: Colors.orange),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(inspection.obj('vehicle')?.str('registrationNumber') ?? tr('Truck'), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
              const SizedBox(height: 2),
              Text(
                [
                  inspection.obj('driver')?.str('name'),
                  if (trip != null) '${trip.str('origin') ?? '—'} → ${trip.str('destination') ?? '—'}',
                  if (waiting.isNotEmpty) '${tr('waiting')} $waiting',
                ].whereType<String>().join(' · '),
                style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 12.5),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
              ),
            ]),
          ),
          const SizedBox(width: 8),
          FilledButton(onPressed: () => openChecklistForDriver(context, ref, inspection), child: Text(tr('Check'))),
        ]),
      ),
    );
  }
}

class PostTripInspectionScreen extends ConsumerStatefulWidget {
  const PostTripInspectionScreen({super.key, required this.inspection, this.onBehalf = false});
  final Json inspection;

  /// TC and above completing the checklist for the driver (online only).
  final bool onBehalf;

  @override
  ConsumerState<PostTripInspectionScreen> createState() => _PostTripInspectionScreenState();
}

class _PostTripInspectionScreenState extends ConsumerState<PostTripInspectionScreen> {
  List<_CheckItem> _items = _checklist();
  final _notes = TextEditingController();
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _loadChecklist();
  }

  /// Ask for the company's current checklist. A failure here is not an error
  /// the driver should see: they keep the built-in list and can still file.
  Future<void> _loadChecklist() async {
    try {
      final res = asJson(await ref.read(apiProvider).get('/fleet/checklists/active?kind=POST_TRIP'));
      final rows = res.list('items');
      if (rows.isEmpty || !mounted) return;
      setState(() => _items = rows.map(_CheckItem.fromJson).toList());
    } catch (_) {
      // Offline or unreachable: the built-in list stands.
    }
  }

  int get _done => _items.where((i) => i.rating != null && i.works != null).length;

  @override
  void dispose() {
    _notes.dispose();
    super.dispose();
  }

  bool get _allFine => _items.every((i) => i.rating == 5 && i.works == true);

  /// One tap for the common case: every item 5 and working. Anything already
  /// marked as a problem stays as it is.
  void _markAllGood() => setState(() {
        for (final item in _items) {
          if (item.needsAttention) continue;
          item.rating = 5;
          item.works = true;
        }
      });

  Future<void> _submit() async {
    final tr = ref.read(trProvider);
    if (_done < _items.length) {
      showMessage(context, tr('Please rate every checklist item and confirm whether it works.'), error: true);
      return;
    }
    // SHEQ can require a written reason on an item; "it is broken" with no
    // explanation gives the workshop nothing to act on.
    final needsNote = _items.where((i) => i.noteMissing).toList();
    if (needsNote.isNotEmpty) {
      showMessage(context, '${tr(needsNote.first.label)}: ${tr('add a note explaining the problem before submitting.')}', error: true);
      return;
    }
    setState(() => _saving = true);
    if (widget.onBehalf) return _submitOnBehalf(tr);
    try {
      final result = await ref.read(driverRepositoryProvider).submitPostTripInspection(
            widget.inspection.str('id')!,
            _items.map((i) => i.toJson()).toList(),
            _notes.text.trim(),
          );
      if (!mounted) return;
      showMessage(
        context,
        result == null
            ? '${tr('Submit truck condition check')} · ${tr('Saved on phone — will send when online')}'
            : tr('Truck condition report submitted to SHEQ. The truck stays unavailable until SHEQ review is complete.'),
      );
      ref.invalidate(driverHomeProvider);
      Navigator.of(context).pop();
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _submitOnBehalf(Tr tr) async {
    try {
      await ref.read(apiProvider).post(
            '/fleet/post-trip-inspections/${widget.inspection.str('id')}/submit',
            {'notes': _notes.text.trim(), 'items': _items.map((i) => i.toJson()).toList()},
          );
      if (!mounted) return;
      showMessage(
        context,
        tr('Truck condition report submitted to SHEQ. The truck stays unavailable until SHEQ review is complete.'),
      );
      Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final trip = widget.inspection.obj('trip');
    final truck = widget.inspection.obj('vehicle')?.str('registrationNumber');
    final driverName = widget.inspection.obj('driver')?.str('name');
    final attention = _items.any((i) => i.needsAttention);
    String? lastSection;

    return Scaffold(
      appBar: AppBar(
        title: Text(widget.onBehalf ? '${tr('Truck condition check')}${truck != null ? ' · $truck' : ''}' : tr('Truck condition check required')),
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(6),
          child: LinearProgressIndicator(value: _done / _items.length),
        ),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 120),
        children: [
          AlertStrip(
            tone: AlertTone.warning,
            message: '${trip?.str('number') ?? ''} ${trip != null ? '· ${trip.str('origin') ?? '—'} → ${trip.str('destination') ?? '—'}' : ''}'
                '${widget.onBehalf && driverName != null ? '\n${tr('Driver')}: $driverName' : ''}\n'
                '${tr('The truck cannot take a new trip until this check is done.')} '
                '${tr('Rate every item from 1–5: 5 Excellent, 4 Good, 3 Attention soon, 2 Maintenance required, 1 Unsafe / critical.')}',
          ),
          const SizedBox(height: 12),
          SizedBox(
            height: 52,
            child: FilledButton.tonalIcon(
              onPressed: _allFine ? null : _markAllGood,
              icon: Icon(_allFine ? Icons.check_circle_rounded : Iconsax.tick_circle),
              label: Text(_allFine ? tr('All marked as fine') : tr('Mark all as fine')),
            ),
          ),
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text(tr('Then change only what is not fine.'), textAlign: TextAlign.center, style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 12)),
          ),
          for (final item in _items) ...[
            if (item.section != lastSection) ...[
              Padding(
                padding: const EdgeInsets.only(top: 20, bottom: 8),
                child: Text(tr((lastSection = item.section)), style: TextStyle(color: scheme.primary, fontWeight: FontWeight.w900, fontSize: 15)),
              ),
            ],
            _CheckItemCard(item: item, onChanged: () => setState(() {})),
            const SizedBox(height: 8),
          ],
          const SizedBox(height: 12),
          TextField(controller: _notes, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: widget.onBehalf ? tr('Notes (who checked the truck, what was found)') : tr('Overall driver notes'))),
          if (attention) ...[
            const SizedBox(height: 12),
            AlertStrip(tone: AlertTone.error, message: tr('Items rated 1–2 or marked Not Working will automatically create a Workshop Job Card. Critical brake or steering defects will ground the truck.')),
          ],
        ],
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
          child: FilledButton(
            onPressed: _saving ? null : _submit,
            child: Text(_saving ? tr('Submitting…') : '${tr('Submit truck condition check')} ($_done/${_items.length})'),
          ),
        ),
      ),
    );
  }
}

class _CheckItemCard extends ConsumerWidget {
  const _CheckItemCard({required this.item, required this.onChanged});
  final _CheckItem item;
  final VoidCallback onChanged;

  static Color _ratingColor(int r) => switch (r) {
        5 || 4 => Colors.green.shade600,
        3 => Colors.orange.shade700,
        _ => Colors.red.shade600,
      };

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    return Card(
      color: item.needsAttention ? scheme.errorContainer.withValues(alpha: .35) : null,
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(tr(item.label), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
          const SizedBox(height: 10),
          Row(children: [
            for (var r = 1; r <= 5; r++) ...[
              Expanded(
                child: GestureDetector(
                  onTap: () {
                    item.rating = r;
                    onChanged();
                  },
                  child: Container(
                    height: 42,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: item.rating == r ? _ratingColor(r) : scheme.surfaceContainerHighest.withValues(alpha: .6),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text('$r', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16, color: item.rating == r ? Colors.white : null)),
                  ),
                ),
              ),
              if (r < 5) const SizedBox(width: 6),
            ],
          ]),
          const SizedBox(height: 10),
          Row(children: [
            Text(tr('Works?'), style: const TextStyle(fontWeight: FontWeight.w600)),
            const Spacer(),
            SegmentedButton<bool>(
              segments: [
                ButtonSegment(value: true, label: Text(tr('Yes')), icon: const Icon(Icons.check)),
                ButtonSegment(value: false, label: Text(tr('No')), icon: const Icon(Icons.close)),
              ],
              emptySelectionAllowed: true,
              selected: {?item.works},
              onSelectionChanged: (s) {
                item.works = s.isEmpty ? null : s.first;
                onChanged();
              },
            ),
          ]),
          if (item.needsAttention) ...[
            const SizedBox(height: 10),
            TextFormField(
              initialValue: item.notes,
              onChanged: (v) => item.notes = v,
              decoration: InputDecoration(labelText: tr('Note if attention is needed'), isDense: true),
            ),
          ],
        ]),
      ),
    );
  }
}
