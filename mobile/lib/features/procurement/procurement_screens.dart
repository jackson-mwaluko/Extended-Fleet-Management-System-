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
import '../driver/forms/form_scaffold.dart';
import '../fuel/fuel_form.dart';
import 'procurement_data.dart';

/// A procurement screen as a home tab (its title above, no back bar) or pushed over the app (an app bar).
Widget procurementPage(BuildContext context, {required bool asTab, required String title, String? subtitle, required Widget body, Widget? fab}) {
  if (!asTab) return Scaffold(appBar: AppBar(title: Text(title)), body: body, floatingActionButton: fab);
  return Scaffold(
    floatingActionButton: fab,
    body: SafeArea(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title, style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w900)),
            if (subtitle != null) Text(subtitle, style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
          ]),
        ),
        Expanded(child: body),
      ]),
    ),
  );
}

/// The five statuses as small dots, each named for screen readers.
class PurchaseDots extends ConsumerWidget {
  const PurchaseDots({super.key, required this.tracker});
  final Json? tracker;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return Row(mainAxisSize: MainAxisSize.min, children: [
      for (final (key, label) in purchaseLanes)
        Builder(builder: (_) {
          final lane = tracker?.obj(key);
          final tone = lane?.str('tone');
          return Semantics(
            label: '${tr(label)}: ${lane?.str('label') ?? '—'}',
            child: Container(
              key: Key('dot-$key'),
              width: 10,
              height: 10,
              margin: const EdgeInsets.only(right: 4),
              decoration: BoxDecoration(color: purchaseToneColor(tone).withValues(alpha: tone == null || tone == 'default' ? .4 : 1), shape: BoxShape.circle),
            ),
          );
        }),
    ]);
  }
}

class PurchaseRequestCard extends ConsumerWidget {
  const PurchaseRequestCard({super.key, required this.row, required this.onChanged, this.showDepartment = true});
  final Json row;
  final Future<void> Function() onChanged;
  final bool showDepartment;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final t = row.obj('tracker');
    final next = t?.obj('next');
    final stage = t?.str('stage');
    return TileCard(
      icon: Iconsax.shopping_cart,
      iconColor: purchaseStageColor(t),
      title: '${row.str('number') ?? ''} · ${purchaseWhat(row)}',
      subtitle: [
        if (showDepartment) row.str('departmentLabel'),
        fmtMoney(row.number('estimatedTotal'), row.str('currency')),
        if (next != null) '${tr('Next')}: ${tr(next.str('action') ?? '')}',
      ].whereType<String>().join(' · '),
      trailing: Column(crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
        Tag(tr(purchaseStageLabels[stage] ?? stage ?? ''), color: purchaseStageColor(t)),
        const SizedBox(height: 6),
        PurchaseDots(tracker: t),
      ]),
      onTap: () async {
        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => PurchaseRequestScreen(id: row.str('id') ?? '')));
        await onChanged();
      },
    );
  }
}

/// My purchase requests: ask Procurement to buy something, and follow it to handover.
class MyPurchaseRequestsScreen extends ConsumerStatefulWidget {
  const MyPurchaseRequestsScreen({super.key, this.asTab = false});
  final bool asTab;

  @override
  ConsumerState<MyPurchaseRequestsScreen> createState() => _MyPurchaseRequestsScreenState();
}

