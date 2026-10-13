import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/i18n.dart';
import '../../core/location.dart';
import '../../core/session.dart';
import '../../core/sync.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import 'observations_screen.dart';
import 'sheq_data.dart';

/// Quick SHEQ observation (POST /sheq/observations). Any signed-in user may
/// report one, so this tab is offered to SHEQ staff and other office roles.
class ObserveTab extends ConsumerStatefulWidget {
  const ObserveTab({super.key});

  @override
  ConsumerState<ObserveTab> createState() => _ObserveTabState();
}

class _ObserveTabState extends ConsumerState<ObserveTab> {
  String _type = 'UNSAFE_CONDITION';
  String _severity = 'MINOR';
  bool _actionRequired = true;
  final _title = TextEditingController();
  final _description = TextEditingController();
  final _location = TextEditingController();
  final _immediate = TextEditingController();
  bool _saving = false;
  String? _error;
  String? _lastNumber;

  static const _typeIcons = {
    'UNSAFE_ACT': Iconsax.user_remove,
    'UNSAFE_CONDITION': Iconsax.warning_2,
    'NEAR_MISS': Iconsax.flash,
    'SAFE_ACT': Iconsax.like_1,
    'POSITIVE_PRACTICE': Iconsax.medal_star,
  };

  @override
  void dispose() {
    for (final c in [_title, _description, _location, _immediate]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _submit() async {
    final tr = ref.read(trProvider);
    if (_title.text.trim().length < 3 || _description.text.trim().length < 5) {
      return setState(() => _error = tr('Add a short title and describe what you saw.'));
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final gps = await gpsPayload();
      final result = await ref.read(syncProvider).submit(path: '/sheq/observations', label: '${tr('Observation')} · ${_title.text.trim()}', kind: 'observation', body: {
        'type': _type,
        'severity': _severity,
        'title': _title.text.trim(),
        'description': _description.text.trim(),
        if (_location.text.trim().isNotEmpty) 'location': _location.text.trim(),
        if (_immediate.text.trim().isNotEmpty) 'immediateAction': _immediate.text.trim(),
        'actionRequired': _actionRequired,
        ...gps,
      });
      HapticFeedback.heavyImpact();
      for (final c in [_title, _description, _location, _immediate]) {
        c.clear();
      }
      ref.invalidate(sheqObservationsProvider);
      setState(() => _lastNumber = result == SubmitResult.queued ? tr('Saved on phone — will send when online') : '');
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final positive = _type == 'SAFE_ACT' || _type == 'POSITIVE_PRACTICE';
    return Scaffold(
      appBar: AppBar(title: Text(tr('Report observation')), actions: [
        // Reviewing the queue needs SHEQ access; anyone may report.
        if (sheqOpsRoles.contains(ref.watch(sessionProvider).role))
          IconButton(
            tooltip: tr('Safety observations'),
            icon: const Icon(Iconsax.task_square),
            onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ObservationsScreen())),
          ),
      ]),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
        if (_lastNumber != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 14),
            child: AlertStrip(
              tone: AlertTone.success,
              message: '${tr('Observation submitted')} ${_lastNumber!}',
              action: IconButton(onPressed: () => setState(() => _lastNumber = null), icon: const Icon(Iconsax.close_circle, size: 18)),
            ).animate().fadeIn().scale(begin: const Offset(.95, .95)),
          ),
        Text(tr('What did you see?'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
        const SizedBox(height: 10),
        GridView.count(
          crossAxisCount: 3,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          padding: EdgeInsets.zero,
          mainAxisSpacing: 8,
          crossAxisSpacing: 8,
          childAspectRatio: 1.05,
          children: [
            for (var i = 0; i < observationTypes.length; i++)
              Builder(builder: (_) {
                final t = observationTypes[i];
                final selected = t == _type;
                final good = t == 'SAFE_ACT' || t == 'POSITIVE_PRACTICE';
                final color = good ? Accents.green : (t == 'NEAR_MISS' ? Accents.amber : Accents.red);
                return Pressable(
                  onTap: () => setState(() => _type = t),
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 220),
                    decoration: BoxDecoration(
                      color: selected ? color.withValues(alpha: .14) : scheme.surface,
                      borderRadius: BorderRadius.circular(18),
                      border: Border.all(color: selected ? color : scheme.outlineVariant.withValues(alpha: .5), width: selected ? 2 : 1),
                    ),
                    padding: const EdgeInsets.all(8),
                    child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                      Icon(_typeIcons[t], color: color, size: 26),
                      const SizedBox(height: 6),
                      Text(tr.code(t), textAlign: TextAlign.center, maxLines: 2, style: TextStyle(fontSize: 12, fontWeight: selected ? FontWeight.w800 : FontWeight.w600)),
                    ]),
                  ),
                ).animateIn(i);
              }),
          ],
        ),
        if (!positive) ...[
          const SizedBox(height: 18),
          Text(tr('Severity'), style: const TextStyle(fontWeight: FontWeight.w800)),
          const SizedBox(height: 8),
          FilterPills<String>(options: severities, value: _severity, label: tr.code, onChanged: (v) => setState(() => _severity = v)),
        ],
        const SizedBox(height: 18),
        TextField(controller: _title, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: '${tr('Title')} *', prefixIcon: const Icon(Iconsax.edit_2))),
        const SizedBox(height: 12),
        TextField(controller: _description, minLines: 3, maxLines: 6, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: '${tr('What happened?')} *')),
        const SizedBox(height: 12),
        TextField(controller: _location, decoration: InputDecoration(labelText: tr('Location / landmark'), prefixIcon: const Icon(Iconsax.location))),
        if (!positive) ...[
          const SizedBox(height: 12),
          TextField(controller: _immediate, minLines: 1, maxLines: 3, decoration: InputDecoration(labelText: tr('Immediate action taken'))),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: _actionRequired,
            onChanged: (v) => setState(() => _actionRequired = v),
            title: Text(tr('Follow-up action required'), style: const TextStyle(fontWeight: FontWeight.w700)),
          ),
        ],
        Text(tr('Your location will be attached automatically.'), style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
        if (_error != null) ...[const SizedBox(height: 12), AlertStrip(message: _error!, tone: AlertTone.error)],
        const SizedBox(height: 16),
        FilledButton.icon(
          onPressed: _saving ? null : _submit,
          icon: _saving ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.send_1),
          label: Text(_saving ? tr('Sending…') : tr('Submit observation')),
        ),
      ]),
    );
  }
}
