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
import 'sheq_data.dart';
import 'sheq_widgets.dart';

Color ratingColor(String? rating) => switch (rating) {
      'LOW' => Accents.green,
      'MEDIUM' => Accents.amber,
      'HIGH' || 'EXTREME' => Accents.red,
      _ => Accents.slate,
    };

/// Same bands as riskRating() in services/sheq/risk.service.js for a 5×5 matrix.
String _bandFor(int score) => score <= 6 ? 'LOW' : (score <= 12 ? 'MEDIUM' : (score <= 18 ? 'HIGH' : 'EXTREME'));

/// Hazards & risk: heat map, risk assessments, the hazard register and JSAs.
class RiskScreen extends ConsumerStatefulWidget {
  const RiskScreen({super.key});

  @override
  ConsumerState<RiskScreen> createState() => _RiskScreenState();
}

class _RiskScreenState extends ConsumerState<RiskScreen> {
  String _view = 'MAP';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final views = {'MAP': tr('Heat map'), 'RISKS': tr('Assessments'), 'HAZARDS': tr('Hazards'), 'JSA': 'JSA'};
    final pills = FilterPills<String>(options: views.keys.toList(), value: _view, label: (k) => views[k]!, onChanged: (k) => setState(() => _view = k));
    return Scaffold(
      appBar: AppBar(title: Text(tr('Hazards & risk'))),
      body: switch (_view) {
        'MAP' => _HeatMapView(header: pills),
        'RISKS' => _ListView(header: pills, provider: riskAssessmentsProvider, card: (r) => _AssessmentCard(row: r), icon: Iconsax.chart_square),
        'HAZARDS' => _ListView(header: pills, provider: hazardsProvider, card: (r) => _HazardCard(row: r), icon: Iconsax.danger),
        _ => _ListView(header: pills, provider: jsaProvider, card: (r) => _JsaCard(row: r), icon: Iconsax.task),
      },
    );
  }
}

class _ListView extends ConsumerWidget {
  const _ListView({required this.header, required this.provider, required this.card, required this.icon});
  final Widget header;
  final FutureProvider<List<Json>> provider;
  final Widget Function(Json row) card;
  final IconData icon;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return AsyncBody<List<Json>>(
      value: ref.watch(provider),
      skeletonHeader: false,
      onRefresh: () => ref.refresh(provider.future).then((_) {}),
      builder: (rows) => ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
        header,
        const SizedBox(height: 14),
        if (rows.isEmpty) EmptyView(title: tr('Nothing here'), icon: icon),
        for (var i = 0; i < rows.length; i++) Padding(padding: const EdgeInsets.only(bottom: 8), child: card(rows[i]).animateIn(i)),
      ]),
    );
  }
}

