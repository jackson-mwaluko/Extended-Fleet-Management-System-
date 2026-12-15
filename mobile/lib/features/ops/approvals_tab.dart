import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import 'ops_data.dart';
import '../../core/json.dart';
import '../approvals/approvals_data.dart';
import '../approvals/chain_widgets.dart';

/// One inbox for every decision waiting on this user: trips to dispatch,
/// fuel, expenses, mileage, fines, delay explanations and handovers.
class ApprovalsTab extends ConsumerStatefulWidget {
  const ApprovalsTab({super.key});

  @override
  ConsumerState<ApprovalsTab> createState() => _ApprovalsTabState();
}

class _ApprovalsTabState extends ConsumerState<ApprovalsTab> {
  ApprovalKind? _filter;
  bool _late = false;
  final _done = <String>{};

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Approvals'))),
      body: AsyncBody<List<ApprovalItem>>(
        value: ref.watch(approvalsProvider),
        skeletonHeader: false,
        onRefresh: () {
          _done.clear();
          ref.invalidate(chainOthersProvider);
          ref.invalidate(chainInboxProvider);
          return ref.refresh(approvalsProvider.future).then((_) {});
        },
        builder: (all) {
          final pending = all.where((a) => !_done.contains(a.id)).toList();
          final counts = <ApprovalKind?, int>{null: pending.length};
          for (final a in pending) {
            counts[a.kind] = (counts[a.kind] ?? 0) + 1;
          }
          final kinds = <ApprovalKind?>[null, ...ApprovalKind.values.where((k) => counts.containsKey(k))];
          final others = ref.watch(chainOthersProvider).value ?? const <Json>[];
          final visible = pending.where((a) => (_filter == null || a.kind == _filter) && (!_late || _isLate(_waitingSince(a)))).toList();
          final late = pending.where((a) => _isLate(_waitingSince(a))).length + others.where((r) => _isLate(r.date('waitingSince'))).length;
          final value = _largestTotal(pending.where((a) => a.amount != null && a.kind != ApprovalKind.fuel));
          final levels = _byLevel([...pending.map((a) => a.chain).whereType<Json>(), ...others]);
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
            KpiGrid(children: [
              KpiTile(
                label: tr('Waiting for you'),
                value: pending.length,
                icon: Iconsax.user_tick,
                color: Accents.amber,
                highlight: pending.isNotEmpty,
                caption: pending.isEmpty ? tr('nothing on your desk') : tr('your turn to decide'),
                onTap: () => setState(() { _filter = null; _late = false; }),
              ),
              KpiTile(
                label: tr('With others'),
                value: others.length,
                icon: Iconsax.people,
                color: Accents.violet,
                caption: tr('further along the chain'),
              ),
              KpiTile(
                label: tr('Over 2 days'),
                value: late,
                icon: Iconsax.timer_1,
                color: Accents.red,
                caption: late == 0 ? tr('all moving on time') : (_late ? tr('showing these · tap to clear') : tr('needs chasing')),
                captionColor: late > 0 ? Accents.red : null,
                onTap: () => setState(() => _late = !_late),
              ),
              KpiTile(
                label: tr('Value waiting'),
                value: value?.$2,
                prefix: value == null ? '' : '${value.$1} ',
                compact: true,
                icon: Iconsax.money_4,
                color: Accents.blue,
                caption: value == null ? tr('no amounts waiting') : (value.$3 > 0 ? '+ ${value.$3} ${tr('in other currencies')}' : tr('on your desk')),
              ),
            ]).animateIn(0),
            if (levels.isNotEmpty) ...[
              const SizedBox(height: 12),
              _WhereWaiting(levels: levels).animateIn(1),
            ],
            const SizedBox(height: 12),
            if (kinds.length > 2)
              FilterPills<ApprovalKind?>(
                options: kinds,
                value: kinds.contains(_filter) ? _filter : null,
                counts: counts,
                label: (k) => k == null ? tr('All') : tr(_kindLabel(k)),
                onChanged: (k) => setState(() => _filter = k),
              ),
            const SizedBox(height: 12),
            if (visible.isEmpty)
              EmptyView(title: tr('You are all caught up'), subtitle: tr('New requests will appear here.'), icon: Iconsax.verify).animate().fadeIn().scale(begin: const Offset(.9, .9)),
            for (var i = 0; i < visible.length; i++)
              Padding(
                key: ValueKey(visible[i].id),
                padding: const EdgeInsets.only(bottom: 12),
                child: _ApprovalCard(
                  item: visible[i],
                  onDone: () {
                    setState(() => _done.add(visible[i].id));
                    showMessage(context, tr('Done'));
                  },
                ).animateIn(i),
              ),
            if (_filter == null || _filter == ApprovalKind.expense || _filter == ApprovalKind.payment) const _WithOthers(),
          ]);
        },
      ),
    );
  }
}

DateTime? _waitingSince(ApprovalItem a) => a.chain?.date('waitingSince') ?? a.at;
bool _isLate(DateTime? since) => since != null && DateTime.now().difference(since).inHours >= 48;

