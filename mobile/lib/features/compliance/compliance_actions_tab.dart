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
import '../common/sync_status.dart';
import 'compliance_asset_screen.dart';
import 'compliance_data.dart';

enum _View { verify, tasks, missing, rejected }

/// Compliance work to do: documents waiting for verification, renewal and
/// verification tasks (the web Action Desk), missing and rejected records.
class ComplianceActionsTab extends ConsumerStatefulWidget {
  const ComplianceActionsTab({super.key, this.standalone = false});
  final bool standalone;

  @override
  ConsumerState<ComplianceActionsTab> createState() => _ComplianceActionsTabState();
}

class _ComplianceActionsTabState extends ConsumerState<ComplianceActionsTab> {
  _View _view = _View.verify;

  Future<void> _refresh() async {
    ref.invalidate(complianceDeskProvider);
    await ref.refresh(complianceDashboardProvider.future).then((_) {});
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final manage = canManageCompliance(ref.watch(sessionProvider));
    final dash = ref.watch(complianceDashboardProvider);
    final desk = ref.watch(complianceDeskProvider).value ?? const <Json>[];

    return Scaffold(
      appBar: AppBar(title: Text(tr('Compliance actions')), actions: [if (!widget.standalone) const AlertsBell()]),
      body: AsyncBody<Json>(
        value: dash,
        skeletonHeader: false,
        onRefresh: _refresh,
        builder: (data) {
          final unverified = data.list('unverified');
          final missing = data.list('missing');
          final rejected = data.list('rejected');
          final counts = {_View.verify: unverified.length, _View.tasks: desk.length, _View.missing: missing.length, _View.rejected: rejected.length};
          var i = 0;
          final rows = switch (_view) {
            _View.verify => [for (final u in unverified) _VerifyCard(row: u, manage: manage, onDone: _refresh)],
            _View.tasks => [for (final a in desk) _TaskCard(row: a, onDone: _refresh)],
            _View.missing => [for (final m in missing) _GapCard(row: m, color: Accents.red, icon: Iconsax.document_forward)],
            _View.rejected => [for (final r in rejected) _GapCard(row: r, color: Accents.slate, icon: Iconsax.close_circle)],
          };
          return ListView(padding: EdgeInsets.fromLTRB(16, 4, 16, widget.standalone ? 40 : 130), children: [
            FilterPills<_View>(
              options: _View.values,
              value: _view,
              counts: counts,
              label: (v) => tr(switch (v) { _View.verify => 'To verify', _View.tasks => 'Renewal tasks', _View.missing => 'Missing', _View.rejected => 'Rejected' }),
              onChanged: (v) => setState(() => _view = v),
            ),
            const SizedBox(height: 12),
            if (!manage && _view == _View.verify) ...[
              AlertStrip(message: tr('Only Compliance can verify documents. You can see what is waiting.'), tone: AlertTone.info),
              const SizedBox(height: 10),
            ],
            if (rows.isEmpty)
              EmptyView(
                title: tr(switch (_view) { _View.verify => 'Nothing waiting for verification', _View.tasks => 'No open renewal tasks', _View.missing => 'No missing documents', _View.rejected => 'No rejected documents' }),
                icon: Iconsax.tick_circle,
              ),
            for (final w in rows) Padding(padding: const EdgeInsets.only(bottom: 10), child: w.animateIn(i++)),
          ]);
        },
      ),
    );
  }
}

String _ownerLine(Json row, Tr tr) => [row.str('registrationNumber'), tr.code(row.str('ownerType'))].whereType<String>().join(' · ');

/// A document someone uploaded that Compliance has not checked yet.
class _VerifyCard extends ConsumerWidget {
  const _VerifyCard({required this.row, required this.manage, required this.onDone});
  final Json row;
  final bool manage;
  final Future<void> Function() onDone;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final docId = row.str('documentId');
    final canAct = manage && docId != null && !docId.contains(':');
    Future<void> decide(bool approve) async {
      String? comment;
      if (!approve) {
        comment = await askText(context, title: tr('Why is it rejected?'), confirm: tr('Reject'));
        if (comment == null || comment.trim().isEmpty) return;
      }
      try {
        await verifyComplianceDocument(ref.read(apiProvider), docId!, approve: approve, comment: comment);
        if (context.mounted) showMessage(context, approve ? tr('Document verified') : tr('Document rejected'));
        await onDone();
      } catch (e) {
        if (context.mounted) showMessage(context, e.toString(), error: true);
      }
    }

