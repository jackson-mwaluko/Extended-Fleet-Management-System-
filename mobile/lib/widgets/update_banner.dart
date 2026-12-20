import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/app_update.dart';
import '../core/i18n.dart';
import '../core/theme.dart';

/// Shows a banner above the app while a newer version is on offer, downloading
/// or waiting for the installer. It never blocks the app: a driver mid-trip can
/// leave it for later.
class UpdateBanner extends ConsumerWidget {
  const UpdateBanner({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final updater = ref.watch(appUpdaterProvider);
    final tr = ref.watch(trProvider);
    return ValueListenableBuilder<AppUpdateState>(
      valueListenable: updater,
      builder: (context, state, _) {
        if (state.stage == UpdateStage.none) return child;
        return Column(children: [
          _Bar(state: state, updater: updater, tr: tr),
          Expanded(child: MediaQuery.removePadding(context: context, removeTop: true, child: child)),
        ]);
      },
    );
  }
}

class _Bar extends StatelessWidget {
  const _Bar({required this.state, required this.updater, required this.tr});
  final AppUpdateState state;
  final AppUpdater updater;
  final Tr tr;

  @override
  Widget build(BuildContext context) {
    const fg = AppTheme.ink;
    final version = state.version == null ? '' : ' (${state.version})';
    final (String text, List<Widget> actions) = switch (state.stage) {
      UpdateStage.available => (
          '${tr('A new version of FleetOps is ready')}$version',
          [_button(tr('Later'), updater.later), _button(tr('Update'), updater.update, filled: true)],
        ),
      UpdateStage.downloading => (
          '${tr('Downloading the update')}${state.progress == null ? '…' : ' ${(state.progress! * 100).round()}%'}',
          const <Widget>[],
        ),
      UpdateStage.needsPermission => (
          tr('Allow FleetOps to install apps, then come back here'),
          [_button(tr('Open settings'), updater.install, filled: true)],
        ),
      UpdateStage.installing => (
          tr('Tap Install on the screen that opened'),
          [_button(tr('Later'), updater.later), _button(tr('Install'), updater.install, filled: true)],
        ),
      UpdateStage.failed => (
          tr('The update could not be downloaded'),
          [_button(tr('Later'), updater.later), _button(tr('Try again'), updater.update, filled: true)],
        ),
      UpdateStage.none => ('', const <Widget>[]),
    };
    return Material(
      color: const Color(0xFFDCFCE7),
      child: SafeArea(
        bottom: false,
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 6, 8, 6),
            child: Row(children: [
              const Icon(Icons.system_update_rounded, size: 20, color: fg),
              const SizedBox(width: 10),
              Expanded(child: Text(text, style: const TextStyle(color: fg, fontSize: 13, fontWeight: FontWeight.w600, height: 1.3))),
              ...actions,
            ]),
          ),
          if (state.stage == UpdateStage.downloading)
            LinearProgressIndicator(value: state.progress, minHeight: 3, color: const Color(0xFF15803D), backgroundColor: const Color(0xFFBBF7D0)),
        ]),
      ),
    );
  }

  Widget _button(String label, VoidCallback onPressed, {bool filled = false}) => Padding(
        padding: const EdgeInsets.only(left: 4),
        child: filled
            ? FilledButton(
                onPressed: onPressed,
                style: FilledButton.styleFrom(
                  backgroundColor: const Color(0xFF15803D),
                  foregroundColor: Colors.white,
                  visualDensity: VisualDensity.compact,
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                ),
                child: Text(label),
              )
            : TextButton(
                onPressed: onPressed,
                style: TextButton.styleFrom(foregroundColor: AppTheme.ink, visualDensity: VisualDensity.compact),
                child: Text(label),
              ),
      );
}
