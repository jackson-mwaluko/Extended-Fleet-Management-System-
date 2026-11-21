import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/location.dart';
import '../../core/session.dart';
import '../../core/sync.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/photo_field.dart';
import '../../widgets/search_picker.dart';
import '../../widgets/ui.dart';
import 'issues_data.dart';

/// Report an issue (POST /sheq/reports), same areas and categories as the
/// web page. Works offline: the report and its photo are queued.
class ReportIssueScreen extends ConsumerStatefulWidget {
  const ReportIssueScreen({super.key, this.initialArea, this.vehicleId});
  final String? initialArea;
  final String? vehicleId;

  @override
  ConsumerState<ReportIssueScreen> createState() => _ReportIssueScreenState();
}

class _ReportIssueScreenState extends ConsumerState<ReportIssueScreen> {
  late String? _area = widget.initialArea;
  Json? _category;
  // Low / Medium / Urgent — the same three choices as the web form.
  String _severity = 'MINOR';
  late String? _vehicleId = widget.vehicleId;
  final _description = TextEditingController();
  final _location = TextEditingController();
  XFile? _photo;
  bool _saving = false;
  bool _locationLoading = false;
  String? _locationMessage;
  Map<String, double> _gps = const {};
  String? _error;

  @override
  void initState() {
    super.initState();
    _fillCurrentLocation();
  }

  @override
  void dispose() {
    _description.dispose();
    _location.dispose();
    super.dispose();
  }

  Future<void> _fillCurrentLocation({bool replaceExisting = false}) async {
    if (_locationLoading) return;
    final previousText = _location.text;
    if (previousText.trim().isNotEmpty && !replaceExisting) return;
    setState(() {
      _locationLoading = true;
      _locationMessage = null;
    });
    final position = await currentPosition();
    if (!mounted) return;
    if (position == null) {
      setState(() {
        _locationLoading = false;
        _locationMessage = ref.read(trProvider)(
          'Phone location unavailable. Enter a landmark or tap to retry.',
        );
      });
      return;
    }
    setState(() {
      _gps = {
        'gpsLat': double.parse(position.latitude.toStringAsFixed(6)),
        'gpsLng': double.parse(position.longitude.toStringAsFixed(6)),
      };
      _locationLoading = true;
      _locationMessage = ref.read(trProvider)('Finding the place name…');
    });
    // The GPS fix is always sent; the text box gets a readable place name
    // ("Morogoro Road, Kibaha, Pwani"), or the coordinates when offline.
    final name = await placeName(position.latitude, position.longitude);
    if (!mounted) return;
    final tr = ref.read(trProvider);
    setState(() {
      _locationLoading = false;
      // Do not replace text the user typed while the location was found.
      if (_location.text == previousText || _location.text.trim().isEmpty) {
        _location.text = name ?? '${_gps['gpsLat']}, ${_gps['gpsLng']}';
      }
      _locationMessage = name != null
          ? tr('Phone location added. You can edit it or enter a landmark.')
          : tr('No place name without data — coordinates added. You can type a landmark.');
    });
  }