/// The currency with the most money waiting, its total, and how many other
/// currencies there are.
(String, num, int)? _largestTotal(Iterable<ApprovalItem> items) {
  final by = <String, num>{};
  for (final a in items) {
    final c = a.currency ?? 'TZS';
    by[c] = (by[c] ?? 0) + (a.amount ?? 0);
  }
  if (by.isEmpty) return null;
  final top = by.entries.reduce((a, b) => a.value >= b.value ? a : b);
  return (top.key, top.value, by.length - 1);
}

/// Chain cases by the level they wait on: (label, count, yours), largest first.
List<(String, int, int)> _byLevel(List<Json> rows) {
  final count = <String, int>{};
  final mine = <String, int>{};
  for (final r in rows) {
    final k = r.obj('waitingFor')?.str('label') ?? 'Unassigned';
    count[k] = (count[k] ?? 0) + 1;
    if (r['yourTurn'] == true) mine[k] = (mine[k] ?? 0) + 1;
  }
  return [for (final e in count.entries) (e.key, e.value, mine[e.key] ?? 0)]..sort((a, b) => b.$2.compareTo(a.$2));
}

/// Where expense approvals are waiting: one bar per level.
class _WhereWaiting extends ConsumerWidget {
  const _WhereWaiting({required this.levels});
  final List<(String, int, int)> levels;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final max = levels.map((l) => l.$2).fold<int>(1, (a, b) => b > a ? b : a);
    return SectionCard(
      title: tr('Where they are waiting'),
      icon: Iconsax.hierarchy_square_2,
      child: Column(children: [
        for (final (label, n, yours) in levels)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Row(children: [
                Expanded(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700))),
                if (yours > 0) ...[Tag('$yours ${tr('you')}', color: Accents.amber), const SizedBox(width: 8)],
                Text('$n', style: const TextStyle(fontWeight: FontWeight.w900)),
              ]),
              const SizedBox(height: 5),
              ClipRRect(
                borderRadius: BorderRadius.circular(3),
                child: LinearProgressIndicator(value: n / max, minHeight: 5, color: scheme.primary, backgroundColor: scheme.onSurface.withValues(alpha: .07)),
              ),
            ]),
          ),
      ]),
    );
  }
}

String _kindLabel(ApprovalKind k) => switch (k) {
      ApprovalKind.trip => 'Trips',
      ApprovalKind.fuel => 'Fuel',
      ApprovalKind.expense => 'Expenses',
      ApprovalKind.payment => 'Payments',
      ApprovalKind.mileage => 'Mileage',
      ApprovalKind.fine => 'Fines',
      ApprovalKind.logbook => 'Logbook',
      ApprovalKind.overstay => 'Delays',
      ApprovalKind.handover => 'Handovers',
      ApprovalKind.leave => 'Leave',
      ApprovalKind.advance => 'Advances',
    };

(IconData, Color) _kindStyle(ApprovalKind k) => switch (k) {
      ApprovalKind.trip => (Iconsax.routing, Accents.blue),
      ApprovalKind.fuel => (Iconsax.gas_station, Accents.amber),
      ApprovalKind.expense => (Iconsax.receipt_2, Accents.violet),
      ApprovalKind.payment => (Iconsax.money_send, Accents.green),
      ApprovalKind.mileage => (Iconsax.money_send, Accents.teal),
      ApprovalKind.fine => (Iconsax.judge, Accents.red),
      ApprovalKind.logbook => (Iconsax.book, Accents.teal),
      ApprovalKind.overstay => (Iconsax.timer_1, Accents.amber),
      ApprovalKind.handover => (Iconsax.convert_card, Accents.slate),
      ApprovalKind.leave => (Iconsax.calendar_1, Accents.blue),
      ApprovalKind.advance => (Iconsax.money_tick, Accents.green),
    };

