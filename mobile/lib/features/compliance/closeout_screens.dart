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
import 'compliance_data.dart';

enum _Filter { mine, open, closed, all }

/// Trip closeouts: after a trip, the driver, tracking, TC, SHEQ and
/// management each sign off its safety record before it is closed.
class CloseoutListScreen extends ConsumerStatefulWidget {
  const CloseoutListScreen({super.key});

  @override
  ConsumerState<CloseoutListScreen> createState() => _CloseoutListScreenState();
}

class _CloseoutListScreenState extends ConsumerState<CloseoutListScreen> {
  _Filter _filter = _Filter.mine;

  /// Same rule as the server, from the user's own permissions.
  bool _awaitsMe(Json row, Session s) => canSignStage(row.str('status'), {
        'isDriver': s.isDriver,
        'tracking': s.can('fleet.tracking.verify'),
        'review': s.can('fleet.compliance.review'),
        'close': s.can('fleet.compliance.close'),
      }, s);

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final showKpis = !session.isDriver && session.canAny(['fleet.compliance.view', 'fleet.compliance.review', 'fleet.dashboard.view']);
    final dash = showKpis ? ref.watch(closeoutDashboardProvider).value : null;

    return Scaffold(
      appBar: AppBar(title: Text(tr('Trip closeouts'))),
      body: AsyncBody<List<Json>>(
        value: ref.watch(closeoutsProvider('')),
        skeletonHeader: false,
        onRefresh: () {
          ref.invalidate(closeoutDashboardProvider);
          return ref.refresh(closeoutsProvider('').future).then((_) {});
        },
        builder: (all) {
          bool match(Json r, _Filter f) => switch (f) {
                _Filter.mine => _awaitsMe(r, session),
                _Filter.open => r.str('status') != 'CLOSED',
                _Filter.closed => r.str('status') == 'CLOSED',
                _Filter.all => true,
              };
          final counts = {for (final f in _Filter.values) f: all.where((r) => match(r, f)).length};
          final rows = all.where((r) => match(r, _filter)).toList();
          final k = dash?.obj('kpis');
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            if (k != null) ...[
              KpiGrid(columns: 2, height: 104, children: [
                KpiTile(label: tr('Awaiting review'), value: k.number('awaitingReview'), icon: Iconsax.clock, color: Accents.amber, compact: true),
                KpiTile(label: tr('High risk (score < 60)'), value: k.number('highRisk'), icon: Iconsax.danger, color: Accents.red, compact: true),
                KpiTile(label: tr('Violations'), value: k.number('totalViolations'), icon: Iconsax.speedometer, color: Accents.violet, compact: true),
                KpiTile(label: tr('Closed'), value: k.number('closed'), icon: Iconsax.tick_circle, color: Accents.green, compact: true),
              ]),
              const SizedBox(height: 12),
            ],
            FilterPills<_Filter>(
              options: _Filter.values,
              value: _filter,
              counts: counts,
              label: (f) => tr(switch (f) { _Filter.mine => 'Awaiting me', _Filter.open => 'Open', _Filter.closed => 'Closed', _Filter.all => 'All' }),
              onChanged: (f) => setState(() => _filter = f),
            ),
            const SizedBox(height: 12),
            if (rows.isEmpty) EmptyView(title: _filter == _Filter.mine ? tr('Nothing waiting for your sign-off') : tr('No closeouts here'), icon: Iconsax.flag),
            for (final r in rows.take(150)) Padding(padding: const EdgeInsets.only(bottom: 10), child: CloseoutCard(row: r).animateIn(i++)),
          ]);
        },
      ),
    );
  }
}

Color _scoreColor(num? score) => score == null ? Accents.slate : score >= 80 ? Accents.green : score >= 60 ? Accents.amber : Accents.red;

String _stageLabel(String? status, Tr tr) {
  for (final (s, _, label) in closeoutStages) {
    if (s == status) return tr(label);
  }
  return tr.code(status);
}

