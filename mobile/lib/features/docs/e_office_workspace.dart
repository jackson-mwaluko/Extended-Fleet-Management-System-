import 'dart:async';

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
import 'e_office.dart';
import 'e_office_workflows.dart';

/// My Workspace on the phone (E-Office spec §14, §19): my day — what waits for
/// me, today's calendar, documents to sign, my tasks, what is coming up and
/// notices — and search across E-Office. Rows open the phone screens; what the
/// phone cannot open says so.

final officeWorkspaceProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/doc-centre/workspace', cache: false));
});

const _eventLabels = {'APPOINTMENT': 'Appointment', 'MEETING': 'Meeting', 'RESERVATION': 'Booking', 'TASK': 'Task due', 'TODO': 'Reminder'};

String eventLinkOf(Json e) => switch (e.str('kind')) {
      'APPOINTMENT' => '/doc-centre/appointments?open=${e.str('id')}',
      'TASK' => '/doc-centre/tasks?open=${e.str('id')}',
      'RESERVATION' => '/doc-centre/reservations?open=${e.str('id')}',
      'MEETING' => '/doc-centre/meetings?open=${e.str('id')}',
      _ => '/doc-centre/tasks',
    };

void _open(BuildContext context, WidgetRef ref, String? link) {
  if (link == null) return;
  final tr = ref.read(trProvider);
  if (!openOfficeLink(context, Uri.parse(link), ref.read(sessionProvider))) showMessage(context, tr('Open this one on the web.'));
}

class OfficeWorkspaceScreen extends ConsumerWidget {
  const OfficeWorkspaceScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(officeWorkspaceProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('My Workspace')), actions: [
        IconButton(tooltip: tr('Search'), icon: const Icon(Iconsax.search_normal_1), onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const OfficeSearchScreen()))),
      ]),
      body: AsyncBody<Json>(
        value: value,
        onRefresh: () async => ref.invalidate(officeWorkspaceProvider),
        builder: (d) {
          final counts = d.obj('counts') ?? const <String, dynamic>{};
          final signing = d.obj('signing') ?? const <String, dynamic>{};
          final tasks = d.obj('tasks');
          final notices = d.obj('notices');
          Widget stat(String label, num? n, Color color, String link) => Expanded(
                child: Pressable(
                  onTap: () => _open(context, ref, link),
                  child: Container(
                    padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 8),
                    decoration: BoxDecoration(color: color.withValues(alpha: .10), borderRadius: BorderRadius.circular(18)),
                    child: Column(children: [
                      Text('${(n ?? 0).toInt()}', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w900, color: color)),
                      Text(label, textAlign: TextAlign.center, maxLines: 2, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12)),
                    ]),
                  ),
                ),
              );
          Widget rows(List<Json> list, String empty, Widget Function(Json) tile) => list.isEmpty
              ? Padding(padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6), child: Text(tr(empty), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)))
              : Column(children: [for (final r in list) Padding(padding: const EdgeInsets.only(bottom: 8), child: tile(r))]);

          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 32), children: [
            Text(d.str('greeting') ?? '', style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900)),
            Text(fmtDate(DateTime.tryParse('${d.str('date')}T12:00:00'), lang: tr.lang), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
            const SizedBox(height: 12),
            Row(children: [
              stat(tr('Waiting for me'), counts['total'] as num?, Accents.blue, '/doc-centre/action-centre'),
              const SizedBox(width: 8),
              stat(tr('Overdue'), counts['overdue'] as num?, Accents.red, '/doc-centre/action-centre'),
              const SizedBox(width: 8),
              stat(tr('To sign'), signing['total'] as num?, Accents.amber, '/doc-centre/action-centre'),
            ]),
            SectionHeader(tr('Waiting for me'), action: tr('All'), onAction: () => _open(context, ref, '/doc-centre/action-centre')),
            rows(d.list('actions'), 'Nothing is waiting for you.', (it) => TileCard(
                  icon: actionIcon(it.str('category')),
                  iconColor: it['overdue'] == true ? Accents.red : actionColor(it.str('category')),
                  title: it.str('title') ?? '',
                  subtitle: tr(it.str('what') ?? ''),
                  trailing: it['overdue'] == true ? Tag(tr('Overdue'), color: Accents.red) : null,
                  onTap: () => _open(context, ref, it.str('link')),
                )),
            SectionHeader(tr('Today')),
            rows(d.list('today'), 'Nothing in your calendar today.', (e) => TileCard(
                  icon: Iconsax.calendar_1,
                  iconColor: Accents.teal,
                  title: e.str('title') ?? '',
                  subtitle: [tr(_eventLabels[e.str('kind')] ?? ''), if (e.date('start') != null) fmtDateTime(e.date('start')!.toLocal(), lang: tr.lang)].join(' · '),
                  onTap: () => _open(context, ref, eventLinkOf(e)),
                )),
            SectionHeader(tr('Documents to sign')),
            rows((signing['rows'] as List? ?? const []).map((x) => asJson(x)).toList(), 'No documents wait for your signature.', (s) => TileCard(
                  icon: Iconsax.edit_2,
                  iconColor: Accents.amber,
                  title: s.str('title') ?? '',
                  subtitle: [s.str('number'), s.str('requester')].whereType<String>().join(' · '),
                  onTap: () => _open(context, ref, '/doc-centre/documents/${s.str('id')}'),
                )),
            if (tasks != null) ...[
              SectionHeader(tr('My tasks'), action: tr('All'), onAction: () => _open(context, ref, '/doc-centre/tasks')),
              rows((tasks['rows'] as List? ?? const []).map((x) => asJson(x)).toList(), 'No open tasks.', (t) => TileCard(
                    icon: Iconsax.task_square,
                    iconColor: t['overdue'] == true ? Accents.red : Accents.violet,
                    title: t.str('title') ?? '',
                    subtitle: [t.str('number'), if (t.date('dueDate') != null) '${tr('Due')} ${fmtDate(t.date('dueDate')!, lang: tr.lang)}'].whereType<String>().join(' · '),
                    onTap: () => _open(context, ref, '/doc-centre/tasks?open=${t.str('id')}'),
                  )),
            ],
            SectionHeader(tr('Coming up')),
            rows(d.list('upcoming'), 'Nothing booked for the coming week.', (e) => TileCard(
                  icon: Iconsax.calendar_tick,
                  iconColor: Accents.blue,
                  title: e.str('title') ?? '',
                  subtitle: [tr(_eventLabels[e.str('kind')] ?? ''), if (e.date('start') != null) fmtDateTime(e.date('start')!.toLocal(), lang: tr.lang)].join(' · '),
                  onTap: () => _open(context, ref, eventLinkOf(e)),
                )),
            if (notices != null) ...[
              SectionHeader(tr('Notices'), action: tr('All'), onAction: () => _open(context, ref, '/doc-centre/notices')),
              rows((notices['rows'] as List? ?? const []).map((x) => asJson(x)).toList(), 'No notices for you.', (n) {
                final mine = n.obj('mine');
                final ack = n['requiresAck'] == true && mine?['acknowledgedAt'] == null;
                return TileCard(
                  icon: Iconsax.notification_bing,
                  iconColor: Accents.green,
                  title: n.str('title') ?? '',
                  subtitle: n.date('publishedAt') != null ? fmtDate(n.date('publishedAt')!, lang: tr.lang) : null,
                  trailing: ack ? Tag(tr('Acknowledge'), color: Accents.amber) : null,
                  onTap: () => _open(context, ref, '/doc-centre/notices?open=${n.str('id')}'),
                );
              }),
            ],
          ]);
        },
      ),
    );
  }
}

