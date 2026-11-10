import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';

/// GET /fleet/trips/:id/timeline — what one trip actually did, leg by leg.
final tripTimelineProvider = FutureProvider.autoDispose.family<Json, String>((ref, tripId) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/fleet/trips/$tripId/timeline'));
});

/// Where a trip's days went.
///
/// The trip overstay screen answers "is this journey late". This answers the
/// question that actually leads somewhere: late on WHICH leg. A truck that
/// cleared the run to the border on time and then sat at the crossing for a
/// week needs a call to the border agent, not to the driver.
///
/// Every status and duration shown here is computed by the backend, so the
/// phone, the web board and the alert can never disagree about whether a leg
/// has broken its allowance.
class TripTimelineScreen extends ConsumerWidget {
  const TripTimelineScreen({super.key, required this.tripId, this.tripNumber, this.highlightStage});

  final String tripId;
  final String? tripNumber;
  final String? highlightStage;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tripNumber == null ? tr('Trip timeline') : '${tr('Trip')} $tripNumber')),
      body: AsyncBody<Json>(
        value: ref.watch(tripTimelineProvider(tripId)),
        onRefresh: () => ref.refresh(tripTimelineProvider(tripId).future).then((_) {}),
        builder: (data) {
          final stages = data.list('stages');
          if (stages.isEmpty) {
            return EmptyView(
              icon: Iconsax.clock,
              title: tr('No legs to show'),
              subtitle: tr('This trip has no route, so its journey cannot be broken into legs.'),
            );
          }
          return ListView(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
            children: [
              _Summary(data: data),
              if (!data.flag('configured')) ...[
                const SizedBox(height: 12),
                _Notice(
                  tone: _Tone.info,
                  text: tr('No stage time frames are set for this route, so no leg can be measured. '
                      'A manager can set them on the route.'),
                ),
              ],
              if (data.str('worstStage') != null) ...[
                const SizedBox(height: 12),
                _Notice(
                  tone: _Tone.warning,
                  text: '${tr('Most of the delay is on')} '
                      '${_labelFor(stages, data.str('worstStage'))}.',
                ),
              ],
              const SizedBox(height: 16),
              for (var i = 0; i < stages.length; i++)
                _StageTile(
                  stage: stages[i],
                  isLast: i == stages.length - 1,
                  highlighted: stages[i].str('stage') == highlightStage,
                ),
            ],
          );
        },
      ),
    );
  }

  static String _labelFor(List<Json> stages, String? key) {
    for (final s in stages) {
      if (s.str('stage') == key) return s.str('label') ?? key ?? '';
    }
    return key ?? '';
  }
}

enum _Tone { info, warning, danger, ok, idle }

_Tone _toneOf(String? status) => switch (status) {
      'ON_TIME' => _Tone.ok,
      'IN_PROGRESS' => _Tone.info,
      'APPROACHING' => _Tone.warning,
      'BREACHED' || 'LATE' => _Tone.danger,
      _ => _Tone.idle,
    };

String _statusLabel(Tr tr, String? status) => switch (status) {
      'ON_TIME' => tr('On time'),
      'IN_PROGRESS' => tr('Running'),
      'APPROACHING' => tr('Approaching limit'),
      'BREACHED' => tr('Over the allowance'),
      'LATE' => tr('Finished late'),
      'NO_TARGET' => tr('No allowance set'),
      _ => tr('Not reached'),
    };

Color _colorFor(BuildContext context, _Tone tone) {
  final scheme = Theme.of(context).colorScheme;
  return switch (tone) {
    _Tone.ok => Colors.green.shade600,
    _Tone.info => scheme.primary,
    _Tone.warning => Colors.orange.shade700,
    _Tone.danger => scheme.error,
    _Tone.idle => Theme.of(context).dividerColor,
  };
}

String _days(Tr tr, double? value) {
  if (value == null) return '—';
  final rounded = value == value.roundToDouble() ? value.toStringAsFixed(0) : value.toStringAsFixed(1);
  return '$rounded ${value == 1 ? tr('day') : tr('days')}';
}

String _when(DateTime? at) {
  if (at == null) return '—';
  String two(int n) => n.toString().padLeft(2, '0');
  return '${two(at.day)}/${two(at.month)} ${two(at.hour)}:${two(at.minute)}';
}