class CloseoutCard extends ConsumerWidget {
  const CloseoutCard({super.key, required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final trip = row.obj('trip') ?? const {};
    final score = row.number('safetyScore');
    return TileCard(
      icon: Iconsax.flag,
      iconColor: complianceColor(context, row.str('status')),
      title: [trip.str('number'), row.str('vehicleReg') == null ? null : PlateChip.format(row.str('vehicleReg')!)].whereType<String>().join(' · '),
      subtitle: [row.str('driverName'), [trip.str('origin'), trip.str('destination')].whereType<String>().join(' → ')].whereType<String>().where((s) => s.isNotEmpty).join(' · '),
      trailing: const Icon(Iconsax.arrow_right_3, size: 18),
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => CloseoutDetailScreen(id: row.str('id')!))),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        Tag(_stageLabel(row.str('status'), tr), color: complianceColor(context, row.str('status')), icon: Iconsax.status),
        Tag('${tr('Score')} ${score?.round() ?? '—'}', color: _scoreColor(score), icon: Iconsax.shield_tick),
        if ((row.number('totalViolations') ?? 0) > 0) Tag('${row.number('totalViolations')!.round()} ${tr('violations')}', color: Accents.red, icon: Iconsax.danger),
        if (row.number('maxSpeedKph') != null) Tag('${row.number('maxSpeedKph')!.round()} km/h', color: Accents.slate, icon: Iconsax.speedometer),
      ]),
    );
  }
}

