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

const _review = {'REQUESTED', 'SHEQ_REVIEW'};
const _live = {'APPROVED', 'ACTIVE', 'SUSPENDED', 'EXPIRED'};

/// Permits to work: review and sign on site, then activate, suspend or close.
/// Raising a permit stays on the web (it links JSAs, contractors and assets).
class PermitsScreen extends ConsumerStatefulWidget {
  const PermitsScreen({super.key});

  @override
  ConsumerState<PermitsScreen> createState() => _PermitsScreenState();
}

class _PermitsScreenState extends ConsumerState<PermitsScreen> {
  String _filter = 'REVIEW';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Permits to work'))),
      body: AsyncBody<List<Json>>(
        value: ref.watch(permitsProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(permitsProvider.future).then((_) {}),
        builder: (rows) {
          final filters = {
            'REVIEW': rows.where((p) => _review.contains(p.str('status'))).toList(),
            'LIVE': rows.where((p) => _live.contains(p.str('status'))).toList(),
            'DRAFT': rows.where((p) => p.str('status') == 'DRAFT').toList(),
            'CLOSED': rows.where((p) => !_review.contains(p.str('status')) && !_live.contains(p.str('status')) && p.str('status') != 'DRAFT').toList(),
          };
          final visible = filters[_filter]!;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            FilterPills<String>(
              options: filters.keys.toList(),
              value: _filter,
              counts: filters.map((k, v) => MapEntry(k, v.length)),
              label: (k) => tr(switch (k) { 'REVIEW' => 'To review', 'LIVE' => 'Live', 'DRAFT' => 'Draft', _ => 'Closed' }),
              onChanged: (k) => setState(() => _filter = k),
            ),
            const SizedBox(height: 14),
            if (visible.isEmpty) EmptyView(title: tr('Nothing here'), icon: Iconsax.document_text),
            for (var i = 0; i < visible.length; i++) Padding(padding: const EdgeInsets.only(bottom: 8), child: _PermitCard(permit: visible[i]).animateIn(i)),
          ]);
        },
      ),
    );
  }
}

class _PermitCard extends ConsumerWidget {
  const _PermitCard({required this.permit});
  final Json permit;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final validTo = permit.date('validTo');
    final expiring = validTo != null && permit.str('status') == 'ACTIVE' && validTo.difference(DateTime.now()).inHours < 24;
    return TileCard(
      icon: Iconsax.document_text,
      iconColor: expiring ? Accents.red : Accents.blue,
      title: '${permit.str('permitNumber') ?? ''} · ${permit.str('title') ?? ''}',
      subtitle: permit.str('jobDescription'),
      trailing: StatusChip(permit.str('status')),
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => PermitScreen(permitId: permit.str('id')!))),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        Tag(tr.code(permit.str('type')), color: Accents.violet),
        if (permit.str('location') != null) Tag(permit.str('location')!, color: Accents.slate, icon: Iconsax.location),
        if (validTo != null) Tag('${tr('Valid to')} ${fmtDateTime(validTo, lang: tr.lang)}', color: expiring ? Accents.red : Accents.slate, icon: Iconsax.timer_1),
      ]),
    );
  }
}

class PermitScreen extends ConsumerStatefulWidget {
  const PermitScreen({super.key, required this.permitId});
  final String permitId;

  @override
  ConsumerState<PermitScreen> createState() => _PermitScreenState();
}

class _PermitScreenState extends ConsumerState<PermitScreen> {
  bool _busy = false;