class _MyPurchaseRequestsScreenState extends ConsumerState<MyPurchaseRequestsScreen> {
  String _filter = 'open';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(myPurchaseRequestsProvider);
    Future<void> refresh() async => ref.invalidate(myPurchaseRequestsProvider);
    return procurementPage(
      context,
      asTab: widget.asTab,
      title: tr('My purchase requests'),
      fab: FloatingActionButton.extended(
        onPressed: () async {
          if (await openNewPurchaseRequest(context, ref)) await refresh();
        },
        icon: const Icon(Iconsax.add),
        label: Text(tr('New request')),
      ),
      body: RefreshIndicator(
        onRefresh: refresh,
        child: value.when(
          loading: () => const SkeletonList(),
          error: (e, _) => ErrorView(message: '$e', onRetry: refresh),
          data: (rows) {
            final c = purchaseCounts(rows);
            final shown = rows.where((r) => switch (_filter) {
                  'open' => purchaseOpen(r),
                  'needsYou' => r.obj('tracker')?.obj('next')?.str('who') == 'REQUESTER',
                  'done' => !purchaseOpen(r),
                  _ => true,
                }).toList();
            return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 120), children: [
              FilterPills<String>(
                options: const ['open', 'needsYou', 'done', 'all'],
                value: _filter,
                label: (k) => tr(const {'open': 'Open', 'needsYou': 'Needs you', 'done': 'Finished', 'all': 'All'}[k]!),
                counts: {'open': c['open']!, 'needsYou': c['needsYou']!, 'done': rows.length - c['open']!, 'all': rows.length},
                onChanged: (v) => setState(() => _filter = v),
              ),
              const SizedBox(height: 12),
              if (shown.isEmpty)
                EmptyView(title: rows.isEmpty ? tr('No purchase requests yet') : tr('Nothing here'), subtitle: rows.isEmpty ? tr('Use New request to ask Procurement to buy something.') : null, icon: Iconsax.shopping_cart)
              else
                for (final (i, r) in shown.indexed)
                  Padding(padding: const EdgeInsets.only(bottom: 8), child: PurchaseRequestCard(row: r, onChanged: refresh, showDepartment: false).animateIn(i)),
            ]);
          },
        ),
      ),
    );
  }
}

/// Procurement's queue: every department's requests, for buyers and Stores.
class PurchaseQueueScreen extends ConsumerStatefulWidget {
  const PurchaseQueueScreen({super.key, this.asTab = false, this.initialFilter = 'open', this.initialDepartment, this.category, this.valueSummary = false});
  final bool asTab;

  /// open, late, unassigned, done, all, or a stage (APPROVAL, SOURCING, DELIVERY, HANDOVER).
  final String initialFilter;
  final String? initialDepartment;
  final PurchaseCategory? category;
  final bool valueSummary;

  @override
  ConsumerState<PurchaseQueueScreen> createState() => _PurchaseQueueScreenState();
}

class _PurchaseQueueScreenState extends ConsumerState<PurchaseQueueScreen> {
  late String _filter = widget.initialFilter;
  late String? _department = widget.initialDepartment;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(procurementQueueProvider);
    Future<void> refresh() async => ref.invalidate(procurementQueueProvider);
    return procurementPage(
      context,
      asTab: widget.asTab,
      title: tr('Procurement queue'),
      subtitle: widget.asTab ? tr("Every department's purchase requests and where each one stands") : null,
      body: RefreshIndicator(
        onRefresh: refresh,
        child: value.when(
          loading: () => const SkeletonList(),
          error: (e, _) => ErrorView(message: '$e', onRetry: refresh),
          data: (queue) {
            final department = _department;
            final category = widget.category;
            final rows = queue.where((row) =>
                (!widget.valueSummary || purchaseInValueSummary(row)) &&
                (department == null || purchaseDepartmentLabel(row) == department) &&
                (category == null || purchaseCategory(row).key == category.key)).toList();
            final c = purchaseCounts(rows);
            final unassigned = rows.where((r) => purchaseOpen(r) && r.str('officerId') == null).length;
            final shown = rows.where((r) => switch (_filter) {
                  'open' => purchaseOpen(r),
                  'late' => r.obj('tracker')?['delayed'] == true,
                  'unassigned' => purchaseOpen(r) && r.str('officerId') == null,
                  'done' => !purchaseOpen(r),
                  'all' => true,
                  final stage => r.obj('tracker')?.str('stage') == stage,
                }).toList();
            final stageFilter = const {'open', 'late', 'unassigned', 'done', 'all'}.contains(_filter) ? null : _filter;
            return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
              if (category != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Text(tr(category.label), style: headingStyle(18, color: Theme.of(context).colorScheme.onSurface)),
                ),
              if (department != null)
                Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: InputChip(
                    avatar: const Icon(Iconsax.building_4, size: 16),
                    label: Text(department),
                    onDeleted: () => setState(() => _department = null),
                  ),
                ),
              FilterPills<String>(
                options: [?stageFilter, 'open', 'late', 'unassigned', 'done', 'all'],
                value: _filter,
                label: (k) => tr(const {'open': 'Open', 'late': 'Late', 'unassigned': 'Not assigned', 'done': 'Finished', 'all': 'All'}[k] ?? purchaseStageLabels[k] ?? k),
                counts: {
                  'open': c['open']!, 'late': c['late']!, 'unassigned': unassigned, 'done': rows.length - c['open']!, 'all': rows.length,
                  ?stageFilter: shown.length,
                },
                onChanged: (v) => setState(() => _filter = v),
              ),
              const SizedBox(height: 12),
              if (shown.isEmpty)
                EmptyView(title: tr('No requests here'), icon: Iconsax.box)
              else
                for (final (i, r) in shown.indexed) Padding(padding: const EdgeInsets.only(bottom: 8), child: PurchaseRequestCard(row: r, onChanged: refresh).animateIn(i)),
            ]);
          },
        ),
      ),
    );
  }
}