class CloseoutDetailScreen extends ConsumerWidget {
  const CloseoutDetailScreen({super.key, required this.id});
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);

    Future<void> changed() async {
      ref.invalidate(closeoutDetailProvider(id));
      ref.invalidate(closeoutsProvider(''));
      ref.invalidate(closeoutDashboardProvider);
    }

    Future<void> run(Future<void> Function() action, String done) async {
      try {
        await action();
        if (context.mounted) showMessage(context, done);
        await changed();
      } catch (e) {
        if (context.mounted) showMessage(context, e.toString(), error: true);
      }
    }

    return Scaffold(
      appBar: AppBar(title: Text(tr('Trip closeout'))),
      body: AsyncBody<Json>(
        value: ref.watch(closeoutDetailProvider(id)),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(closeoutDetailProvider(id).future).then((_) {}),
        builder: (c) {
          final api = ref.read(apiProvider);
          final trip = c.obj('trip') ?? const {};
          final perms = c.obj('permissions') ?? const {};
          final status = c.str('status');
          final closed = status == 'CLOSED';
          final signOffs = c.list('signOffs');
          final violations = c.list('violations');
          final canSign = canSignStage(status, perms, session);
          final stage = closeoutStages.where((s) => s.$1 == status).firstOrNull;
          final score = c.number('safetyScore');
          final lastReturn = signOffs.where((s) => s.str('decision') == 'RETURNED').lastOrNull;
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            HeroHeader(
              subtitle: [trip.str('origin'), trip.str('destination')].whereType<String>().join(' → '),
              title: trip.str('number') ?? tr('Trip'),
              trailing: Column(mainAxisSize: MainAxisSize.min, children: [
                Text('${score?.round() ?? '—'}', style: TextStyle(color: _scoreColor(score), fontSize: 30, fontWeight: FontWeight.w900)),
                Text(tr('safety score'), style: const TextStyle(color: Colors.white70, fontSize: 11)),
              ]),
              bottom: Wrap(spacing: 8, runSpacing: 8, children: [
                if (c.obj('vehicle')?.str('registrationNumber') case final reg?) HeroStat(icon: Iconsax.truck, text: PlateChip.format(reg)),
                if (c.obj('driver')?.str('displayName') case final name?) HeroStat(icon: Iconsax.user, text: name),
                HeroStat(icon: Iconsax.danger, text: '${c.number('totalViolations')?.round() ?? 0} ${tr('violations')}'),
                if (c.number('maxSpeedKph') != null) HeroStat(icon: Iconsax.speedometer, text: '${tr('max')} ${c.number('maxSpeedKph')!.round()} km/h'),
                if (c.number('distanceKm') != null) HeroStat(icon: Iconsax.routing, text: '${fmtNum(c.number('distanceKm'), decimals: 0)} km'),
              ]),
            ),
            const SizedBox(height: 12),
            if (status == 'RETURNED_FOR_CORRECTION')
              AlertStrip(tone: AlertTone.error, message: '${tr('Returned for correction')}${lastReturn?.str('comment') != null ? ': ${lastReturn!.str('comment')}' : ''}'),
            if (c.str('reopenReason') != null && !closed) AlertStrip(tone: AlertTone.warning, message: '${tr('Reopened')}: ${c.str('reopenReason')}'),
            if (c.str('podStatus') != 'RECEIVED' && c.obj('offloading')?.str('podKey') == null && status == 'AWAITING_MANAGEMENT')
              AlertStrip(tone: AlertTone.warning, message: tr('Proof of delivery is not captured yet — management cannot close this trip.')),
            SectionHeader(tr('Sign-offs')),
            SectionCard(
              child: Column(children: [
                for (final (st, key, label) in closeoutStages) _StageRow(stage: key, label: tr(label), current: st == status, signOff: signOffs.where((s) => s.str('stage') == key && s.str('decision') != 'RETURNED').lastOrNull),
                _StageRow(stage: 'CLOSED', label: tr('Closed'), current: closed, signOff: closed ? {'createdAt': c['closedAt']} : null),
              ]),
            ).animateIn(i++),
            if (canSign && stage != null) ...[
              const SizedBox(height: 12),
              Row(children: [
                if (stage.$2 != 'DRIVER')
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () async {
                        final reason = await askText(context, title: tr('Why return it?'), confirm: tr('Return'));
                        if (reason != null && reason.trim().length >= 3) await run(() => signOffCloseout(api, id, returning: true, comment: reason.trim()), tr('Returned for correction'));
                      },
                      icon: const Icon(Iconsax.undo, size: 18),
                      label: Text(tr('Return')),
                    ),
                  ),
                if (stage.$2 != 'DRIVER') const SizedBox(width: 8),
                Expanded(
                  flex: 2,
                  child: GradientButton(
                    label: stage.$2 == 'MANAGEMENT' ? tr('Approve & close') : stage.$2 == 'DRIVER' ? tr('Confirm my trip') : tr('Sign off'),
                    colors: const [Accents.green],
                    onPressed: () async {
                      final comment = await askText(context, title: tr('Comment (optional)'), confirm: tr('Sign off'));
                      if (comment == null) return;
                      await run(() => signOffCloseout(api, id, returning: false, comment: comment.trim().isEmpty ? null : comment.trim()), tr('Signed off'));
                    },
                  ),
                ),
              ]).animateIn(i++),
            ],
            if (closed && perms.flag('reopen')) ...[
              const SizedBox(height: 12),
              OutlinedButton.icon(
                onPressed: () async {
                  final reason = await askText(context, title: tr('Why reopen it?'), confirm: tr('Reopen'));
                  if (reason != null && reason.trim().length >= 3) await run(() => reopenCloseout(api, id, reason.trim()), tr('Closeout reopened'));
                },
                icon: const Icon(Iconsax.refresh, size: 18),
                label: Text(tr('Reopen')),
              ),
            ],
            SectionHeader(tr('Violations'), count: violations.length),
            if (violations.isEmpty) EmptyView(title: tr('No violations recorded'), icon: Iconsax.shield_tick),
            for (final v in violations)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: _ViolationCard(v: v, editable: !closed, perms: perms, status: status, onSave: (changes) => run(() => updateViolation(api, v.str('id')!, changes), tr('Saved'))).animateIn(i++),
              ),
            SectionHeader(tr('Trip record')),
            InfoGrid(children: [
              InfoTile(label: tr('Departed'), value: fmtDateTime(trip.date('actualDeparture'), lang: tr.lang), icon: Iconsax.export_1),
              InfoTile(label: tr('Arrived'), value: fmtDateTime(trip.date('actualArrival'), lang: tr.lang), icon: Iconsax.import_1),
              InfoTile(label: tr('Proof of delivery'), value: tr.code(c.str('podStatus')), icon: Iconsax.document_text),
              InfoTile(label: tr('Road patrol checks'), value: '${c.list('roadPatrol').length}', icon: Iconsax.radar_2),
              InfoTile(label: tr('Logbook entries'), value: '${c.list('logbook').length}', icon: Iconsax.book),
              InfoTile(label: tr('Workshop jobs'), value: '${c.list('workshopJobs').length}', icon: Iconsax.setting_2),
            ]),
          ]);
        },
      ),
    );
  }
}

class _StageRow extends ConsumerWidget {
  const _StageRow({required this.stage, required this.label, required this.current, this.signOff});
  final String stage;
  final String label;
  final bool current;
  final Json? signOff;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final done = signOff != null;
    final color = done ? Accents.green : current ? Accents.amber : Accents.slate;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Icon(done ? Iconsax.tick_circle : current ? Iconsax.timer_1 : Iconsax.record, color: color, size: 22),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(label, style: TextStyle(fontWeight: current ? FontWeight.w900 : FontWeight.w700)),
            if (done)
              Text(
                [tr.code(signOff!.str('role')), fmtDateTime(signOff!.date('createdAt'), lang: tr.lang), signOff!.str('comment')].whereType<String>().where((s) => s != '—').join(' · '),
                style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant),
              )
            else if (current)
              Text(tr('Waiting'), style: TextStyle(fontSize: 12, color: color, fontWeight: FontWeight.w700)),
          ]),
        ),
      ]),
    );
  }
}