  Future<void> _run(Future<void> Function() action, String done) async {
    setState(() => _busy = true);
    try {
      await action();
      ref.invalidate(permitsProvider);
      if (mounted) showMessage(context, done);
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// Asks for a comment; null when cancelled. [required] blocks an empty one.
  Future<String?> _prompt(String title, String label, {bool required = false}) async {
    final tr = ref.read(trProvider);
    final controller = TextEditingController();
    final result = await showDialog<String>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: Text(title),
          content: TextField(controller: controller, autofocus: true, minLines: 2, maxLines: 4, onChanged: (_) => setLocal(() {}), decoration: InputDecoration(labelText: label)),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: Text(tr('Cancel'))),
            FilledButton(onPressed: required && controller.text.trim().isEmpty ? null : () => Navigator.pop(ctx, controller.text.trim()), child: Text(tr('Confirm'))),
          ],
        ),
      ),
    );
    controller.dispose();
    return result;
  }

  Future<void> _sign(String type, String decision) async {
    final tr = ref.read(trProvider);
    final rejecting = decision == 'REJECTED';
    final comment = await _prompt('${tr.code(type)} · ${tr.code(decision)}', tr(rejecting ? 'Reason for rejecting' : 'Comment (optional)'), required: rejecting);
    if (comment == null) return;
    await _run(
      () => ref.read(apiProvider).post('/sheq/permits/${widget.permitId}/signoffs', {'type': type, 'decision': decision, if (comment.isNotEmpty) 'comment': comment}),
      tr('Sign-off recorded'),
    );
  }

  Future<void> _move(String to) async {
    final tr = ref.read(trProvider);
    final body = <String, dynamic>{'status': to};
    if (to == 'CLOSED') {
      final handback = await _prompt(tr('Close permit'), tr('Handback / site condition'), required: true);
      if (handback == null) return;
      body['handbackCondition'] = handback;
    } else if (const {'REJECTED', 'SUSPENDED', 'CANCELLED'}.contains(to)) {
      final reason = await _prompt('${tr('Move to')} ${tr.code(to)}', tr('Reason'), required: to == 'REJECTED');
      if (reason == null) return;
      if (reason.isNotEmpty) body['reason'] = reason;
    }
    await _run(() => ref.read(apiProvider).patch('/sheq/permits/${widget.permitId}/transition', body), '${tr.code(to)} ✓');
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Permit to work'))),
      body: AsyncBody<List<Json>>(
        value: ref.watch(permitsProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(permitsProvider.future).then((_) {}),
        builder: (rows) {
          final p = rows.where((r) => r.str('id') == widget.permitId).firstOrNull;
          if (p == null) return EmptyView(title: tr('Permit not found'), icon: Iconsax.document_text);
          final status = p.str('status') ?? '';
          final signoffs = p.list('signoffs');
          final signed = signoffs.map((s) => s.str('type')).toSet();
          final canSign = [
            for (final t in permitSignoffsByStatus[status] ?? const <String>[])
              if (!signed.contains(t) && (t != 'GAS_TEST' || p.flag('gasTestRequired'))) t,
          ];
          final next = permitNext[status] ?? const <String>[];
          final ppe = (p['ppeRequirements'] is List ? p['ppeRequirements'] as List : const []).map((e) => '$e').toList();
          Widget field(String label, String? value) => value == null || value.trim().isEmpty
              ? const SizedBox.shrink()
              : Padding(
                  padding: const EdgeInsets.only(top: 12),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(label, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: scheme.onSurfaceVariant)),
                    const SizedBox(height: 2),
                    Text(value, style: const TextStyle(fontSize: 15)),
                  ]),
                );
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            SectionCard(
              title: p.str('permitNumber'),
              icon: Iconsax.document_text,
              trailing: StatusChip(status),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Text(p.str('title') ?? '', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                const SizedBox(height: 10),
                Wrap(spacing: 6, runSpacing: 6, children: [
                  Tag(tr.code(p.str('type')), color: Accents.violet),
                  if (p.str('location') != null) Tag(p.str('location')!, color: Accents.slate, icon: Iconsax.location),
                  if (p.flag('isolationRequired')) Tag(tr('Isolation'), color: Accents.amber, icon: Iconsax.lock),
                  if (p.flag('gasTestRequired')) Tag(tr('Gas test'), color: Accents.amber, icon: Iconsax.wind),
                ]),
                field(tr('Job'), p.str('jobDescription')),
                if (p.date('validFrom') != null || p.date('validTo') != null) field(tr('Valid'), '${fmtDateTime(p.date('validFrom'), lang: tr.lang)} → ${fmtDateTime(p.date('validTo'), lang: tr.lang)}'),
                field(tr('Isolation details'), p.str('isolationDetails')),
                field(tr('Gas test result'), p.str('gasTestResult')),
                field(tr('PPE'), ppe.join(', ')),
                field(tr('Special precautions'), p.str('specialPrecautions')),
                field(tr('Emergency arrangements'), p.str('emergencyArrangements')),
                field(tr('Handback / site condition'), p.str('handbackCondition')),
                field(tr('Rejection reason'), p.str('rejectionReason')),
              ]),
            ).animateIn(i++),
            SectionHeader(tr('Sign-offs'), count: signoffs.length),
            for (final s in signoffs)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: TileCard(
                  icon: s.str('decision') == 'REJECTED' ? Iconsax.close_circle : Iconsax.tick_circle,
                  iconColor: s.str('decision') == 'REJECTED' ? Accents.red : Accents.green,
                  title: tr.code(s.str('type')),
                  subtitle: [s.str('comment'), fmtDateTime(s.date('signedAt'), lang: tr.lang)].whereType<String>().join(' · '),
                  trailing: StatusChip(s.str('decision')),
                ).animateIn(i++),
              ),
            if (_busy)
              const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator()))
            else ...[
              if (canSign.isNotEmpty) ...[
                SectionHeader(tr('Sign this permit')),
                for (final t in canSign)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Row(children: [
                      Expanded(child: Text(tr.code(t), style: const TextStyle(fontWeight: FontWeight.w700))),
                      IconButton.outlined(tooltip: tr('Reject'), onPressed: () => _sign(t, 'REJECTED'), icon: Icon(Iconsax.close_circle, color: scheme.error)),
                      const SizedBox(width: 6),
                      FilledButton.icon(onPressed: () => _sign(t, 'APPROVED'), icon: const Icon(Iconsax.tick_circle, size: 18), label: Text(tr('Approve'))),
                    ]),
                  ),
              ],
              if (next.isNotEmpty) ...[
                SectionHeader(tr('Move permit')),
                for (final s in next)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: const {'REJECTED', 'CANCELLED', 'SUSPENDED'}.contains(s)
                        ? OutlinedButton.icon(onPressed: () => _move(s), icon: Icon(Iconsax.arrow_right_1, color: s == 'SUSPENDED' ? Accents.amber : scheme.error), label: Text('${tr('Move to')} ${tr.code(s)}'))
                        : FilledButton.icon(onPressed: () => _move(s), icon: const Icon(Iconsax.arrow_right_1), label: Text('${tr('Move to')} ${tr.code(s)}')),
                  ),
              ],
            ],
          ]);
        },
      ),
    );
  }
}