    return TileCard(
      icon: Iconsax.search_status,
      iconColor: Accents.amber,
      title: row.str('label') ?? tr.code(row.str('typeCode')),
      subtitle: [
        _ownerLine(row, tr),
        if (row.date('expiryDate') != null) '${tr('Expiry')} ${fmtDateTime(row.date('expiryDate'), lang: tr.lang).split(',').first}',
      ].join(' · '),
      onTap: () => openComplianceAsset(context, row.str('ownerType') ?? 'VEHICLE', row.str('assetId')!),
      footer: canAct
          ? Row(children: [
              Expanded(child: OutlinedButton.icon(onPressed: () => decide(false), icon: const Icon(Iconsax.close_circle, size: 18), label: Text(tr('Reject')))),
              const SizedBox(width: 8),
              Expanded(child: FilledButton.icon(onPressed: () => decide(true), icon: const Icon(Iconsax.tick_circle, size: 18), label: Text(tr('Verify')))),
            ])
          : null,
    );
  }
}

/// A missing or rejected document: opens the asset to add or renew it.
class _GapCard extends ConsumerWidget {
  const _GapCard({required this.row, required this.color, required this.icon});
  final Json row;
  final Color color;
  final IconData icon;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return TileCard(
      icon: icon,
      iconColor: color,
      title: row.str('label') ?? tr.code(row.str('typeCode')),
      subtitle: _ownerLine(row, tr),
      trailing: row.flag('blocksTrip') ? Tag(tr('Blocks dispatch'), color: Accents.red, icon: Iconsax.lock) : const Icon(Iconsax.arrow_right_3, size: 18),
      onTap: () => openComplianceAsset(context, row.str('ownerType') ?? 'VEHICLE', row.str('assetId')!),
    );
  }
}

/// A renewal / verification task from the Action Desk.
class _TaskCard extends ConsumerWidget {
  const _TaskCard({required this.row, required this.onDone});
  final Json row;
  final Future<void> Function() onDone;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final status = row.str('status');
    final priority = row.str('priority');
    final due = row.date('dueAt');
    final late = due != null && due.isBefore(DateTime.now());
    final color = switch (priority) { 'CRITICAL' => Accents.red, 'HIGH' => const Color(0xFFEA580C), 'MEDIUM' => Accents.amber, _ => Accents.slate };

    Future<void> move(String action) async {
      String? note;
      if (action == 'COMPLETE') {
        note = await askText(context, title: tr('What was done?'), confirm: tr('Complete'));
        if (note == null || note.trim().isEmpty) return;
      }
      try {
        await moveComplianceAction(ref.read(apiProvider), row.str('id')!, action, note: note);
        if (context.mounted) showMessage(context, tr('Task updated'));
        await onDone();
      } catch (e) {
        if (context.mounted) showMessage(context, e.toString(), error: true);
      }
    }

    final canAck = const {'OPEN', 'RETURNED'}.contains(status);
    final canStart = const {'OPEN', 'ACKNOWLEDGED', 'RETURNED'}.contains(status);
    final canComplete = const {'ACKNOWLEDGED', 'IN_PROGRESS', 'WAITING_SOURCE', 'RETURNED'}.contains(status);
    return TileCard(
      icon: row.str('actionCode') == 'COMPLIANCE_VERIFICATION' ? Iconsax.verify : Iconsax.refresh,
      iconColor: color,
      title: row.str('title') ?? tr('Compliance task'),
      subtitle: row.str('description'),
      trailing: StatusChip(status),
      footer: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Wrap(spacing: 6, runSpacing: 6, children: [
          if (priority != null) Tag(tr.code(priority), color: color, icon: Iconsax.flag),
          if (due != null) Tag('${tr('Due')} ${fmtDateTime(due, lang: tr.lang).split(',').first}', color: late ? Accents.red : Accents.slate, icon: Iconsax.timer_1),
        ]),
        if (canAck || canStart || canComplete) ...[
          const SizedBox(height: 10),
          Wrap(spacing: 8, runSpacing: 8, children: [
            if (canAck) OutlinedButton(onPressed: () => move('ACKNOWLEDGE'), child: Text(tr('Acknowledge'))),
            if (canStart) FilledButton.tonal(onPressed: () => move('START'), child: Text(tr('Start'))),
            if (canComplete) FilledButton(onPressed: () => move('COMPLETE'), child: Text(tr('Complete'))),
          ]),
        ],
      ]),
    );
  }
}
