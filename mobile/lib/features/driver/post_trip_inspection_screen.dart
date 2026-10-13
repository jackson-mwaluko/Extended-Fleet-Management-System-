import 'package:flutter/material.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../widgets/common.dart';
import 'driver_data.dart';

/// Mandatory post-trip truck condition check. Same checklist and codes as the
/// web dialog (DriverWorkspace.jsx POST_TRIP_ITEMS) so the backend's critical
/// brake/steering rules and auto job-cards behave identically.
class _CheckItem {
  _CheckItem(this.section, this.code, this.label);
  final String section;
  final String code;
  final String label;
  int? rating;
  bool? works;
  String notes = '';

  bool get needsAttention => (rating != null && rating! <= 2) || works == false;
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

class PostTripInspectionScreen extends ConsumerStatefulWidget {
  const PostTripInspectionScreen({super.key, required this.inspection});
  final Json inspection;

  @override
  ConsumerState<PostTripInspectionScreen> createState() => _PostTripInspectionScreenState();
}

class _PostTripInspectionScreenState extends ConsumerState<PostTripInspectionScreen> {
  final _items = _checklist();
  final _notes = TextEditingController();
  bool _saving = false;

  int get _done => _items.where((i) => i.rating != null && i.works != null).length;

  @override
  void dispose() {
    _notes.dispose();
    super.dispose();
  }

  /// One tap for the common case: everything rated 5 and working.
  void _markAllGood() => setState(() {
        for (final item in _items) {
          item.rating ??= 5;
          item.works ??= true;
        }
      });

  Future<void> _submit() async {
    final tr = ref.read(trProvider);
    if (_done < _items.length) {
      showMessage(context, tr('Please rate every checklist item and confirm whether it works.'), error: true);
      return;
    }
    setState(() => _saving = true);
    try {
      final result = await ref.read(driverRepositoryProvider).submitPostTripInspection(
            widget.inspection.str('id')!,
            _items.map((i) => i.toJson()).toList(),
            _notes.text.trim(),
          );
      if (!mounted) return;
      final job = result?.obj('workshopJob');
      showMessage(
        context,
        result == null
            ? '${tr('Submit truck condition check')} · ${tr('Saved on phone — will send when online')}'
            : job != null
                ? '${tr('Maintenance required. Workshop job')} ${job.str('jobNumber') ?? ''}'
                : tr('Truck condition check submitted. Truck is cleared from post-trip inspection.'),
      );
      ref.invalidate(driverHomeProvider);
      Navigator.of(context).pop();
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
    final attention = _items.any((i) => i.needsAttention);
    String? lastSection;

    return Scaffold(
      appBar: AppBar(
        title: Text(tr('Truck condition check required')),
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
            message: '${trip?.str('number') ?? ''} ${trip != null ? '· ${trip.str('origin') ?? '—'} → ${trip.str('destination') ?? '—'}' : ''}\n'
                '${tr('Rate every item from 1–5: 5 Excellent, 4 Good, 3 Attention soon, 2 Maintenance required, 1 Unsafe / critical.')}',
          ),
          const SizedBox(height: 12),
          OutlinedButton.icon(onPressed: _markAllGood, icon: const Icon(Iconsax.tick_circle), label: Text(tr('Mark remaining items as good'))),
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
          TextField(controller: _notes, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: tr('Overall driver notes'))),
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