class _HeatMapView extends ConsumerWidget {
  const _HeatMapView({required this.header});
  final Widget header;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    return AsyncBody<Json>(
      value: ref.watch(riskHeatMapProvider),
      skeletonHeader: false,
      onRefresh: () => ref.refresh(riskHeatMapProvider.future).then((_) {}),
      builder: (map) {
        final cells = {for (final c in map.list('cells')) '${c.number('likelihood')?.toInt()}:${c.number('impact')?.toInt()}': c};
        final totals = map.obj('totals') ?? const {};
        var i = 0;
        return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
          header,
          const SizedBox(height: 14),
          KpiGrid(children: [
            KpiTile(label: tr('Live risks'), value: totals.number('assessments'), icon: Iconsax.chart_square, color: Accents.blue),
            KpiTile(label: tr('High'), value: totals.number('high'), icon: Iconsax.warning_2, color: Accents.amber),
            KpiTile(label: tr('Extreme'), value: totals.number('extreme'), icon: Iconsax.danger, color: Accents.red),
          ]),
          SectionHeader(tr('Likelihood × impact')),
          SectionCard(
            child: Column(children: [
              for (var impact = 5; impact >= 1; impact--)
                Row(children: [
                  SizedBox(width: 18, child: Text('$impact', style: TextStyle(fontSize: 11, color: scheme.onSurfaceVariant))),
                  for (var likelihood = 1; likelihood <= 5; likelihood++)
                    Expanded(child: _cell(cells['$likelihood:$impact'], likelihood * impact)),
                ]),
              Row(children: [
                const SizedBox(width: 18),
                for (var l = 1; l <= 5; l++) Expanded(child: Center(child: Text('$l', style: TextStyle(fontSize: 11, color: scheme.onSurfaceVariant)))),
              ]),
              const SizedBox(height: 6),
              Text(tr('Rows: impact · columns: likelihood · small number: after controls'), textAlign: TextAlign.center, style: TextStyle(fontSize: 11, color: scheme.onSurfaceVariant)),
            ]),
          ).animateIn(i++),
          if (map.list('topRisks').isNotEmpty) ...[
            SectionHeader(tr('Top risks'), count: map.list('topRisks').length),
            for (final r in map.list('topRisks'))
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: TileCard(
                  icon: Iconsax.chart_square,
                  iconColor: ratingColor(r.str('effectiveRating')),
                  title: r.str('title') ?? '',
                  subtitle: r.str('assessmentNumber'),
                  trailing: Tag('${tr.code(r.str('effectiveRating'))} · ${fmtNum(r.number('effectiveScore'), decimals: 0)}', color: ratingColor(r.str('effectiveRating'))),
                ).animateIn(i++),
              ),
          ],
          if (map.list('highJsaSteps').isNotEmpty) ...[
            SectionHeader(tr('High-risk JSA steps'), count: map.list('highJsaSteps').length),
            for (final s in map.list('highJsaSteps'))
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: TileCard(
                  icon: Iconsax.task,
                  iconColor: ratingColor(s.str('rating')),
                  title: s.str('hazard') ?? '',
                  subtitle: '${s.str('jsaNumber') ?? ''} · ${s.str('taskStep') ?? ''}',
                  trailing: Tag('${tr.code(s.str('rating'))} · ${fmtNum(s.number('score'), decimals: 0)}', color: ratingColor(s.str('rating'))),
                ).animateIn(i++),
              ),
          ],
        ]);
      },
    );
  }

  Widget _cell(Json? c, int score) {
    final count = (c?.number('count') ?? 0).toInt();
    final residual = (c?.number('residualCount') ?? 0).toInt();
    final color = ratingColor(_bandFor(score));
    return AspectRatio(
      aspectRatio: 1,
      child: Container(
        margin: const EdgeInsets.all(2),
        decoration: BoxDecoration(color: color.withValues(alpha: count > 0 ? .55 : .12), borderRadius: BorderRadius.circular(8)),
        child: Stack(children: [
          if (count > 0) Center(child: Text('$count', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15, color: Colors.white))),
          if (residual > 0) Positioned(right: 4, bottom: 2, child: Text('$residual', style: TextStyle(fontSize: 10, fontWeight: FontWeight.w800, color: deepen(color, .3)))),
        ]),
      ),
    );
  }
}

