import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import 'ops_data.dart';
import 'trip_timeline_screen.dart';
import 'trips_screens.dart';

/// Live trips measured against their route's day limit: who is over, who is
/// close, and the drivers' explanations waiting for a decision.
class OverstayScreen extends ConsumerStatefulWidget {
  const OverstayScreen({super.key, this.initialFilter = 'OVER'});
  final String initialFilter;

  @override
  ConsumerState<OverstayScreen> createState() => _OverstayScreenState();
}

class _OverstayScreenState extends ConsumerState<OverstayScreen> {
  late String _filter = widget.initialFilter;

  static bool _match(Json r, String f) {
    final o = r.obj('overstay') ?? const {};
    final status = o.str('status');
    return switch (f) {
      'OVER' => status == 'OVERSTAY' || status == 'CRITICAL_OVERSTAY',
      'WARNING' => status == 'WARNING',
      'REVIEW' => o.str('explanation') != null && (o.str('reviewStatus') == null || o.str('reviewStatus') == 'PENDING_REVIEW'),
      'ON_TRACK' => status == 'ON_TRACK',
      _ => true,
    };
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final canReview = ref.watch(sessionProvider).canAny(['fleet.trip.manage', 'fleet.route.overstay.manage']);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Trip overstay'))),
      body: AsyncBody<List<Json>>(
        value: ref.watch(activeOverstayProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(activeOverstayProvider.future).then((_) {}),
        builder: (all) {
          const filters = ['OVER', 'WARNING', 'REVIEW', 'ON_TRACK', 'ALL'];
          final counts = {for (final f in filters) f: all.where((r) => _match(r, f)).length};
          final rows = all.where((r) => _match(r, _filter)).toList();
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            KpiGrid(columns: 3, height: 96, children: [
              KpiTile(label: tr('Over limit'), value: counts['OVER'], icon: Iconsax.danger, color: Accents.red, compact: true, onTap: () => setState(() => _filter = 'OVER')),
              KpiTile(label: tr('Approaching'), value: counts['WARNING'], icon: Iconsax.timer_1, color: Accents.amber, compact: true, onTap: () => setState(() => _filter = 'WARNING')),
              KpiTile(label: tr('To review'), value: counts['REVIEW'], icon: Iconsax.message_question, color: Accents.violet, compact: true, onTap: () => setState(() => _filter = 'REVIEW')),
            ]),
            const SizedBox(height: 12),
            FilterPills<String>(
              options: filters,
              value: _filter,
              counts: counts,
              label: (f) => tr(switch (f) { 'OVER' => 'Over limit', 'WARNING' => 'Approaching', 'REVIEW' => 'To review', 'ON_TRACK' => 'On track', _ => 'All' }),
              onChanged: (f) => setState(() => _filter = f),
            ),
            const SizedBox(height: 12),
            if (rows.isEmpty) EmptyView(title: tr('Nothing here'), icon: Iconsax.tick_circle),
            for (final r in rows) Padding(padding: const EdgeInsets.only(bottom: 10), child: _OverstayCard(row: r, canReview: canReview).animateIn(i++)),
          ]);
        },
      ),
    );
  }
}

class _OverstayCard extends ConsumerWidget {
  const _OverstayCard({required this.row, required this.canReview});
  final Json row;
  final bool canReview;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final o = row.obj('overstay') ?? const {};
    final status = o.str('status');
    final color = switch (status) { 'OVERSTAY' || 'CRITICAL_OVERSTAY' => Accents.red, 'WARNING' => Accents.amber, _ => Accents.green };
    final elapsed = o.number('daysElapsed') ?? 0;
    final limit = o.number('overstayDays') ?? 1;
    final pending = o.str('explanation') != null && (o.str('reviewStatus') == null || o.str('reviewStatus') == 'PENDING_REVIEW');
    final driver = row.obj('driver');