/// Who the next step waits for, as ' (Fatma, Ben)' or ''.
String _people(Json next) {
  final p = next['people'];
  return p is List && p.isNotEmpty ? ' (${p.join(', ')})' : '';
}

/// One request: progress, the five statuses, what is bought, and the shared timeline.
class PurchaseRequestScreen extends ConsumerWidget {
  const PurchaseRequestScreen({super.key, required this.id});
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(purchaseRequestProvider(id));
    final meta = ref.watch(procurementMetaProvider).value ?? const <String, dynamic>{};
    Future<void> refresh() async => ref.invalidate(purchaseRequestProvider(id));
    final api = ref.read(apiProvider);
    return Scaffold(
      appBar: AppBar(title: Text(value.value?.str('number') ?? tr('Purchase request'))),
      body: RefreshIndicator(
        onRefresh: refresh,
        child: value.when(
          loading: () => const SkeletonList(),
          error: (e, _) => ErrorView(message: '$e', onRetry: refresh),
          data: (r) {
            final t = r.obj('tracker') ?? const <String, dynamic>{};
            final next = t.obj('next');
            final can = r.obj('can') ?? const <String, dynamic>{};
            final scheme = Theme.of(context).colorScheme;
            final muted = TextStyle(color: scheme.onSurfaceVariant, fontSize: 12.5);
            final cur = r.str('currency');
            return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
              Row(children: [
                Expanded(child: Text('${r.str('departmentLabel') ?? ''} · ${r.str('categoryLabel') ?? ''}', style: muted)),
                Tag(tr(purchaseStageLabels[t.str('stage')] ?? ''), color: purchaseStageColor(t)),
              ]),
              const SizedBox(height: 10),
              ClipRRect(
                borderRadius: BorderRadius.circular(6),
                child: LinearProgressIndicator(minHeight: 8, value: (t.number('progressPct') ?? 0) / 100, color: t['delayed'] == true ? Accents.red : Accents.blue),
              ),
              const SizedBox(height: 4),
              Text('${fmtNum(t.number('progressPct') ?? 0, decimals: 0)}%', style: muted),
              if (next != null) ...[
                const SizedBox(height: 10),
                AlertStrip(
                  tone: t['delayed'] == true ? AlertTone.error : AlertTone.info,
                  icon: t['delayed'] == true ? Iconsax.timer_1 : Iconsax.arrow_right_3,
                  message: '${tr('Next')}: ${tr(next.str('action') ?? '')} · ${tr(purchaseWho[next.str('who')] ?? next.str('who') ?? '')}${_people(next)}',
                ),
              ],
              const SizedBox(height: 12),
              SectionCard(
                title: tr('Where it stands'),
                icon: Iconsax.status,
                child: Column(children: [
                  for (final (key, label) in purchaseLanes)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 5),
                      child: Row(children: [
                        Container(width: 10, height: 10, decoration: BoxDecoration(color: purchaseToneColor(t.obj(key)?.str('tone')), shape: BoxShape.circle)),
                        const SizedBox(width: 10),
                        SizedBox(width: 104, child: Text(tr(label), style: const TextStyle(fontWeight: FontWeight.w700))),
                        Expanded(child: Text(t.obj(key)?.str('label') ?? '—', style: TextStyle(color: t.obj(key)?.str('tone') == 'error' ? Accents.red : null))),
                      ]),
                    ),
                ]),
              ),
              const SizedBox(height: 12),
              InfoGrid(children: [
                InfoTile(label: tr('Requested by'), value: r.str('requestedByName') ?? '—', icon: Iconsax.profile_circle),
                InfoTile(label: tr('Procurement officer'), value: r.str('officerName') ?? tr('Not assigned'), icon: Iconsax.user_tick),
                InfoTile(label: tr('Estimated value'), value: r['estimatedTotal'] == null ? '—' : fmtMoney(r.number('estimatedTotal'), cur), icon: Iconsax.wallet_money),
                InfoTile(label: tr('Needed by'), value: r.date('neededBy') == null ? '—' : fmtDate(r.date('neededBy'), lang: tr.lang), icon: Iconsax.calendar_1),
              ]),
              if (r.obj('source')?.str('label') != null) ...[const SizedBox(height: 8), Text('${tr('From')}: ${r.obj('source')!.str('label')}', style: muted)],
              if ((r.str('justification') ?? '').isNotEmpty) ...[const SizedBox(height: 8), Text(r.str('justification')!)],
              const SizedBox(height: 12),
              if (can['assign'] == true && r.str('officerId') == null && purchaseOpen(r))
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: FilledButton.icon(
                    icon: const Icon(Iconsax.user_tick),
                    label: Text(tr('Take it')),
                    onPressed: () async {
                      final messenger = ScaffoldMessenger.of(context);
                      try {
                        await api.post('/procurement/requests/$id/assign', const {});
                        messenger.showSnackBar(SnackBar(content: Text(tr('You are handling it'))));
                      } catch (e) {
                        messenger.showSnackBar(SnackBar(content: Text('$e')));
                      }
                      await refresh();
                    },
                  ),
                ),
              if (can['confirmReceipt'] == true)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: FilledButton.icon(
                    style: FilledButton.styleFrom(backgroundColor: Accents.green),
                    icon: const Icon(Iconsax.tick_circle),
                    label: Text(tr('Confirm receipt')),
                    onPressed: () async {
                      final done = await openFuelForm(
                        context, ref,
                        title: 'Confirm receipt',
                        intro: tr('Confirm you received what you asked for. A fully delivered request closes.'),
                        fields: const [FuelField('note', 'Note', kind: FuelFieldKind.multiline)],
                        submitLabel: 'Confirm',
                        successMessage: 'Receipt confirmed',
                        onSubmit: (v) => api.post('/procurement/requests/$id/confirm-receipt', {'note': ?v['note']}),
                      );
                      if (done) await refresh();
                    },
                  ),
                ),
              const SizedBox(height: 4),
              SectionCard(
                title: tr('What is being bought'),
                icon: Iconsax.box,
                child: Column(children: [
                  for (final l in r.list('lines'))
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 4),
                      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Expanded(child: Text(l.str('description') ?? '', style: const TextStyle(fontWeight: FontWeight.w600))),
                        const SizedBox(width: 8),
                        Text('${fmtNum(l.number('quantity') ?? 0, decimals: 0)} ${l.str('unit') ?? ''}'),
                        if (l['inStock'] != null) ...[
                          const SizedBox(width: 8),
                          Tag('${tr('In store')} ${fmtNum(l.number('inStock') ?? 0, decimals: 0)}', color: (l.number('inStock') ?? 0) >= (l.number('quantity') ?? 0) ? Accents.green : Accents.slate),
                        ],
                      ]),
                    ),
                ]),
              ),
              if (r.list('orders').isNotEmpty) ...[
                const SizedBox(height: 12),
                SectionCard(
                  title: tr('Purchase orders'),
                  icon: Iconsax.receipt_2,
                  child: Column(children: [
                    for (final o in r.list('orders'))
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 4),
                        child: Row(children: [
                          Expanded(child: Text('${o.str('number') ?? ''} · ${o.str('supplierName') ?? ''}', style: const TextStyle(fontWeight: FontWeight.w600))),
                          Text(o.date('expectedAt') == null ? tr('No delivery date') : '${tr('Expected')} ${fmtDate(o.date('expectedAt'), lang: tr.lang)}', style: muted),
                        ]),
                      ),
                  ]),
                ),
              ],
              const SizedBox(height: 12),
              SectionCard(
                title: tr('Activity'),
                icon: Iconsax.message_text,
                trailing: can['comment'] == true
                    ? TextButton.icon(
                        icon: const Icon(Iconsax.message_add, size: 18),
                        label: Text(tr('Comment')),
                        onPressed: () async {
                          final done = await openFuelForm(
                            context, ref,
                            title: 'Add a comment',
                            fields: const [FuelField('body', 'Comment', kind: FuelFieldKind.multiline, required: true)],
                            submitLabel: 'Comment',
                            successMessage: 'Comment added',
                            onSubmit: (v) => api.post('/procurement/requests/$id/comments', {'body': v['body']}),
                          );
                          if (done) await refresh();
                        },
                      )
                    : null,
                child: r.list('timeline').isEmpty
                    ? Text(tr('Nothing yet.'), style: muted)
                    : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                        for (final x in r.list('timeline'))
                          Padding(
                            padding: const EdgeInsets.symmetric(vertical: 6),
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text(
                                x.str('kind') == 'EVENT' ? tr(purchaseEventLabels[x.str('action')] ?? x.str('action') ?? '') : (x.str('by') ?? tr('Someone')),
                                style: const TextStyle(fontWeight: FontWeight.w800),
                              ),
                              if ((x.str('text') ?? '').isNotEmpty) Text(x.str('text')!),
                              for (final a in x.list('attachments')) Text('📎 ${a.str('name') ?? ''}', style: muted),
                              Text([fmtDateTime(x.date('at'), lang: tr.lang), if (x.str('kind') == 'EVENT') x.str('by')].whereType<String>().join(' · '), style: muted),
                            ]),
                          ),
                      ]),
              ),
              if (meta['isProcurement'] == true) ...[
                const SizedBox(height: 12),
                Text(tr('Quotes, orders and goods received are handled in Stores & Procurement on the web.'), style: muted),
              ],
            ]);
          },
        ),
      ),
    );
  }
}

