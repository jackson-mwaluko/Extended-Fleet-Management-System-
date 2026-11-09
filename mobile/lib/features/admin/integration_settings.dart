import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/settings.dart';

/// GET /api/settings — the install-wide switches. Only the integrations block is
/// read here; the rest of that payload belongs to the web Settings screen.
final integrationSettingsProvider = FutureProvider.autoDispose<Json>((ref) async {
  final data = asJson(await ref.watch(apiProvider).get('/settings', query: {'companyId': 'GLOBAL'}, cache: false));
  return data.obj('integrations') ?? const <String, dynamic>{};
});

/// Super Admin switch for the outbound HR/Payroll driver exchange.
///
/// Mirrors the web Settings section: off means Fleet runs standalone and every
/// call to HR — in either direction — is refused by the server.
class HrIntegrationRow extends ConsumerStatefulWidget {
  const HrIntegrationRow({super.key});

  @override
  ConsumerState<HrIntegrationRow> createState() => _HrIntegrationRowState();
}

class _HrIntegrationRowState extends ConsumerState<HrIntegrationRow> {
  bool _busy = false;
  bool? _optimistic;

  Future<void> _set(bool enabled) async {
    final tr = ref.read(trProvider);
    setState(() {
      _optimistic = enabled;
      _busy = true;
    });
    try {
      await ref.read(apiProvider).patch('/settings/integrations', {'hrPayrollEnabled': enabled});
      ref.invalidate(integrationSettingsProvider);
      if (mounted) {
        showMessage(context, enabled ? tr('HR/Payroll integration turned on') : tr('HR/Payroll integration turned off'));
      }
    } catch (e) {
      // Put the switch back where it was — the server is the source of truth.
      if (mounted) {
        setState(() => _optimistic = null);
        showMessage(context, e.toString(), error: true);
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final async = ref.watch(integrationSettingsProvider);
    final hr = async.value?.obj('hrPayroll');
    final loaded = async.hasValue;
    final enabled = _optimistic ?? (hr?.flag('enabled') ?? false);
    final configured = hr?.flag('configured') ?? false;

    final String subtitle;
    if (!loaded) {
      subtitle = tr('Checking…');
    } else if (!enabled) {
      subtitle = tr('Off · Fleet runs on its own, driver pay and leave show as not linked');
    } else if (!configured) {
      subtitle = tr('On, but this server has no HR address or key — calls will fail');
    } else {
      subtitle = tr('On · drivers, truck assignments and payable days sync with HR');
    }

    return SettingsRow(
      icon: Iconsax.link_21,
      color: enabled && configured ? Accents.green : enabled ? Accents.amber : Accents.slate,
      title: tr('HR & Payroll integration'),
      subtitle: subtitle,
      trailing: _busy
          ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4))
          : Switch(
              value: enabled,
              onChanged: loaded ? (v) => _set(v) : null,
            ),
      // The whole row toggles too, so the small switch is not the only target.
      onTap: loaded && !_busy ? () => _set(!enabled) : null,
    );
  }
}
