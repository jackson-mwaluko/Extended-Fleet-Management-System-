import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/format.dart';
import '../core/i18n.dart';
import '../core/session.dart';
import '../core/sync.dart';
import '../core/theme.dart';

/// Wraps the whole app. While the server is in maintenance mode:
/// - Everyone (signed in or not) except Super Admin sees the full maintenance screen.
/// - Super Admin sees a warning banner and retains full access.
/// - Before a scheduled window, everyone sees a dismissable announcement banner.
class MaintenanceGate extends ConsumerStatefulWidget {
  const MaintenanceGate({super.key, required this.child});
  final Widget child;

  @override
  ConsumerState<MaintenanceGate> createState() => _MaintenanceGateState();
}

class _MaintenanceGateState extends ConsumerState<MaintenanceGate> with WidgetsBindingObserver {
  Timer? _poll;
  String? _dismissedStart;
  bool _wasBlocked = false;
  // Lets a non-signed-in user tap "Staff sign in" to reach the login screen.
  bool _staffLoginOverride = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    final api = ref.read(sessionProvider).api;
    unawaited(api.checkMaintenance());
    _poll = Timer.periodic(const Duration(seconds: 60), (_) => api.checkMaintenance());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _poll?.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      unawaited(ref.read(sessionProvider).api.checkMaintenance());
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = ref.watch(sessionProvider);
    final tr = ref.watch(trProvider);
    return ListenableBuilder(
      listenable: Listenable.merge([session, session.api.maintenance]),
      builder: (context, _) {
        final m = session.api.maintenance.value;
        final active = m?['active'] == true;
        final signedIn = session.status == SessionStatus.signedIn;
        final isSuperAdmin = session.role == 'SUPER_ADMIN';

        // Block: active maintenance + not super admin (signed in OR on login screen).
        final blocked = active && !isSuperAdmin && !_staffLoginOverride;

        // Back from maintenance: flush any queued offline data.
        if (_wasBlocked && !blocked && signedIn) {
          scheduleMicrotask(() => unawaited(ref.read(syncProvider).sync()));
        }
        _wasBlocked = blocked;

        if (blocked) {
          return _MaintenanceScreen(
            info: m!,
            onCheck: session.api.checkMaintenance,
            // Only show sign-out if the user is actually signed in.
            onSignOut: signedIn ? session.logout : null,
            // Let admin-level staff reach the login screen to sign in and end maintenance.
            onStaffLogin: signedIn ? null : () => setState(() => _staffLoginOverride = true),
          );
        }

        // Reset override once user is out of maintenance (e.g. maintenance ended).
        if (_staffLoginOverride && !active) {
          _staffLoginOverride = false;
        }

        final startsAt = m?['startsAt'] as String?;
        String? banner;
        if (active && isSuperAdmin) {
          banner = tr('Maintenance mode is on. Only Super Admins can use FleetOps.');
        } else if (!active && m?['upcoming'] == true && startsAt != null && startsAt != _dismissedStart) {
          banner = '${tr('Scheduled maintenance')}: ${_window(startsAt, m?['endsAt'] as String?, tr.lang)}. ${tr('FleetOps will be unavailable during this time.')}';
        }

        if (banner == null) return widget.child;
        return Column(children: [
          _Banner(
            text: banner,
            urgent: active,
            onClose: active ? null : () => setState(() => _dismissedStart = startsAt),
          ),
          Expanded(child: MediaQuery.removePadding(context: context, removeTop: true, child: widget.child)),
        ]);
      },
    );
  }
}

String _message(Map<String, dynamic> m, Tr tr) {
  final custom = (m['customMessage'] as String?)?.trim() ?? '';
  return custom.isNotEmpty ? custom : tr('FleetOps is undergoing maintenance. Please check back shortly.');
}

String _window(String startsAt, String? endsAt, String lang) {
  final start = fmtDateTime(DateTime.tryParse(startsAt)?.toLocal(), lang: lang);
  if (endsAt == null) return start;
  return '$start – ${fmtDateTime(DateTime.tryParse(endsAt)?.toLocal(), lang: lang)}';
}

class _Banner extends StatelessWidget {
  const _Banner({required this.text, required this.urgent, this.onClose});
  final String text;
  final bool urgent;
  final VoidCallback? onClose;