class _ViolationCard extends ConsumerWidget {
  const _ViolationCard({required this.v, required this.editable, required this.perms, required this.status, required this.onSave});
  final Json v;
  final bool editable;
  final Json perms;
  final String? status;
  final Future<void> Function(Map<String, dynamic> changes) onSave;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = v.number('recordedValue');
    final limit = v.number('allowedLimit');
    final notes = [
      (tr('Driver'), v.str('driverExplanation')),
      (tr('Tracking'), v.str('trackingOfficerComment')),
      (tr('TC'), v.str('tcComment')),
      (tr('SHEQ'), v.str('sheqAction')),
    ].where((n) => n.$2 != null);
    final reviewer = perms.flag('review') || perms.flag('close');
    final canRespond = editable && (perms.flag('isDriver') || perms.flag('tracking') || reviewer);
    return TileCard(
      icon: Iconsax.danger,
      iconColor: Accents.red,
      title: tr.code(v.str('type')),
      subtitle: [
        fmtDateTime(v.date('recordedAt'), lang: tr.lang),
        if (value != null) '${fmtNum(value, decimals: 0)}${limit != null ? ' / ${fmtNum(limit, decimals: 0)}' : ''}',
        v.str('location'),
      ].whereType<String>().join(' · '),
      trailing: StatusChip(v.str('status')),
      footer: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        for (final (who, text) in notes)
          Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: Text.rich(TextSpan(children: [TextSpan(text: '$who: ', style: const TextStyle(fontWeight: FontWeight.w800)), TextSpan(text: text)])),
          ),
        if (canRespond)
          Align(
            alignment: Alignment.centerRight,
            child: TextButton.icon(
              onPressed: () async {
                final changes = await _respondSheet(context, ref, perms: perms, status: status, v: v);
                if (changes != null && changes.isNotEmpty) await onSave(changes);
              },
              icon: const Icon(Iconsax.message_edit, size: 18),
              label: Text(perms.flag('isDriver') ? tr('Explain') : tr('Respond')),
            ),
          ),
      ]),
    );
  }
}

/// The field each role may fill on a violation (server: updateViolation).
Future<Map<String, dynamic>?> _respondSheet(BuildContext context, WidgetRef ref, {required Json perms, required String? status, required Json v}) {
  final tr = ref.read(trProvider);
  final isDriver = perms.flag('isDriver');
  final tracking = perms.flag('tracking') && !isDriver;
  // Reviewers write the TC comment, or the SHEQ action once it reaches SHEQ.
  final field = isDriver ? 'driverExplanation' : tracking ? 'trackingOfficerComment' : status == 'AWAITING_SHEQ' ? 'sheqAction' : 'tcComment';
  final statuses = isDriver ? const <String>[] : tracking ? const ['VERIFIED', 'DISMISSED'] : const ['EXPLAINED', 'ACTIONED', 'DISMISSED'];
  final text = TextEditingController(text: v.str(field));
  String? newStatus;
  return showActionSheet<Map<String, dynamic>>(
    context,
    title: tr.code(v.str('type')),
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setState) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        TextField(
          controller: text,
          maxLines: 4,
          decoration: InputDecoration(labelText: tr(switch (field) {
            'driverExplanation' => 'Your explanation',
            'trackingOfficerComment' => 'Tracking comment',
            'sheqAction' => 'SHEQ action taken',
            _ => 'TC comment',
          })),
        ),
        if (statuses.isNotEmpty) ...[
          const SizedBox(height: 12),
          ChoicePills<String>(options: statuses, value: newStatus, label: (s) => tr.code(s), onChanged: (s) => setState(() => newStatus = s)),
        ],
        const SizedBox(height: 16),
        GradientButton(
          label: tr('Save'),
          onPressed: () => Navigator.of(ctx).pop({
            if (text.text.trim().isNotEmpty) field: text.text.trim(),
            'status': ?newStatus,
          }),
        ),
      ]),
    ),
  );
}