/// Opens the new purchase request sheet; true when a request was sent.
Future<bool> openNewPurchaseRequest(BuildContext context, WidgetRef ref) async {
  final saved = await showActionSheet<bool>(context, title: ref.read(trProvider)('New purchase request'), builder: (_) => const _NewRequestSheet());
  return saved == true;
}

class _Line {
  final what = TextEditingController();
  final unit = TextEditingController();
  final qty = TextEditingController();
  final cost = TextEditingController();
  void dispose() {
    what.dispose();
    unit.dispose();
    qty.dispose();
    cost.dispose();
  }
}

class _NewRequestSheet extends ConsumerStatefulWidget {
  const _NewRequestSheet();

  @override
  ConsumerState<_NewRequestSheet> createState() => _NewRequestSheetState();
}

class _NewRequestSheetState extends ConsumerState<_NewRequestSheet> with SheetSubmit {
  String? _department;
  String _category = 'OTHER';
  String _urgency = 'NORMAL';
  DateTime? _neededBy;
  final _why = TextEditingController();
  final _lines = [_Line()];

  @override
  void dispose() {
    _why.dispose();
    for (final l in _lines) {
      l.dispose();
    }
    super.dispose();
  }

  double get _total => _lines.fold(0, (t, l) => t + (double.tryParse(l.qty.text) ?? 0) * (double.tryParse(l.cost.text) ?? 0));