class _AssessmentCard extends ConsumerWidget {
  const _AssessmentCard({required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final rating = row.str('residualRating') ?? row.str('initialRating');
    final controls = row.list('controls');
    final done = controls.where((c) => c.flag('isImplemented')).length;
    final review = row.date('reviewDate');
    final reviewDue = review != null && review.isBefore(DateTime.now());
    return TileCard(
      icon: Iconsax.chart_square,
      iconColor: ratingColor(rating),
      title: '${row.str('assessmentNumber') ?? ''} · ${row.str('title') ?? ''}',
      subtitle: row.str('hazard'),
      trailing: StatusChip(row.str('status')),
      onTap: () => showActionSheet<void>(
        context,
        title: row.str('assessmentNumber') ?? tr('Risk assessment'),
        builder: (_) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(row.str('title') ?? '', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
          DetailField(tr('Hazard'), row.str('hazard')),
          DetailField(tr('Who may be harmed'), row.str('whoMayBeHarmed')),
          DetailField(tr('Initial risk'), '${tr.code(row.str('initialRating'))} · ${fmtNum(row.number('likelihood'), decimals: 0)} × ${fmtNum(row.number('impact'), decimals: 0)} = ${fmtNum(row.number('initialScore'), decimals: 0)}'),
          if (row.number('residualScore') != null) DetailField(tr('After controls'), '${tr.code(row.str('residualRating'))} · ${fmtNum(row.number('residualLikelihood'), decimals: 0)} × ${fmtNum(row.number('residualImpact'), decimals: 0)} = ${fmtNum(row.number('residualScore'), decimals: 0)}'),
          DetailField(tr('Existing controls'), row.str('existingControls')),
          DetailField(tr('Additional controls'), row.str('additionalControls')),
          DetailField(tr('Review date'), review == null ? null : fmtDateTime(review, lang: tr.lang).split(',').first),
          for (final c in controls)
            ListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              leading: Icon(c.flag('isImplemented') ? Iconsax.tick_circle : Iconsax.timer_1, color: c.flag('isImplemented') ? Accents.green : Accents.amber),
              title: Text(c.str('description') ?? ''),
              subtitle: c.str('type') == null ? null : Text(tr.code(c.str('type'))),
            ),
        ]),
      ),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        Tag('${tr.code(rating)} · ${fmtNum(row.number('residualScore') ?? row.number('initialScore'), decimals: 0)}', color: ratingColor(rating), icon: Iconsax.danger),
        if (controls.isNotEmpty) Tag('$done/${controls.length} ${tr('controls in place')}', color: done == controls.length ? Accents.green : Accents.amber, icon: Iconsax.shield_tick),
        if (review != null) Tag('${tr('Review')} ${fmtDateTime(review, lang: tr.lang).split(',').first}', color: reviewDue ? Accents.red : Accents.slate, icon: Iconsax.calendar_1),
      ]),
    );
  }
}

class _HazardCard extends ConsumerWidget {
  const _HazardCard({required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final next = row.date('nextReviewAt');
    final due = next != null && next.isBefore(DateTime.now());
    final score = row.number('riskScore')?.toInt();
    return TileCard(
      icon: Iconsax.danger,
      iconColor: score == null ? Accents.slate : ratingColor(_bandFor(score)),
      title: row.str('name') ?? '',
      subtitle: row.str('description') ?? row.str('relatedTask'),
      trailing: Tag(tr.code(row.str('category')), color: Accents.violet),
      onTap: () => showActionSheet<void>(
        context,
        title: row.str('name') ?? tr('Hazard'),
        builder: (_) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          DetailField(tr('Category'), tr.code(row.str('category'))),
          DetailField(tr('Description'), row.str('description')),
          DetailField(tr('Related task'), row.str('relatedTask')),
          DetailField(tr('Existing controls'), row.str('existingControls')),
          DetailField(tr('Risk score'), score?.toString()),
          DetailField(tr('Next review'), next == null ? null : fmtDateTime(next, lang: tr.lang).split(',').first),
        ]),
      ),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        if (score != null) Tag('${tr('Score')} $score', color: ratingColor(_bandFor(score)), icon: Iconsax.chart_square),
        if (next != null) Tag('${tr('Review')} ${fmtDateTime(next, lang: tr.lang).split(',').first}', color: due ? Accents.red : Accents.slate, icon: Iconsax.calendar_1),
        if (!row.flag('isActive')) Tag(tr('Inactive'), color: Accents.slate),
      ]),
    );
  }
}

class _JsaCard extends ConsumerWidget {
  const _JsaCard({required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final rating = row.str('overallResidualRating') ?? row.str('overallInitialRating');
    return TileCard(
      icon: Iconsax.task,
      iconColor: ratingColor(rating),
      title: '${row.str('jsaNumber') ?? ''} · ${row.str('title') ?? ''}',
      subtitle: row.str('taskDescription'),
      trailing: StatusChip(row.str('status')),
      onTap: () => showActionSheet<void>(context, title: row.str('jsaNumber') ?? 'JSA', builder: (_) => _JsaSheet(row: row)),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        if (rating != null) Tag(tr.code(rating), color: ratingColor(rating), icon: Iconsax.danger),
        Tag('${row.list('steps').length} ${tr('steps')}', color: Accents.slate, icon: Iconsax.task_square),
        if (row.str('location') != null) Tag(row.str('location')!, color: Accents.slate, icon: Iconsax.location),
      ]),
    );
  }
}