class _Summary extends ConsumerWidget {
  const _Summary({required this.data});
  final Json data;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final variance = data.number('varianceDays');
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        _Pill(label: '${tr('Planned')} ${_days(tr, data.number('plannedTatDays'))}'),
        _Pill(label: '${tr('Actual')} ${_days(tr, data.number('actualTatDays'))}'),
        if (variance != null)
          _Pill(
            label: variance > 0
                ? '${_days(tr, variance)} ${tr('over plan')}'
                : variance < 0
                    ? '${_days(tr, variance.abs())} ${tr('under plan')}'
                    : tr('Exactly on plan'),
            tone: variance > 0 ? _Tone.danger : _Tone.ok,
            filled: true,
          ),
        if ((data.obj('fuel')?.number('totalLitres') ?? 0) > 0)
          _Pill(
            icon: Iconsax.gas_station,
            label: '${data.obj('fuel')!.number('totalLitres')!.toStringAsFixed(0)} L',
          ),
      ],
    );
  }
}

class _Pill extends StatelessWidget {
  const _Pill({required this.label, this.tone = _Tone.idle, this.filled = false, this.icon});
  final String label;
  final _Tone tone;
  final bool filled;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final color = tone == _Tone.idle ? Theme.of(context).colorScheme.onSurfaceVariant : _colorFor(context, tone);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: filled ? color.withValues(alpha: 0.12) : Colors.transparent,
        border: Border.all(color: color.withValues(alpha: filled ? 0.4 : 0.3)),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[Icon(icon, size: 14, color: color), const SizedBox(width: 5)],
          Text(label, style: TextStyle(fontWeight: FontWeight.w700, fontSize: 12, color: color)),
        ],
      ),
    );
  }
}

class _Notice extends StatelessWidget {
  const _Notice({required this.tone, required this.text});
  final _Tone tone;
  final String text;

  @override
  Widget build(BuildContext context) {
    final color = _colorFor(context, tone);
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: color.withValues(alpha: 0.25)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(tone == _Tone.info ? Iconsax.info_circle : Iconsax.warning_2, size: 18, color: color),
          const SizedBox(width: 10),
          Expanded(child: Text(text, style: const TextStyle(fontSize: 13, height: 1.35))),
        ],
      ),
    );
  }
}

/// One leg, drawn against a rail so the journey reads top to bottom.
class _StageTile extends ConsumerWidget {
  const _StageTile({required this.stage, required this.isLast, required this.highlighted});
  final Json stage;
  final bool isLast;
  final bool highlighted;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final status = stage.str('status');
    final tone = _toneOf(status);
    final color = _colorFor(context, tone);
    final started = stage.date('startedAt');
    final ended = stage.date('endedAt');
    final target = stage.number('targetDays');
    final actual = stage.number('actualDays');
    final over = stage.number('overDays') ?? 0;
    final refuels = stage.list('refuels');

    return Container(
      decoration: highlighted
          ? BoxDecoration(color: color.withValues(alpha: 0.06), borderRadius: BorderRadius.circular(12))
          : null,
      padding: highlighted ? const EdgeInsets.all(8) : EdgeInsets.zero,
      child: IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // The rail: filled once the leg has begun, hollow while it is ahead.
            Column(
              children: [
                Container(
                  width: 13,
                  height: 13,
                  margin: const EdgeInsets.only(top: 3),
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: started == null ? Colors.transparent : color,
                    border: Border.all(color: color, width: 2),
                  ),
                ),
                if (!isLast)
                  Expanded(
                    child: Container(
                      width: 2,
                      margin: const EdgeInsets.symmetric(vertical: 4),
                      color: Theme.of(context).dividerColor,
                    ),
                  ),
              ],
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Padding(
                padding: EdgeInsets.only(bottom: isLast ? 0 : 18),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(stage.str('label') ?? '', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
                        _Pill(label: _statusLabel(tr, status), tone: tone, filled: tone != _Tone.idle),
                        if (over > 0) _Pill(label: '+${_days(tr, over)} ${tr('over')}', tone: _Tone.danger),
                        if (refuels.isNotEmpty)
                          _Pill(
                            icon: Iconsax.gas_station,
                            label: '${refuels.length} · ${(stage.number('refuelLitres') ?? 0).toStringAsFixed(0)} L',
                          ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      target != null
                          ? '${tr('Allowed')} ${_days(tr, target)} · ${tr('took')} ${_days(tr, actual)}'
                          : '${tr('No allowance set')} · ${tr('took')} ${_days(tr, actual)}',
                      style: TextStyle(fontSize: 12.5, color: Theme.of(context).colorScheme.onSurfaceVariant),
                    ),
                    Text(
                      '${_when(started)} → ${ended != null ? _when(ended) : (started != null ? tr('still running') : tr('not reached'))}',
                      style: TextStyle(fontSize: 11.5, color: Theme.of(context).disabledColor),
                    ),
                    if (stage.str('dataIssue') != null) ...[
                      const SizedBox(height: 6),
                      _Notice(tone: _Tone.warning, text: stage.str('dataIssue')!),
                    ],
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