class _ApprovalCard extends ConsumerWidget {
  const _ApprovalCard({required this.item, required this.onDone});
  final ApprovalItem item;
  final VoidCallback onDone;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final (icon, color) = _kindStyle(item.kind);
    final card = Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: scheme.surface,
        borderRadius: BorderRadius.circular(22),
        border: Border.all(color: item.urgent ? Accents.red.withValues(alpha: .5) : scheme.outlineVariant.withValues(alpha: .45)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(color: color.withValues(alpha: .12), borderRadius: BorderRadius.circular(14)),
            child: Icon(icon, color: color, size: 22),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Flexible(child: Text(tr(_kindLabel(item.kind)).toUpperCase(), maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: color, fontWeight: FontWeight.w800, fontSize: 11, letterSpacing: .6))),
                if (item.urgent) ...[const SizedBox(width: 6), Tag(tr('Emergency'), color: Accents.red, icon: Iconsax.flash)],
                const Spacer(),
                const SizedBox(width: 6),
                WaitPill(_waitingSince(item)),
              ]),
              const SizedBox(height: 4),
              Text(item.title, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5)),
              if (item.subtitle.isNotEmpty) ...[
                const SizedBox(height: 3),
                Text(item.subtitle, maxLines: 3, overflow: TextOverflow.ellipsis, style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 13)),
              ],
            ]),
          ),
        ]),
        if (item.chain != null) ...[
          const SizedBox(height: 12),
          LevelProgress(item: item.chain!),
        ],
        if (item.amount != null && item.kind != ApprovalKind.fuel || item.status != null) ...[
          const SizedBox(height: 12),
          Row(children: [
            if (item.status != null) StatusChip(item.status),
            const Spacer(),
            if (item.amount != null && item.kind != ApprovalKind.fuel)
              Flexible(
                flex: 4,
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerRight,
                  child: Text(fmtMoney(item.amount, item.currency), style: headingStyle(18)),
                ),
              ),
          ]),
        ],
        const SizedBox(height: 14),
        DecisionButtons(
          approveLabel: item.approveLabel == null ? null : tr(item.approveLabel!),
          rejectLabel: item.rejectLabel == null ? null : tr(item.rejectLabel!),
          onApprove: () async {
            num? litres;
            if (item.askLitres != null) {
              final value = await askText(context, title: tr('Approved litres'), confirm: tr('Approve'), initial: item.askLitres!.round().toString(), number: true);
              if (value == null) return;
              litres = num.tryParse(value);
            }
            await item.approve(litres: litres);
            onDone();
          },
          onReject: item.reject == null
              ? null
              : (reason) async {
                  await item.reject!(reason);
                  onDone();
                },
        ),
        if (item.chain != null)
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
              onPressed: () => _openCase(context),
              icon: const Icon(Iconsax.hierarchy_square_2, size: 18),
              label: Text(tr('Approval chain · reject')),
            ),
          ),
      ]),
    );
    if (item.chain == null) return card;
    return GestureDetector(onTap: () => _openCase(context), child: card);
  }

  Future<void> _openCase(BuildContext context) async {
    if (await showChainCase(context, item.chain!)) onDone();
  }
}

/// Expense approvals in progress with someone else: who has approved and who
/// they wait for. Read-only; tap for the full chain.
class _WithOthers extends ConsumerWidget {
  const _WithOthers();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final rows = ref.watch(chainOthersProvider).value ?? const <Json>[];
    if (rows.isEmpty) return const SizedBox.shrink();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SectionHeader(tr('In progress with others'), count: rows.length),
      for (final (i, r) in rows.indexed)
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: _OtherCase(
            item: r,
            onTap: () async {
              if (await showChainCase(context, r)) ref.invalidate(chainOthersProvider);
            },
          ).animateIn(i),
        ),
    ]);
  }
}

/// One expense waiting on someone else: amount, what, the level progress and
/// who has it now.
class _OtherCase extends ConsumerWidget {
  const _OtherCase({required this.item, required this.onTap});
  final Json item;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final people = (item.obj('waitingFor')?.list('people') ?? const <Json>[]).map((p) => p.str('name')).whereType<String>().toList();
    final who = people.isEmpty ? (item.obj('waitingFor')?.str('label') ?? '—') : people.join(', ');
    final initials = who.split(RegExp(r'\s+')).where((w) => w.isNotEmpty).take(2).map((w) => w[0].toUpperCase()).join();
    return Material(
      color: scheme.surface,
      borderRadius: BorderRadius.circular(20),
      child: InkWell(
        borderRadius: BorderRadius.circular(20),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(borderRadius: BorderRadius.circular(20), border: Border.all(color: scheme.outlineVariant.withValues(alpha: .45))),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(fmtMoney(item.number('amount'), item.str('currency')), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
                  const SizedBox(height: 2),
                  Text(
                    [item.str('description') ?? (item.str('category') ?? '').replaceAll('_', ' ').toLowerCase(), ?item.str('tripNumber'), if (isPaymentItem(item) || isPurchaseItem(item)) ?item.str('number')].join(' · '),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 13, color: scheme.onSurfaceVariant),
                  ),
                ]),
              ),
              const SizedBox(width: 8),
              WaitPill(item.date('waitingSince')),
            ]),
            const SizedBox(height: 12),
            LevelProgress(item: item),
            const SizedBox(height: 12),
            Row(children: [
              CircleAvatar(
                radius: 14,
                backgroundColor: scheme.primary.withValues(alpha: .12),
                child: Text(initials.isEmpty ? '?' : initials, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: scheme.primary)),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text.rich(
                  TextSpan(children: [
                    TextSpan(text: '${tr('waiting for')} ', style: TextStyle(color: scheme.onSurfaceVariant)),
                    TextSpan(text: who, style: const TextStyle(fontWeight: FontWeight.w800)),
                  ]),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 13),
                ),
              ),
              Icon(Iconsax.arrow_right_3, size: 16, color: scheme.onSurfaceVariant),
            ]),
          ]),
        ),
      ),
    );
  }
}
