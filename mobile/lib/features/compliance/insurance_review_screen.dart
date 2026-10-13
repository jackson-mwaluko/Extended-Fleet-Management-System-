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
import '../issues/issue_detail_screen.dart';
import 'compliance_data.dart';

/// SHEQ cases approved for Workshop that wait on Compliance to decide who
/// pays — the company or insurance. Deciding creates the Workshop job card.
class InsuranceReviewScreen extends ConsumerWidget {
  const InsuranceReviewScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Insurance review'))),
      body: AsyncBody<List<Json>>(
        value: ref.watch(insuranceQueueProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(insuranceQueueProvider.future).then((_) {}),
        builder: (rows) {
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            Text(tr('Decide whether each repair is paid by the company or claimed from insurance. The Workshop job card is created when you decide.'),
                style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
            const SizedBox(height: 12),
            if (rows.isEmpty) EmptyView(title: tr('No cases waiting for a decision'), icon: Iconsax.shield_tick),
            for (final r in rows) Padding(padding: const EdgeInsets.only(bottom: 10), child: _CaseCard(row: r).animateIn(i++)),
          ]);
        },
      ),
    );
  }
}

class _CaseCard extends ConsumerWidget {
  const _CaseCard({required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final reg = row.obj('fleetContext')?.obj('vehicle')?.str('registrationNumber');
    return TileCard(
      icon: Iconsax.shield_search,
      iconColor: statusColor(context, row.str('severity')),
      title: '${row.str('reportNumber') ?? ''} · ${row.str('categoryLabel') ?? tr.code(row.str('categoryCode'))}',
      subtitle: row.str('description'),
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => IssueDetailScreen(issueId: row.str('id')!))),
      footer: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Wrap(spacing: 6, runSpacing: 6, children: [
          if (reg != null) Tag(PlateChip.format(reg), color: Accents.slate, icon: Iconsax.truck),
          if (row.str('severity') != null) Tag(tr.code(row.str('severity')), color: statusColor(context, row.str('severity')), icon: Iconsax.danger),
          Tag(fmtAgo(row.date('createdAt')), color: Accents.slate, icon: Iconsax.clock),
        ]),
        const SizedBox(height: 10),
        GradientButton(
          label: tr('Decide'),
          height: 44,
          onPressed: () async {
            final done = await showActionSheet<bool>(context, title: tr('Who pays for the repair?'), builder: (_) => _DecisionForm(reportId: row.str('id')!));
            if (done == true) ref.invalidate(insuranceQueueProvider);
          },
        ),
      ]),
    );
  }
}

class _DecisionForm extends ConsumerStatefulWidget {
  const _DecisionForm({required this.reportId});
  final String reportId;

  @override
  ConsumerState<_DecisionForm> createState() => _DecisionFormState();
}

class _DecisionFormState extends ConsumerState<_DecisionForm> {
  String? _decision;
  final _policy = TextEditingController();
  final _claim = TextEditingController();
  final _notes = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _policy.dispose();
    _claim.dispose();
    _notes.dispose();
    super.dispose();
  }

  bool get _valid => _decision == 'COMPANY' || (_decision == 'INSURANCE' && (_policy.text.trim().isNotEmpty || _claim.text.trim().isNotEmpty));

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    setState(() => _busy = true);
    try {
      String? clean(TextEditingController c) => c.text.trim().isEmpty ? null : c.text.trim();
      await decideInsurance(ref.read(apiProvider), widget.reportId, decision: _decision!, policyRef: clean(_policy), claimRef: clean(_claim), notes: clean(_notes));
      if (!mounted) return;
      showMessage(context, tr('Decision saved — Workshop job card created'));
      Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      ChoicePills<String>(
        options: const ['COMPANY', 'INSURANCE'],
        value: _decision,
        label: (d) => d == 'COMPANY' ? tr('Company pays') : tr('Insurance claim'),
        onChanged: (d) => setState(() => _decision = d),
      ),
      if (_decision == 'INSURANCE') ...[
        const SizedBox(height: 12),
        TextField(controller: _policy, onChanged: (_) => setState(() {}), decoration: InputDecoration(labelText: tr('Policy reference'))),
        const SizedBox(height: 10),
        TextField(controller: _claim, onChanged: (_) => setState(() {}), decoration: InputDecoration(labelText: tr('Claim reference'))),
        const SizedBox(height: 4),
        Text(tr('A policy or claim reference is required.'), style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
      ],
      const SizedBox(height: 12),
      TextField(controller: _notes, maxLines: 3, decoration: InputDecoration(labelText: tr('Notes (optional)'))),
      const SizedBox(height: 16),
      GradientButton(label: _busy ? tr('Saving…') : tr('Confirm decision'), onPressed: !_valid || _busy ? null : _save),
    ]);
  }
}