  @override
  Widget build(BuildContext context) {
    final bg = urgent ? const Color(0xFFFDE68A) : const Color(0xFFDBEAFE);
    const fg = AppTheme.ink;
    return Material(
      color: bg,
      child: SafeArea(
        bottom: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 4, 8),
          child: Row(children: [
            Icon(urgent ? Icons.construction_rounded : Icons.event_note_rounded, size: 20, color: fg),
            const SizedBox(width: 10),
            Expanded(child: Text(text, style: const TextStyle(color: fg, fontSize: 13, fontWeight: FontWeight.w600, height: 1.3))),
            if (onClose != null)
              IconButton(icon: const Icon(Icons.close_rounded, size: 20, color: fg), onPressed: onClose, visualDensity: VisualDensity.compact)
            else
              const SizedBox(width: 12),
          ]),
        ),
      ),
    );
  }
}

class _MaintenanceScreen extends ConsumerStatefulWidget {
  const _MaintenanceScreen({
    required this.info,
    required this.onCheck,
    this.onSignOut,
    this.onStaffLogin,
  });
  final Map<String, dynamic> info;
  final Future<void> Function() onCheck;
  /// Non-null when the user is signed in — lets them sign out.
  final Future<void> Function()? onSignOut;
  /// Non-null when the user is NOT signed in — lets admin staff reach the login screen.
  final VoidCallback? onStaffLogin;

  @override
  ConsumerState<_MaintenanceScreen> createState() => _MaintenanceScreenState();
}

class _MaintenanceScreenState extends ConsumerState<_MaintenanceScreen> {
  bool _checking = false;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final brand = BrandColors.of(context);
    final endsAt = DateTime.tryParse(widget.info['endsAt'] as String? ?? '')?.toLocal();
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(horizontal: 32, vertical: 48),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Container(
                width: 100,
                height: 100,
                decoration: BoxDecoration(color: brand.card, borderRadius: BorderRadius.circular(32)),
                child: Icon(Icons.construction_rounded, size: 52, color: brand.onCard),
              ),
              const SizedBox(height: 28),
              Text(
                tr("We'll be back soon"),
                textAlign: TextAlign.center,
                style: headingStyle(32, color: scheme.onSurface, letterSpacing: -1.2),
              ),
              const SizedBox(height: 14),
              Text(
                _message(widget.info, tr),
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 15, height: 1.6, color: scheme.onSurfaceVariant),
              ),
              if (endsAt != null) ...[
                const SizedBox(height: 16),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                  decoration: BoxDecoration(
                    color: scheme.surfaceContainerHighest,
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    Icon(Icons.schedule_rounded, size: 16, color: scheme.onSurfaceVariant),
                    const SizedBox(width: 8),
                    Text(
                      '${tr('Expected back by')} ${fmtDateTime(endsAt, lang: tr.lang)}',
                      style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: scheme.onSurface),
                    ),
                  ]),
                ),
              ],
              const SizedBox(height: 12),
              Text(
                tr('Anything already saved on your phone will be sent when FleetOps is back.'),
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 13, color: scheme.onSurfaceVariant),
              ),
              const SizedBox(height: 32),
              SizedBox(
                width: double.infinity,
                child: FilledButton.icon(
                  onPressed: _checking
                      ? null
                      : () async {
                          setState(() => _checking = true);
                          await widget.onCheck();
                          if (mounted) setState(() => _checking = false);
                        },
                  icon: _checking
                      ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                      : const Icon(Icons.refresh_rounded),
                  label: Text(_checking ? tr('Checking…') : tr('Check again')),
                ),
              ),
              if (widget.onSignOut != null) ...[
                const SizedBox(height: 8),
                SizedBox(
                  width: double.infinity,
                  child: OutlinedButton(onPressed: widget.onSignOut, child: Text(tr('Sign out'))),
                ),
              ],
              // Escape hatch: not signed in → allow admin staff to reach login.
              if (widget.onStaffLogin != null) ...[
                const SizedBox(height: 24),
                TextButton(
                  onPressed: widget.onStaffLogin,
                  child: Text(
                    tr('Staff sign in'),
                    style: TextStyle(fontSize: 13, color: scheme.onSurfaceVariant),
                  ),
                ),
              ],
            ]),
          ),
        ),
      ),
    );
  }
}
