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

enum _View { verify, tasks, missing, rejected, unregistered }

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
  final Set<String> _selected = {};
  bool _allSelected = false;

  Future<void> _refresh() async {
    ref.invalidate(complianceDeskProvider);
    ref.invalidate(unregisteredAssetsProvider);
    await ref.refresh(complianceDashboardProvider.future).then((_) {});
  }

  Future<void> _resolveSelected(List<Json> rows) async {
    final ids = rows.where((r) => _selected.contains(r.str('id'))).map((r) => r.str('id')!).toList();
    if (ids.isEmpty) return;
    try {
      await resolveUnregisteredAssets(ref.read(apiProvider), ids);
      setState(() { _selected.clear(); _allSelected = false; });
      if (mounted) showMessage(context, '${ids.length} resolved');
      await _refresh();
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    }
  }

  void _toggleAll(List<Json> rows) {
    setState(() {
      _allSelected = !_allSelected;
      _selected.clear();
      if (_allSelected) _selected.addAll(rows.map((r) => r.str('id')!).whereType<String>());
    });
  }

  void _toggle(String id) {
    setState(() {
      _selected.contains(id) ? _selected.remove(id) : _selected.add(id);
      _allSelected = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final manage = canManageCompliance(ref.watch(sessionProvider));
    final dash = ref.watch(complianceDashboardProvider);
    final desk = ref.watch(complianceDeskProvider).value ?? const <Json>[];
    final unreg = ref.watch(unregisteredAssetsProvider).value ?? const <Json>[];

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
          final counts = {
            _View.verify: unverified.length, _View.tasks: desk.length,
            _View.missing: missing.length, _View.rejected: rejected.length,
            _View.unregistered: unreg.length,
          };
          var i = 0;
          final rows = switch (_view) {
            _View.verify => [for (final u in unverified) _VerifyCard(row: u, manage: manage, onDone: _refresh)],
            _View.tasks => [for (final a in desk) _TaskCard(row: a, onDone: _refresh)],
            _View.missing => [for (final m in missing) _GapCard(row: m, color: Accents.red, icon: Iconsax.document_forward)],
            _View.rejected => [for (final r in rejected) _GapCard(row: r, color: Accents.slate, icon: Iconsax.close_circle)],
            _View.unregistered => <Widget>[],
          };

          return ListView(padding: EdgeInsets.fromLTRB(16, 4, 16, widget.standalone ? 40 : 130), children: [
            FilterPills<_View>(
              options: _View.values,
              value: _view,
              counts: counts,
              label: (v) => tr(switch (v) {
                _View.verify => 'To verify', _View.tasks => 'Renewal tasks',
                _View.missing => 'Missing', _View.rejected => 'Rejected',
                _View.unregistered => 'Not in Fleet',
              }),
              onChanged: (v) { setState(() { _view = v; _selected.clear(); _allSelected = false; }); },
            ),
            const SizedBox(height: 12),

            // ── Not in Fleet Register view ──────────────────────────────────
            if (_view == _View.unregistered) ...[
              if (unreg.isEmpty)
                EmptyView(title: tr('All assets from compliance imports are registered in Fleet'), icon: Iconsax.tick_circle)
              else ...[
                // Select-all + bulk actions bar
                Container(
                  decoration: BoxDecoration(
                    color: Theme.of(context).colorScheme.surfaceContainerHighest.withValues(alpha: 0.5),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 2),
                  child: Row(children: [
                    Checkbox(
                      value: _allSelected ? true : (_selected.isEmpty ? false : null),
                      tristate: true,
                      onChanged: (_) => _toggleAll(unreg),
                    ),
                    Expanded(child: Text(
                      _selected.isEmpty ? tr('Select all') : '${_selected.length} ${tr('selected')}',
                      style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                    )),
                    if (_selected.isNotEmpty) ...[
                      TextButton.icon(
                        onPressed: () => _resolveSelected(unreg),
                        icon: const Icon(Iconsax.tick_circle, size: 16),
                        label: Text('${tr('Done')} (${_selected.length})'),
                        style: TextButton.styleFrom(foregroundColor: Colors.green.shade700, padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6)),
                      ),
                    ],
                  ]),
                ),
                const SizedBox(height: 8),
                for (final row in unreg) ...[
                  _UnregisteredCard(
                    row: row,
                    selected: _selected.contains(row.str('id') ?? ''),
                    onToggle: () => _toggle(row.str('id')!),
                    onResolve: () async {
                      try {
                        await resolveUnregisteredAsset(ref.read(apiProvider), row.str('id')!);
                        setState(() { _selected.remove(row.str('id')); });
                        if (context.mounted) showMessage(context, tr('Marked as resolved'));
                        await _refresh();
                      } catch (e) {
                        if (context.mounted) showMessage(context, e.toString(), error: true);
                      }
                    },
                  ).animateIn(i++),
                  const SizedBox(height: 10),
                ],
              ],
            ],

            // ── Other views ────────────────────────────────────────────────
            if (_view != _View.unregistered) ...[
              if (!manage && _view == _View.verify) ...[
                AlertStrip(message: tr('Only Compliance can verify documents. You can see what is waiting.'), tone: AlertTone.info),
                const SizedBox(height: 10),
              ],
              if (rows.isEmpty)
                EmptyView(
                  title: tr(switch (_view) {
                    _View.verify => 'Nothing waiting for verification', _View.tasks => 'No open renewal tasks',
                    _View.missing => 'No missing documents', _View.rejected => 'No rejected documents',
                    _View.unregistered => '',
                  }),
                  icon: Iconsax.tick_circle,
                ),
              for (final w in rows) Padding(padding: const EdgeInsets.only(bottom: 10), child: w.animateIn(i++)),
            ],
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

/// A truck or trailer that appeared in a compliance import but isn't in Fleet yet.
class _UnregisteredCard extends ConsumerWidget {
  const _UnregisteredCard({required this.row, required this.selected, required this.onToggle, required this.onResolve});
  final Json row;
  final bool selected;
  final VoidCallback onToggle;
  final Future<void> Function() onResolve;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final ownerType = row.str('ownerType') ?? 'VEHICLE';
    final isTrailer = ownerType == 'TRAILER';
    final occurrences = row.number('occurrences')?.round() ?? 1;

    return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      // Checkbox sits flush left, vertically centred with the card header
      Padding(
        padding: const EdgeInsets.only(top: 10),
        child: Checkbox(value: selected, onChanged: (_) => onToggle(), visualDensity: VisualDensity.compact),
      ),
      Expanded(
        child: TileCard(
          icon: isTrailer ? Iconsax.truck : Iconsax.truck_fast,
          iconColor: Accents.red,
          title: row.str('registrationNumber') ?? '—',
          subtitle: '${isTrailer ? tr('Trailer') : tr('Truck')} · ${tr('seen')} $occurrences×',
          footer: Row(children: [
            Expanded(
              child: OutlinedButton.icon(
                onPressed: onResolve,
                icon: const Icon(Iconsax.tick_circle, size: 16),
                label: Text(tr('Mark as added')),
              ),
            ),
          ]),
        ),
      ),
    ]);
  }
}