  Future<void> _submit() async {
    final tr = ref.read(trProvider);
    if (_area == null)
      return setState(() => _error = tr('Choose what the issue is about'));
    if (_description.text.trim().length < 5)
      return setState(() => _error = tr('Describe the issue in a few words'));
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final label = _category == null
          ? tr.code(_area)
          : (tr.isSw ? _category!.str('labelSw') : null) ??
                _category!.str('labelEn') ??
                '';
      final result = await ref
          .read(syncProvider)
          .submit(
            path: '/sheq/reports',
            body: {
              'serviceArea': _area,
              'description': _description.text.trim(),
              'severity': _severity,
              'urgency': switch (_severity) {
                'CRITICAL' => 'CRITICAL',
                'SERIOUS' => 'HIGH',
                'MINOR' => 'LOW',
                _ => 'MEDIUM',
              },
              if (_category != null) 'categoryCode': _category!.str('code'),
              if (_category != null) 'categoryLabel': _category!.str('labelEn'),
              if (_location.text.trim().isNotEmpty)
                'location': _location.text.trim(),
              'relatedVehicleId': ?_vehicleId,
              'eventAt': DateTime.now().toUtc().toIso8601String(),
              ..._gps,
            },
            label: '${tr('Issue')} · $label',
            kind: 'issue',
            photo: _photo,
            photoField: _photo == null ? null : 'file',
            photoUploadPath: '/sheq/reports/:id/attachments',
          );
      HapticFeedback.heavyImpact();
      ref.invalidate(myIssuesProvider);
      if (!mounted) return;
      Navigator.of(context).pop();
      showMessage(
        context,
        result == SubmitResult.queued
            ? tr('Issue saved on phone — will send when online')
            : tr('Issue reported. You can follow it under My issues.'),
      );
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final scheme = Theme.of(context).colorScheme;
    final areas = areasFor(session);
    final categories = _area == null
        ? null
        : ref.watch(issueCategoriesProvider(_area!));
    final trucks =
        (_area == 'FLEET' || _area == 'WORKSHOP') && !session.isDriver
        ? ref.watch(reportableTrucksProvider).value ?? const <Json>[]
        : const <Json>[];

    return Scaffold(
      appBar: AppBar(title: Text(tr('Report an Issue'))),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 4, 16, 40),
        children: [
          Text(
            tr('What is it about?'),
            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
          ),
          const SizedBox(height: 10),
          GridView.count(
            crossAxisCount: 3,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            padding: EdgeInsets.zero,
            mainAxisSpacing: 8,
            crossAxisSpacing: 8,
            childAspectRatio: 1.1,
            children: [
              for (var i = 0; i < areas.length; i++)
                Pressable(
                  onTap: () => setState(() {
                    _area = areas[i].code;
                    _category = null;
                  }),
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 220),
                    decoration: BoxDecoration(
                      color: _area == areas[i].code
                          ? scheme.primary.withValues(alpha: .12)
                          : scheme.surface,
                      borderRadius: BorderRadius.circular(18),
                      border: Border.all(
                        color: _area == areas[i].code
                            ? scheme.primary
                            : scheme.outlineVariant.withValues(alpha: .5),
                        width: _area == areas[i].code ? 2 : 1,
                      ),
                    ),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Icon(
                          areas[i].icon,
                          color: _area == areas[i].code
                              ? scheme.primary
                              : scheme.onSurfaceVariant,
                        ),
                        const SizedBox(height: 6),
                        Text(
                          tr(areas[i].label),
                          textAlign: TextAlign.center,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: _area == areas[i].code
                                ? FontWeight.w800
                                : FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
                  ),
                ).animateIn(i),
            ],
          ),
          if (categories != null) ...[
            const SizedBox(height: 18),
            Text(
              tr('Category'),
              style: const TextStyle(fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 8),
            categories.when(
              loading: () => const LinearProgressIndicator(),
              error: (_, _) => Text(
                tr(
                  'Categories are not available offline — describe the issue below.',
                ),
                style: TextStyle(color: scheme.onSurfaceVariant),
              ),
              data: (rows) => Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  for (final c in rows)
                    ChoiceChip(
                      label: Text(
                        (tr.isSw ? c.str('labelSw') : null) ??
                            c.str('labelEn') ??
                            c.str('code') ??
                            '',
                      ),
                      selected: _category?.str('code') == c.str('code'),
                      onSelected: (_) => setState(() => _category = c),
                    ),
                ],
              ),
            ),
          ],
          const SizedBox(height: 18),
          Text(
            tr('How serious is it?'),
            style: const TextStyle(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 8),
          FilterPills<String>(
            options: const ['MINOR', 'MODERATE', 'CRITICAL'],
            value: _severity,
            label: (v) => tr(switch (v) { 'MINOR' => 'Low', 'CRITICAL' => 'Urgent', _ => 'Medium' }),
            onChanged: (v) => setState(() => _severity = v),
          ),
          const SizedBox(height: 18),
          TextField(
            controller: _description,
            minLines: 3,
            maxLines: 6,
            textCapitalization: TextCapitalization.sentences,
            decoration: InputDecoration(
              labelText: '${tr('Describe the issue')} *',
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _location,
            decoration: InputDecoration(
              labelText: tr('Location / landmark'),
              prefixIcon: const Icon(Iconsax.location),
              suffixIcon: IconButton(
                tooltip: tr('Use current phone location'),
                onPressed: _locationLoading
                    ? null
                    : () => _fillCurrentLocation(replaceExisting: true),
                icon: _locationLoading
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Iconsax.gps),
              ),
            ),
          ),
          if (_locationMessage != null) ...[
            const SizedBox(height: 5),
            Text(
              _locationMessage!,
              style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
            ),
          ],
          if (trucks.isNotEmpty) ...[
            const SizedBox(height: 12),
            SearchPickerField<String>(
              label: tr('Truck (optional)'),
              icon: Iconsax.truck,
              value: _vehicleId,
              noneLabel: tr('Not linked to a truck'),
              searchHint: tr('Search truck plate'),
              options: [
                for (final t in trucks)
                  if (t.str('id') != null)
                    PickerOption(
                      t.str('id')!,
                      t.str('registrationNumber') ?? '',
                      subtitle: [t.str('make'), t.str('model'), t.str('trailerRegistrationNumber')].whereType<String>().where((s) => s.isNotEmpty).join(' · '),
                      keywords: t.str('trailerRegistrationNumber') ?? '',
                    ),
              ],
              onChanged: (v) => setState(() => _vehicleId = v),
            ),
          ],
          const SizedBox(height: 16),
          PhotoField(
            label: 'Photo (optional)',
            file: _photo,
            onChanged: (f) => setState(() => _photo = f),
          ),
          const SizedBox(height: 8),
          if (_error != null) ...[
            const SizedBox(height: 12),
            AlertStrip(message: _error!, tone: AlertTone.error),
          ],
          const SizedBox(height: 16),
          FilledButton.icon(
            style: _severity == 'CRITICAL'
                ? FilledButton.styleFrom(backgroundColor: Accents.red)
                : null,
            onPressed: _saving ? null : _submit,
            icon: _saving
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Iconsax.send_1),
            label: Text(_saving ? tr('Sending…') : tr('Submit issue')),
          ),
        ],
      ),
    );
  }
}