/* ── Search ─────────────────────────────────────────────────────────────── */

class OfficeSearchScreen extends ConsumerStatefulWidget {
  const OfficeSearchScreen({super.key});
  @override
  ConsumerState<OfficeSearchScreen> createState() => _OfficeSearchScreenState();
}

class _OfficeSearchScreenState extends ConsumerState<OfficeSearchScreen> {
  final text = TextEditingController();
  Timer? debounce;
  Json? data;
  String? error;
  bool busy = false;
  int seq = 0;

  @override
  void dispose() {
    debounce?.cancel();
    text.dispose();
    super.dispose();
  }

  void changed(String v) {
    debounce?.cancel();
    debounce = Timer(const Duration(milliseconds: 400), () => run(v.trim()));
  }

  Future<void> run(String q) async {
    final mine = ++seq;
    if (q.length < 2) {
      setState(() { data = null; error = null; busy = false; });
      return;
    }
    setState(() => busy = true);
    try {
      final r = asJson(await ref.read(apiProvider).get('/doc-centre/search', query: {'q': q}, cache: false));
      if (mounted && mine == seq) setState(() { data = r; error = null; busy = false; });
    } catch (e) {
      if (mounted && mine == seq) setState(() { error = e.toString(); busy = false; });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final groups = (data?.list('groups') ?? const <Json>[]).where((g) => (g.number('total') ?? 0) > 0).toList();
    return Scaffold(
      appBar: AppBar(title: Text(tr('Search E-Office'))),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 32), children: [
        TextField(
          controller: text,
          autofocus: true,
          onChanged: changed,
          textInputAction: TextInputAction.search,
          onSubmitted: (v) => run(v.trim()),
          decoration: InputDecoration(prefixIcon: const Icon(Iconsax.search_normal_1), hintText: tr('Title, subject or reference number')),
        ),
        const SizedBox(height: 12),
        if (busy) const Center(child: Padding(padding: EdgeInsets.all(24), child: CircularProgressIndicator())),
        if (error != null) Text(error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
        if (!busy && data == null && error == null) EmptyView(title: tr('Search E-Office'), subtitle: tr('Type at least two letters, or a reference number.'), icon: Iconsax.search_normal_1),
        if (!busy && data != null && groups.isEmpty) EmptyView(title: tr('Nothing found'), subtitle: tr('Nothing you can open matches your search.'), icon: Iconsax.search_status),
        if (!busy)
          for (final g in groups) ...[
            SectionHeader(tr(g.str('label') ?? ''), count: (g.number('total') ?? 0).toInt()),
            for (final r in g.list('rows'))
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: TileCard(
                  icon: Iconsax.document_text,
                  iconColor: Accents.blue,
                  title: r.str('title') ?? '',
                  subtitle: [r.str('ref'), if (r.date('date') != null) fmtDate(r.date('date')!, lang: tr.lang)].whereType<String>().join(' · '),
                  onTap: () => _open(context, ref, r.str('link')),
                ),
              ),
          ],
      ]),
    );
  }
}