    Future<void> review(bool accept) async {
      String? note;
      if (!accept) {
        note = await askText(context, title: tr('What should the driver clarify?'), confirm: tr('Return'));
        if (note == null || note.trim().length < 3) return;
      }
      try {
        await ref.read(apiProvider).post('/fleet/trips/${row.str('id')}/overstay-review', {'action': accept ? 'ACCEPT' : 'RETURN', 'note': note});
        if (context.mounted) showMessage(context, accept ? tr('Explanation accepted') : tr('Returned to the driver'));
        ref.invalidate(activeOverstayProvider);
        ref.invalidate(approvalsProvider);
      } catch (e) {
        if (context.mounted) showMessage(context, e.toString(), error: true);
      }
    }

    return TileCard(
      icon: Iconsax.timer_1,
      iconColor: color,
      title: [row.str('number'), row.obj('vehicle')?.str('registrationNumber') == null ? null : PlateChip.format(row.obj('vehicle')!.str('registrationNumber')!)].whereType<String>().join(' · '),
      subtitle: [row.str('routeName'), driver?.str('operationalName') ?? driver?.str('externalName')].whereType<String>().join(' · '),
      trailing: StatusChip(status),
      onTap: row.str('id') == null ? null : () => openTrip(context, row.str('id')!),
      footer: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Expanded(
            child: ClipRRect(
              borderRadius: BorderRadius.circular(6),
              child: LinearProgressIndicator(value: (elapsed / (limit == 0 ? 1 : limit)).clamp(0, 1).toDouble(), minHeight: 8, color: color, backgroundColor: color.withValues(alpha: .12)),
            ),
          ),
          const SizedBox(width: 10),
          Text('${elapsed.round()}/${limit.round()} ${tr('days')}', style: const TextStyle(fontWeight: FontWeight.w800)),
        ]),
        const SizedBox(height: 6),
        // The bar above says the journey is late; this says WHICH leg lost the
        // days, which is the part somebody can act on.
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            onPressed: row.str('id') == null
                ? null
                : () => Navigator.of(context).push(MaterialPageRoute(
                      builder: (_) => TripTimelineScreen(tripId: row.str('id')!, tripNumber: row.str('number')),
                    )),
            icon: const Icon(Iconsax.clock, size: 16),
            label: Text(tr('Where did the days go?')),
            style: TextButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 8), visualDensity: VisualDensity.compact),
          ),
        ),
        Wrap(spacing: 6, runSpacing: 6, children: [
          if ((o.number('daysOverstay') ?? 0) > 0) Tag('+${o.number('daysOverstay')!.round()} ${tr('days over')}', color: Accents.red),
          if ((o.number('daysRemaining') ?? 0) > 0 && (o.number('daysOverstay') ?? 0) == 0) Tag('${o.number('daysRemaining')!.round()} ${tr('days left')}', color: Accents.slate),
          if (o.date('overstayDeadline') != null) Tag('${tr('Limit')} ${fmtDateTime(o.date('overstayDeadline'), lang: tr.lang)}', color: Accents.slate, icon: Iconsax.calendar_1),
          if (o.str('reviewStatus') != null) Tag(tr.code(o.str('reviewStatus')), color: statusColor(context, o.str('reviewStatus'))),
        ]),
        if (o.str('explanation') != null) ...[
          const SizedBox(height: 8),
          Text.rich(TextSpan(children: [
            TextSpan(text: '${tr('Driver')}: ', style: const TextStyle(fontWeight: FontWeight.w800)),
            if (o.str('reason') != null) TextSpan(text: '${tr.code(o.str('reason'))} — '),
            TextSpan(text: o.str('explanation')),
          ])),
        ],
        if (pending && canReview) ...[
          const SizedBox(height: 10),
          Row(children: [
            Expanded(child: OutlinedButton(onPressed: () => review(false), child: Text(tr('Return')))),
            const SizedBox(width: 8),
            Expanded(child: FilledButton(onPressed: () => review(true), child: Text(tr('Accept')))),
          ]),
        ],
      ]),
    );
  }
}
