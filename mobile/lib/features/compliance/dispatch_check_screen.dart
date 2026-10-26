import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/search_picker.dart';
import '../../widgets/ui.dart';
import 'compliance_data.dart';

/// "Can this truck go on this route?" — runs the same compliance gate the
/// server applies at assignment, offer and departure, as a preview only.
class DispatchCheckScreen extends ConsumerStatefulWidget {
  const DispatchCheckScreen({super.key, this.vehicleId});
  final String? vehicleId;

  @override
  ConsumerState<DispatchCheckScreen> createState() => _DispatchCheckScreenState();
}

class _DispatchCheckScreenState extends ConsumerState<DispatchCheckScreen> {
  late String? _vehicleId = widget.vehicleId;
  String? _routeId;
  DateTime? _arrival;
  Json? _result;
  bool _busy = false;

  Future<void> _run(List<Json> drivers) async {
    setState(() => _busy = true);
    try {
      final driverId = drivers.where((d) => d.str('vehicleId') == _vehicleId).firstOrNull?.str('id');
      final result = await previewDispatch(ref.read(apiProvider), routeId: _routeId, vehicleId: _vehicleId, driverId: driverId, expectedArrival: _arrival);
      if (mounted) setState(() => _result = result);
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    // Trucks the user may see: the whole company for Compliance, otherwise
    // their own (TC) — the same scope the awareness endpoint applies.
    final source = canViewCompliance(session) ? ref.watch(complianceDashboardProvider) : ref.watch(myComplianceProvider);
    final routes = ref.watch(fleetRoutesProvider).value ?? const <Json>[];

    return Scaffold(
      appBar: AppBar(title: Text(tr('Dispatch check'))),
      body: AsyncBody<Json>(
        value: source,
        skeletonHeader: false,
        onRefresh: () async {
          ref.invalidate(fleetRoutesProvider);
          ref.invalidate(complianceDashboardProvider);
          ref.invalidate(myComplianceProvider);
        },
        builder: (data) {
          final trucks = data.containsKey('trucks') ? data.list('trucks') : data.list('assets').where((a) => a.str('ownerType') == 'VEHICLE').toList();
          final drivers = data.containsKey('drivers') ? data.list('drivers') : data.list('assets').where((a) => a.str('ownerType') == 'DRIVER').toList();
          trucks.sort((a, b) => (a.str('registrationNumber') ?? '').compareTo(b.str('registrationNumber') ?? ''));
          final result = _result;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
            Text(tr('Check a truck against the compliance rules for a route before you assign it.'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
            const SizedBox(height: 14),
            SearchPickerField<String>(
              label: tr('Truck'),
              icon: Iconsax.truck,
              searchHint: tr('Search truck or driver'),
              value: trucks.any((t) => t.str('id') == _vehicleId) ? _vehicleId : null,
              options: [
                for (final t in trucks)
                  if (t.str('id') != null)
                    PickerOption(t.str('id')!, PlateChip.format(t.str('registrationNumber') ?? '—'),
                        subtitle: t.obj('driver')?.str('displayName') ?? t.obj('driver')?.str('name'),
                        keywords: [t.str('registrationNumber'), PlateChip.format(t.str('registrationNumber') ?? ''), t.obj('driver')?.str('displayName'), t.obj('driver')?.str('name')].whereType<String>().join(' ')),
              ],
              onChanged: (v) => setState(() {
                _vehicleId = v;
                _result = null;
              }),
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: _routeId,
              isExpanded: true,
              decoration: InputDecoration(labelText: tr('Route (optional)'), prefixIcon: const Icon(Iconsax.routing, size: 20)),
              items: [
                DropdownMenuItem<String>(value: null, child: Text(tr('Local (no route)'))),
                for (final r in routes)
                  DropdownMenuItem(value: r.str('id'), child: Text(r.str('name') ?? '${r.str('origin') ?? ''} → ${r.str('destination') ?? ''}', overflow: TextOverflow.ellipsis)),
              ],
              onChanged: (v) => setState(() {
                _routeId = v;
                _result = null;
              }),
            ),
            const SizedBox(height: 12),
            OutlinedButton.icon(
              onPressed: () async {
                final now = DateTime.now();
                final picked = await showDatePicker(context: context, initialDate: _arrival ?? now.add(const Duration(days: 7)), firstDate: now, lastDate: now.add(const Duration(days: 365)));
                if (picked != null) setState(() => _arrival = picked);
              },
              icon: const Icon(Iconsax.calendar_1, size: 18),
              label: Text(_arrival == null ? tr('Expected arrival (optional)') : '${tr('Arrives')} ${fmtDateTime(_arrival, lang: tr.lang).split(',').first}'),
            ),
            const SizedBox(height: 16),
            GradientButton(label: _busy ? tr('Checking…') : tr('Run readiness check'), onPressed: _vehicleId == null || _busy ? null : () => _run(drivers)),
            if (result != null) ...[
              const SizedBox(height: 18),
              _Verdict(result: result),
            ],
          ]);
        },
      ),
    );
  }
}

class _Verdict extends ConsumerWidget {
  const _Verdict({required this.result});
  final Json result;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final ok = result.flag('eligible');
    final blockers = result.list('blockers');
    final checked = result.list('checked');
    final color = ok ? Accents.green : Accents.red;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Container(
        padding: const EdgeInsets.all(16),
        decoration: cardDecoration(context, tint: color, borderColor: color.withValues(alpha: .4)),
        child: Row(children: [
          Icon(ok ? Iconsax.tick_circle : Iconsax.lock, color: color, size: 30),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(ok ? tr('Ready for dispatch') : tr('Trip would be blocked'), style: TextStyle(fontWeight: FontWeight.w900, fontSize: 17, color: color)),
              Text('${result.str('operationLabel') ?? ''} · ${tr('min.')} ${fmtNum(result.number('minimumValidityDays'), decimals: 0)} ${tr('days validity')}'),
            ]),
          ),
        ]),
      ).animateIn(0),
      if (blockers.isNotEmpty) ...[
        SectionHeader(tr('What blocks it'), count: blockers.length),
        for (final b in blockers)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: AlertStrip(message: b.str('message') ?? tr.code(b.str('reason')), tone: AlertTone.error),
          ),
      ],
      if (checked.any((c) => c.str('status') != 'OK' && isExpiryWarningOnly(c))) ...[
        const SizedBox(height: 12),
        AlertStrip(
          tone: AlertTone.warning,
          message: [
            tr('Driver document warnings (the safari is not blocked):'),
            for (final c in checked.where((c) => c.str('status') != 'OK' && isExpiryWarningOnly(c)))
              '• ${tr.code(c.str('typeCode'))} — ${expiryWarningText(c, tr.call) ?? ''}',
          ].join('\n'),
        ),
      ],
      if (checked.isNotEmpty) ...[
        SectionHeader(tr('Documents checked'), count: checked.length),
        SectionCard(
          child: Column(children: [
            for (final c in checked)
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                leading: Icon(
                  c.str('status') == 'OK' ? Iconsax.tick_circle : isExpiryWarningOnly(c) ? Iconsax.info_circle : Iconsax.close_circle,
                  color: c.str('status') == 'OK' ? Accents.green : isExpiryWarningOnly(c) ? Accents.amber : Accents.red,
                  size: 20,
                ),
                title: Text('${tr.code(c.str('ownerType'))} · ${tr.code(c.str('typeCode'))}', style: const TextStyle(fontWeight: FontWeight.w700)),
                subtitle: Text([
                  if (c.date('expiryDate') != null) fmtDateTime(c.date('expiryDate'), lang: tr.lang).split(',').first,
                  ?daysLeftText(c.number('daysLeft'), tr.call),
                  if (c.str('reason') != null) tr.code(c.str('reason')),
                  ?expiryWarningText(c, tr.call),
                ].join(' · ')),
              ),
          ]),
        ),
      ],
    ]);
  }
}