class _JsaSheet extends ConsumerStatefulWidget {
  const _JsaSheet({required this.row});
  final Json row;

  @override
  ConsumerState<_JsaSheet> createState() => _JsaSheetState();
}

class _JsaSheetState extends ConsumerState<_JsaSheet> {
  bool _busy = false;

  Future<void> _move(String to) async {
    final tr = ref.read(trProvider);
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).patch('/sheq/jsa/${widget.row.str('id')}/transition', {'status': to});
      ref.invalidate(jsaProvider);
      ref.invalidate(riskHeatMapProvider);
      if (mounted) {
        Navigator.of(context).pop();
        showMessage(context, 'JSA → ${tr.code(to)}');
      }
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final session = ref.watch(sessionProvider);
    final r = widget.row;
    final status = r.str('status') ?? '';
    final lead = sheqLeadRoles.contains(session.role);
    final preparedByMe = r.str('preparedById') != null && r.str('preparedById') == session.user?.str('id');
    final next = [
      for (final s in jsaNext[status] ?? const <String>[])
        if (!(s == 'APPROVED' && preparedByMe)) s,
    ];
    final ppe = (r['ppeRequired'] is List ? r['ppeRequired'] as List : const []).map((e) => '$e').join(', ');
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [StatusChip(status)]),
      const SizedBox(height: 12),
      Text(r.str('title') ?? '', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
      DetailField(tr('Task'), r.str('taskDescription')),
      DetailField(tr('Location / landmark'), r.str('location')),
      DetailField(tr('PPE'), ppe),
      DetailField(tr('Emergency controls'), r.str('emergencyControls')),
      const SizedBox(height: 12),
      Text(tr('Task steps'), style: const TextStyle(fontWeight: FontWeight.w800)),
      for (final s in r.list('steps'))
        Container(
          margin: const EdgeInsets.only(top: 8),
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), border: Border.all(color: scheme.outlineVariant.withValues(alpha: .5))),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              Expanded(child: Text('${fmtNum(s.number('stepOrder'), decimals: 0)}. ${s.str('taskStep') ?? ''}', style: const TextStyle(fontWeight: FontWeight.w700))),
              Tag('${tr.code(s.str('residualRating') ?? s.str('initialRating'))} · ${fmtNum(s.number('residualScore') ?? s.number('initialScore'), decimals: 0)}', color: ratingColor(s.str('residualRating') ?? s.str('initialRating'))),
            ]),
            const SizedBox(height: 4),
            Text('${tr('Hazard')}: ${s.str('hazard') ?? ''}'),
            if (s.str('additionalControls') ?? s.str('existingControls') case final controls?) Text('${tr('Controls')}: $controls', style: TextStyle(color: scheme.onSurfaceVariant)),
          ]),
        ),
      if (lead && next.isNotEmpty) ...[
        const SizedBox(height: 16),
        if (_busy)
          const Center(child: CircularProgressIndicator())
        else
          for (final s in next) ...[
            s == 'DRAFT' || s == 'CLOSED'
                ? OutlinedButton.icon(onPressed: () => _move(s), icon: const Icon(Iconsax.arrow_left_2), label: Text(tr(s == 'DRAFT' ? 'Send back to draft' : 'Close JSA')))
                : FilledButton.icon(onPressed: () => _move(s), icon: const Icon(Iconsax.tick_circle), label: Text('${tr('Move to')} ${tr.code(s)}')),
            const SizedBox(height: 8),
          ],
      ],
      if (lead && status == 'UNDER_REVIEW' && preparedByMe) ...[
        const SizedBox(height: 10),
        AlertStrip(message: tr('You prepared this JSA, so someone else must approve it.'), icon: Iconsax.info_circle),
      ],
    ]);
  }
}