  void _submit() {
    final tr = ref.read(trProvider);
    final lines = <Json>[];
    for (final l in _lines) {
      final q = double.tryParse(l.qty.text.trim());
      final c = double.tryParse(l.cost.text.trim());
      if (l.what.text.trim().isEmpty) return fail(tr('Say what is needed on each line'));
      if (q == null || q <= 0) return fail(tr('Each quantity must be more than zero'));
      if (c == null || c < 0) return fail(tr('Enter the estimated unit cost of each line'));
      lines.add({'description': l.what.text.trim(), if (l.unit.text.trim().isNotEmpty) 'unit': l.unit.text.trim(), 'quantity': q, 'estUnitCost': c});
    }
    if (_why.text.trim().length < 5) return fail(tr('Say why it is needed'));
    submitWith(
      () => ref.read(apiProvider).post('/procurement/requests', {
        'requestingDepartment': ?_department,
        'category': _category,
        'urgency': _urgency,
        'justification': _why.text.trim(),
        if (_neededBy != null) 'neededBy': '${_neededBy!.year}-${_neededBy!.month.toString().padLeft(2, '0')}-${_neededBy!.day.toString().padLeft(2, '0')}',
        'lines': lines,
      }),
      successMessage: tr('Sent for approval'),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final meta = ref.watch(procurementMetaProvider);
    final m = meta.value ?? const <String, dynamic>{};
    _department ??= m.str('myDepartment');
    final departments = m.list('departments');
    final categories = m.list('categories');
    final label = TextStyle(fontWeight: FontWeight.w700, color: Theme.of(context).colorScheme.onSurface);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      AlertStrip(message: tr('It is approved first, then Procurement sources and buys it. You can follow every step here.')),
      const SizedBox(height: 14),
      if (meta.isLoading) const LinearProgressIndicator(),
      if (departments.isNotEmpty) ...[
        Text(tr('For department'), style: label),
        const SizedBox(height: 8),
        ChoicePills<String>(
          options: departments.map((d) => d.str('value') ?? '').toList(),
          value: _department,
          label: (v) => departments.firstWhere((d) => d.str('value') == v).str('label') ?? v,
          onChanged: (v) => setState(() => _department = v),
        ),
        const SizedBox(height: 14),
      ],
      if (categories.isNotEmpty) ...[
        Text(tr('Category'), style: label),
        const SizedBox(height: 8),
        ChoicePills<String>(
          options: categories.map((c) => c.str('value') ?? '').toList(),
          value: _category,
          label: (v) => categories.firstWhere((c) => c.str('value') == v).str('label') ?? v,
          onChanged: (v) => setState(() => _category = v),
        ),
        const SizedBox(height: 14),
      ],
      for (final (i, l) in _lines.indexed) ...[
        Row(children: [
          Expanded(child: Text('${tr('Item')} ${i + 1}', style: label)),
          if (_lines.length > 1)
            IconButton(
              tooltip: tr('Remove'),
              icon: const Icon(Iconsax.trash, size: 18),
              onPressed: () => setState(() => _lines.removeAt(i).dispose()),
            ),
        ]),
        TextField(key: Key('what-$i'), controller: l.what, decoration: InputDecoration(labelText: tr('What is needed'))),
        const SizedBox(height: 8),
        Row(children: [
          Expanded(child: TextField(key: Key('qty-$i'), controller: l.qty, keyboardType: const TextInputType.numberWithOptions(decimal: true), onChanged: (_) => setState(() {}), decoration: InputDecoration(labelText: tr('Quantity')))),
          const SizedBox(width: 8),
          Expanded(child: TextField(controller: l.unit, decoration: InputDecoration(labelText: tr('Unit')))),
          const SizedBox(width: 8),
          Expanded(child: TextField(key: Key('cost-$i'), controller: l.cost, keyboardType: const TextInputType.numberWithOptions(decimal: true), onChanged: (_) => setState(() {}), decoration: InputDecoration(labelText: tr('Est. unit cost')))),
        ]),
        const SizedBox(height: 10),
      ],
      // Wraps on a narrow phone: a big total goes under the button rather than off the screen.
      Wrap(alignment: WrapAlignment.spaceBetween, crossAxisAlignment: WrapCrossAlignment.center, runSpacing: 4, children: [
        TextButton.icon(icon: const Icon(Iconsax.add, size: 18), label: Text(tr('Add an item')), onPressed: () => setState(() => _lines.add(_Line()))),
        Text('${tr('Estimated total')}: ${fmtMoney(_total)}', style: const TextStyle(fontWeight: FontWeight.w800)),
      ]),
      const SizedBox(height: 8),
      TextField(key: const Key('why'), controller: _why, minLines: 2, maxLines: 5, decoration: InputDecoration(labelText: '${tr('Why it is needed')} *')),
      const SizedBox(height: 14),
      Text(tr('Urgency'), style: label),
      const SizedBox(height: 8),
      ChoicePills<String>(
        options: const ['NORMAL', 'URGENT', 'EMERGENCY'],
        value: _urgency,
        label: (v) => tr(const {'NORMAL': 'Normal', 'URGENT': 'Urgent', 'EMERGENCY': 'Emergency'}[v]!),
        onChanged: (v) => setState(() => _urgency = v),
      ),
      const SizedBox(height: 12),
      OutlinedButton.icon(
        icon: const Icon(Iconsax.calendar_1, size: 18),
        label: Text(_neededBy == null ? tr('Needed by (optional)') : '${tr('Needed by')} ${fmtDate(_neededBy, lang: tr.lang)}'),
        onPressed: () async {
          final today = DateUtils.dateOnly(DateTime.now());
          final picked = await showDatePicker(context: context, firstDate: today, lastDate: today.add(const Duration(days: 366)), initialDate: _neededBy ?? today);
          if (picked != null) setState(() => _neededBy = picked);
        },
      ),
      const SizedBox(height: 14),
      submitArea(tr('Send for approval'), _submit),
    ]);
  }
}
