import 'package:flutter/material.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/i18n.dart';
import '../../../core/location.dart';
import '../../../widgets/common.dart';
import '../driver_data.dart';
import 'form_scaffold.dart';

/// Road Patrol request. The backend links truck, trailer, trip and TC itself;
/// the driver only says what happened. GPS is captured when the sheet opens.
Future<void> openRoadAssistanceForm(BuildContext context, WidgetRef ref) async {
  final tr = ref.read(trProvider);
  await showActionSheet<bool>(context, title: tr('Request Road Patrol Assistance'), builder: (_) => const _RoadAssistanceForm());
}

const _types = <(String, IconData)>[
  ('BREAKDOWN', Iconsax.danger),
  ('TYRE', Iconsax.driving),
  ('ACCIDENT', Iconsax.danger),
  ('FUEL', Iconsax.gas_station),
  ('POLICE_AUTHORITY', Iconsax.security_user),
  ('BORDER', Iconsax.flag),
  ('MECHANICAL', Iconsax.setting_2),
  ('DRIVER_ILLNESS', Iconsax.health),
  ('CARGO', Iconsax.box),
  ('SECURITY', Iconsax.shield_security),
  ('ROAD_CLOSURE', Iconsax.close_square),
  ('OTHER', Iconsax.more),
];

class _RoadAssistanceForm extends ConsumerStatefulWidget {
  const _RoadAssistanceForm();

  @override
  ConsumerState<_RoadAssistanceForm> createState() => _RoadAssistanceFormState();
}

class _RoadAssistanceFormState extends ConsumerState<_RoadAssistanceForm> with SheetSubmit {
  String _type = 'BREAKDOWN';
  String _severity = 'MODERATE';
  bool? _canContinue;
  final _location = TextEditingController();
  final _description = TextEditingController();
  Map<String, double> _gps = const {};
  bool _locating = true;

  @override
  void initState() {
    super.initState();
    gpsPayload().then((gps) {
      if (!mounted) return;
      setState(() {
        _gps = gps;
        _locating = false;
      });
    });
  }

  @override
  void dispose() {
    _location.dispose();
    _description.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      AlertStrip(message: tr('MS automatically sends your truck, trailer, active trip, TC and captured GPS to Road Patrol. Enter only what happened.')),
      const SizedBox(height: 8),
      Row(children: [
        Icon(_gps.isEmpty ? Iconsax.location : Iconsax.gps, size: 16, color: _gps.isEmpty ? scheme.outline : Colors.green.shade700),
        const SizedBox(width: 6),
        Text(_locating ? '…' : (_gps.isEmpty ? tr('Location not available') : tr('Location captured')), style: const TextStyle(fontSize: 12.5)),
      ]),
      const SizedBox(height: 14),
      Text(tr('What happened?'), style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 8),
      GridView.count(
        crossAxisCount: 3,
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        mainAxisSpacing: 8,
        crossAxisSpacing: 8,
        childAspectRatio: 1.15,
        children: [
          for (final (code, icon) in _types)
            Material(
              color: _type == code ? scheme.errorContainer : scheme.surfaceContainerHighest.withValues(alpha: .5),
              borderRadius: BorderRadius.circular(14),
              child: InkWell(
                borderRadius: BorderRadius.circular(14),
                onTap: () => setState(() => _type = code),
                child: Padding(
                  padding: const EdgeInsets.all(6),
                  child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                    Icon(icon, color: _type == code ? scheme.error : scheme.onSurfaceVariant),
                    const SizedBox(height: 4),
                    Text(tr.code(code), textAlign: TextAlign.center, maxLines: 2, style: TextStyle(fontSize: 12, fontWeight: _type == code ? FontWeight.w800 : FontWeight.w500)),
                  ]),
                ),
              ),
            ),
        ],
      ),
      const SizedBox(height: 14),
      Text(tr('Severity'), style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 8),
      ChoicePills<String>(
        options: const ['MINOR', 'MODERATE', 'SERIOUS', 'CRITICAL'],
        value: _severity,
        label: tr.code,
        colorOf: (s) => s == 'CRITICAL' || s == 'SERIOUS' ? scheme.error : null,
        onChanged: (v) => setState(() => _severity = v),
      ),
      const SizedBox(height: 14),
      Text(tr('Can the truck continue?'), style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 8),
      ChoicePills<bool?>(
        options: const [true, false, null],
        value: _canContinue,
        label: (v) => v == null ? tr('Not sure') : tr(v ? 'Yes' : 'No'),
        onChanged: (v) => setState(() => _canContinue = v),
      ),
      const SizedBox(height: 14),
      TextField(controller: _location, decoration: InputDecoration(labelText: tr('Location / landmark'), prefixIcon: const Icon(Iconsax.location))),
      const SizedBox(height: 12),
      TextField(controller: _description, minLines: 3, maxLines: 5, decoration: InputDecoration(labelText: tr('Describe the problem / help needed'))),
      const SizedBox(height: 16),
      submitArea(tr('Request Road Patrol'), danger: true, () {
        if (_description.text.trim().length < 5) return fail(tr('Briefly describe what assistance you need'));
        submitWith(
          () => ref.read(driverRepositoryProvider).requestRoadAssistance({
            'assistanceType': _type,
            'severity': _severity,
            'description': _description.text.trim(),
            'locationText': _location.text.trim(),
            'driverCanContinue': _canContinue,
            'gpsLat': _gps['gpsLat'],
            'gpsLng': _gps['gpsLng'],
          }),
          successMessage: tr('Road Patrol assistance requested. Your truck, trip and driver details were linked automatically.'),
        );
      }),
    ]);
  }
}
