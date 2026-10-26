import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/format.dart';
import '../core/i18n.dart';
import '../core/session.dart';
import '../core/sync.dart';
import '../core/theme.dart';

/// Wraps the whole app. While the server is in maintenance mode, everyone
/// signed in except Super Admin sees the maintenance screen; before a
/// scheduled window, everyone sees a banner announcing it.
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
    if (state == AppLifecycleState.resumed) unawaited(ref.read(sessionProvider).api.checkMaintenance());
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
        final blocked = active && signedIn && session.role != 'SUPER_ADMIN';

        // Back from maintenance: send whatever was queued on the phone meanwhile.
        if (_wasBlocked && !blocked) {
          scheduleMicrotask(() => unawaited(ref.read(syncProvider).sync()));
        }
        _wasBlocked = blocked;
        if (blocked) return _MaintenanceScreen(info: m!, onCheck: session.api.checkMaintenance, onSignOut: session.logout);

        final startsAt = m?['startsAt'] as String?;
        String? banner;
        if (active) {
          banner = signedIn ? tr('Maintenance mode is on. Only Super Admins can use FleetOps.') : '${tr('FleetOps is under maintenance')}. ${_message(m!, tr)}';
        } else if (m?['upcoming'] == true && startsAt != null && startsAt != _dismissedStart) {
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
  const _MaintenanceScreen({required this.info, required this.onCheck, required this.onSignOut});
  final Map<String, dynamic> info;
  final Future<void> Function() onCheck;
  final Future<void> Function() onSignOut;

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
            padding: const EdgeInsets.all(24),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Container(
                width: 96,
                height: 96,
                decoration: BoxDecoration(color: brand.card, borderRadius: BorderRadius.circular(30)),
                child: Icon(Icons.construction_rounded, size: 48, color: brand.onCard),
              ),
              const SizedBox(height: 24),
              Text(tr("We'll be back soon"), textAlign: TextAlign.center, style: headingStyle(30, color: scheme.onSurface, letterSpacing: -1)),
              const SizedBox(height: 12),
              Text(_message(widget.info, tr), textAlign: TextAlign.center, style: TextStyle(fontSize: 15, height: 1.5, color: scheme.onSurfaceVariant)),
              if (endsAt != null) ...[
                const SizedBox(height: 12),
                Text('${tr('Expected back by')} ${fmtDateTime(endsAt, lang: tr.lang)}',
                    textAlign: TextAlign.center, style: TextStyle(fontWeight: FontWeight.w800, color: scheme.onSurface)),
              ],
              const SizedBox(height: 8),
              Text(tr('Anything already saved on your phone will be sent when FleetOps is back.'),
                  textAlign: TextAlign.center, style: TextStyle(fontSize: 13, color: scheme.onSurfaceVariant)),
              const SizedBox(height: 28),
              FilledButton.icon(
                onPressed: _checking
                    ? null
                    : () async {
                        setState(() => _checking = true);
                        await widget.onCheck();
                        if (mounted) setState(() => _checking = false);
                      },
                icon: const Icon(Icons.refresh_rounded),
                label: Text(tr('Check again')),
              ),
              const SizedBox(height: 8),
              TextButton(onPressed: widget.onSignOut, child: Text(tr('Sign out'))),
            ]),
          ),
        ),
      ),
    );
  }
}
