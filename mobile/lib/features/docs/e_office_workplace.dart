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
import 'e_office_workflows.dart';

/// E-Office workplace on the phone: the knowledge centre (policies and SOPs to
/// read and acknowledge), booking rooms, equipment and pool vehicles, and my
/// visitors (told when they arrive; "I'm coming" to reception).

String _when(DateTime? d, String lang) => d == null ? '—' : fmtDateTime(d.toLocal(), lang: lang);

Future<void> _run(BuildContext context, WidgetRef ref, Future<void> Function() fn, String done) async {
  final tr = ref.read(trProvider);
  try {
    await fn();
    if (context.mounted) showMessage(context, tr(done));
  } catch (e) {
    if (context.mounted) showMessage(context, e.toString(), error: true);
  }
}

/* ── Knowledge centre ───────────────────────────────────────────────────── */

const kbCategoryLabels = {
  'POLICY': 'Policy', 'SOP': 'SOP', 'HANDBOOK': 'Employee handbook', 'GUIDELINE': 'Guideline', 'TRAINING': 'Training',
  'FORM': 'Form', 'TEMPLATE': 'Template', 'DIRECTIVE': 'Directive', 'FAQ': 'FAQ',
};

final kbLibraryProvider = FutureProvider.autoDispose.family<Json, String>((ref, filter) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/doc-centre/knowledge', query: {
    if (filter == 'pending') 'pending': 'true',
    if (filter != 'pending' && filter != 'all') 'category': filter,
  }, cache: false));
});
final kbDocProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async => asJson(await ref.watch(apiProvider).get('/doc-centre/knowledge/$id', cache: false)));

class KnowledgeScreen extends ConsumerStatefulWidget {
  const KnowledgeScreen({super.key, this.initial = 'all'});
  final String initial;
  @override
  ConsumerState<KnowledgeScreen> createState() => _KnowledgeScreenState();
}

class _KnowledgeScreenState extends ConsumerState<KnowledgeScreen> {
  late String filter = widget.initial;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(kbLibraryProvider(filter));
    return Scaffold(
      appBar: AppBar(title: Text(tr('Policies & SOPs'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
          child: SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: ChoicePills<String>(
              options: const ['all', 'pending', 'POLICY', 'SOP', 'HANDBOOK', 'FORM', 'GUIDELINE'],
              value: filter,
              label: (f) => tr(switch (f) { 'all' => 'All', 'pending' => 'To acknowledge', _ => kbCategoryLabels[f]! }),
              onChanged: (f) => setState(() => filter = f),
            ),
          ),
        ),
        Expanded(
          child: AsyncBody<Json>(
            value: value,
            onRefresh: () async => ref.invalidate(kbLibraryProvider(filter)),
            builder: (data) {
              final rows = data.list('rows');
              if (rows.isEmpty) return ListView(children: [EmptyView(title: tr(filter == 'pending' ? 'Nothing to acknowledge' : 'Nothing here yet'), subtitle: tr('Published policies, procedures and forms for you appear here.'), icon: Iconsax.book)]);
              return ListView.separated(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
                itemCount: rows.length,
                separatorBuilder: (_, _) => const SizedBox(height: 10),
                itemBuilder: (_, i) {
                  final d = rows[i];
                  final pending = d.obj('ack')?['pending'] == true;
                  return TileCard(
                    icon: Iconsax.book,
                    iconColor: pending ? Accents.amber : Accents.teal,
                    title: d.str('title') ?? '',
                    subtitle: '${tr(kbCategoryLabels[d.str('category')] ?? '')} · v${(d.number('publishedVersion') ?? 1).toInt()} · ${d.str('number') ?? ''}',
                    trailing: pending ? Tag(tr('Acknowledge'), color: Accents.amber) : null,
                    onTap: () async {
                      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => KnowledgeDocScreen(id: d.str('id')!)));
                      ref.invalidate(kbLibraryProvider);
                    },
                  );
                },
              );
            },
          ),
        ),
      ]),
    );
  }
}

class KnowledgeDocScreen extends ConsumerStatefulWidget {
  const KnowledgeDocScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<KnowledgeDocScreen> createState() => _KnowledgeDocScreenState();
}

class _KnowledgeDocScreenState extends ConsumerState<KnowledgeDocScreen> {
  bool busy = false;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(kbDocProvider(widget.id));
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Policies & SOPs'))),
      body: AsyncBody<Json>(
        value: value,
        onRefresh: () async => ref.invalidate(kbDocProvider(widget.id)),
        builder: (d) {
          final can = d.obj('can') ?? const <String, dynamic>{};
          final current = d.obj('current');
          final ack = d.obj('ack');
          return ListView(padding: const EdgeInsets.all(16), children: [
            Wrap(spacing: 6, runSpacing: 6, children: [
              Tag(tr(kbCategoryLabels[d.str('category')] ?? ''), color: Accents.teal),
              if (ack != null) Tag(ack['at'] != null ? tr('Acknowledged') : tr('Acknowledgement needed'), color: ack['at'] != null ? Accents.green : Accents.amber),
            ]),
            const SizedBox(height: 10),
            Text(d.str('title') ?? '', style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800)),
            const SizedBox(height: 4),
            Text('${d.str('number') ?? ''} · v${(d.number('publishedVersion') ?? 1).toInt()} · ${tr('Takes effect')} ${d.date('effectiveDate') == null ? '—' : fmtDate(d.date('effectiveDate')!, lang: tr.lang)}',
                style: TextStyle(fontSize: 12.5, color: scheme.onSurfaceVariant)),
            if (d.str('summary') != null) ...[const SizedBox(height: 12), Text(d.str('summary')!, style: TextStyle(color: scheme.onSurfaceVariant))],
            const SizedBox(height: 16),
            if (current == null) Text(tr('Not published yet.')) else SelectableText(current.str('body') ?? '', style: const TextStyle(fontSize: 15.5, height: 1.55)),
            if (current != null && current.list('files').isNotEmpty) ...[
              const SizedBox(height: 16),
              Text('${tr('Attachments')}: ${current.list('files').map((f) => f.str('name')).join(', ')}', style: TextStyle(color: scheme.onSurfaceVariant)),
              Text(tr('Open attachments on the web.'), style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
            ],
            const SizedBox(height: 24),
            if (can['acknowledge'] == true)
              GradientButton(
                label: tr('I have read and understood'),
                icon: Iconsax.tick_circle,
                onPressed: busy
                    ? null
                    : () async {
                        setState(() => busy = true);
                        await _run(context, ref, () async {
                          await ref.read(apiProvider).post('/doc-centre/knowledge/${widget.id}/acknowledge');
                          ref.invalidate(kbDocProvider(widget.id));
                          ref.invalidate(actionCentreProvider);
                        }, 'Acknowledged');
                        if (mounted) setState(() => busy = false);
                      },
              ),
            if (can['decide'] == true || can['edit'] == true) Padding(padding: const EdgeInsets.only(top: 12), child: Text(tr('Approve or change it on the web.'), style: TextStyle(color: scheme.onSurfaceVariant))),
          ]);
        },
      ),
    );
  }
}

/* ── Rooms, equipment and vehicles ──────────────────────────────────────── */

const resourceKindLabels = {
  'MEETING_ROOM': 'Meeting room', 'BOARDROOM': 'Boardroom', 'TRAINING_ROOM': 'Training room', 'PROJECTOR': 'Projector',
  'PRESENTATION': 'Presentation equipment', 'EQUIPMENT': 'Equipment', 'VEHICLE': 'Pool vehicle', 'OTHER': 'Other',
};
const reservationStatusLabels = {'PENDING': 'Waiting for approval', 'CONFIRMED': 'Confirmed', 'REJECTED': 'Turned down', 'CANCELLED': 'Cancelled', 'COMPLETED': 'Done'};
Color reservationColor(String? s) => switch (s) { 'CONFIRMED' || 'COMPLETED' => Accents.green, 'PENDING' => Accents.amber, 'REJECTED' => Accents.red, _ => Colors.grey };

final reservationListProvider = FutureProvider.autoDispose.family<Json, String>((ref, box) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/doc-centre/reservations', query: {'box': box}, cache: false));
});
final reservationProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async => asJson(await ref.watch(apiProvider).get('/doc-centre/reservations/$id', cache: false)));
final resourceListProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/doc-centre/resources', cache: false));
});

class ReservationsScreen extends ConsumerStatefulWidget {
  const ReservationsScreen({super.key, this.initialBox = 'upcoming'});
  final String initialBox;
  @override
  ConsumerState<ReservationsScreen> createState() => _ReservationsScreenState();
}

class _ReservationsScreenState extends ConsumerState<ReservationsScreen> {
  late String box = widget.initialBox;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(reservationListProvider(box));
    return Scaffold(
      appBar: AppBar(title: Text(tr('My reservations'))),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () async {
          await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const BookResourceScreen()));
          ref.invalidate(reservationListProvider);
        },
        icon: const Icon(Iconsax.add),
        label: Text(tr('Book')),
      ),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
          child: ChoicePills<String>(options: const ['upcoming', 'past', 'approve'], value: box, label: (b) => tr(switch (b) { 'past' => 'Past', 'approve' => 'To approve', _ => 'Coming up' }), onChanged: (b) => setState(() => box = b)),
        ),
        Expanded(
          child: AsyncBody<Json>(
            value: value,
            onRefresh: () async => ref.invalidate(reservationListProvider(box)),
            builder: (data) {
              final rows = data.list('rows');
              if (rows.isEmpty) return ListView(children: [EmptyView(title: tr('No bookings here'), subtitle: tr('Book a room, equipment or a pool vehicle with Book.'), icon: Iconsax.calendar_1)]);
              return ListView.separated(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 96),
                itemCount: rows.length,
                separatorBuilder: (_, _) => const SizedBox(height: 10),
                itemBuilder: (_, i) {
                  final b = rows[i];
                  return TileCard(
                    icon: b.obj('resource')?.str('kind') == 'VEHICLE' ? Iconsax.car : Iconsax.building,
                    iconColor: reservationColor(b.str('status')),
                    title: b.obj('resource')?.str('name') ?? '',
                    subtitle: '${b.str('title') ?? ''} · ${_when(b.date('startsAt'), tr.lang)}${box == 'approve' ? ' · ${b.obj('by')?.str('name') ?? ''}' : ''}',
                    trailing: Tag(tr(reservationStatusLabels[b.str('status')] ?? ''), color: reservationColor(b.str('status'))),
                    onTap: () async {
                      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ReservationScreen(id: b.str('id')!)));
                      ref.invalidate(reservationListProvider);
                    },
                  );
                },
              );
            },
          ),
        ),
      ]),
    );
  }
}

class ReservationScreen extends ConsumerStatefulWidget {
  const ReservationScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<ReservationScreen> createState() => _ReservationScreenState();
}

class _ReservationScreenState extends ConsumerState<ReservationScreen> {
  final note = TextEditingController();
  bool busy = false;

  @override
  void dispose() {
    note.dispose();
    super.dispose();
  }

  Future<void> _act(String path, Map<String, dynamic> body, String done) async {
    setState(() => busy = true);
    await _run(context, ref, () async {
      await ref.read(apiProvider).post('/doc-centre/reservations/${widget.id}/$path', body);
      ref.invalidate(reservationProvider(widget.id));
      ref.invalidate(actionCentreProvider);
      note.clear();
    }, done);
    if (mounted) setState(() => busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(reservationProvider(widget.id));
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Booking'))),
      body: AsyncBody<Json>(
        value: value,
        onRefresh: () async => ref.invalidate(reservationProvider(widget.id)),
        builder: (b) {
          final can = b.obj('can') ?? const <String, dynamic>{};
          final res = b.obj('resource') ?? const <String, dynamic>{};
          return ListView(padding: const EdgeInsets.all(16), children: [
            Tag(tr(reservationStatusLabels[b.str('status')] ?? ''), color: reservationColor(b.str('status'))),
            const SizedBox(height: 10),
            Text(res.str('name') ?? '', style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800)),
            Text('${tr(resourceKindLabels[res.str('kind')] ?? '')}${res.str('location') != null ? ' · ${res.str('location')}' : ''}', style: TextStyle(color: scheme.onSurfaceVariant)),
            const SizedBox(height: 16),
            InfoTile(label: tr('For'), value: b.str('title') ?? '', icon: Iconsax.note_text),
            const SizedBox(height: 8),
            InfoTile(label: tr('From'), value: _when(b.date('startsAt'), tr.lang), icon: Iconsax.clock),
            const SizedBox(height: 8),
            InfoTile(label: tr('Until'), value: _when(b.date('endsAt'), tr.lang), icon: Iconsax.clock),
            const SizedBox(height: 8),
            InfoTile(label: tr('Booked by'), value: b.obj('by')?.str('name') ?? '', icon: Iconsax.user),
            if (b.str('decisionNote') != null) ...[const SizedBox(height: 8), Text('${tr('Note')}: ${b.str('decisionNote')}')],
            const SizedBox(height: 20),
            if (can['decide'] == true || can['cancel'] == true) TextField(controller: note, decoration: InputDecoration(labelText: tr('Note (needed to turn it down)'))),
            const SizedBox(height: 12),
            if (can['decide'] == true) ...[
              GradientButton(label: tr('Approve'), icon: Iconsax.tick_circle, onPressed: busy ? null : () => _act('decide', {'approve': true, if (note.text.trim().isNotEmpty) 'note': note.text.trim()}, 'Approved')),
              const SizedBox(height: 8),
              OutlinedButton(onPressed: busy ? null : () => note.text.trim().isEmpty ? showMessage(context, tr('Write why first.'), error: true) : _act('decide', {'approve': false, 'note': note.text.trim()}, 'Turned down'), child: Text(tr('Turn down'))),
            ],
            if (can['cancel'] == true)
              TextButton(onPressed: busy ? null : () => _act('cancel', {if (note.text.trim().isNotEmpty) 'reason': note.text.trim()}, 'Cancelled'), child: Text(tr('Cancel the booking'), style: const TextStyle(color: Colors.red))),
          ]);
        },
      ),
    );
  }
}

/// Choose a room, equipment or vehicle, then a time.
class BookResourceScreen extends ConsumerStatefulWidget {
  const BookResourceScreen({super.key});
  @override
  ConsumerState<BookResourceScreen> createState() => _BookResourceScreenState();
}

class _BookResourceScreenState extends ConsumerState<BookResourceScreen> {
  Json? resource;
  final title = TextEditingController();
  DateTime day = DateTime.now();
  DateTime? endDay;
  TimeOfDay from = const TimeOfDay(hour: 9, minute: 0);
  TimeOfDay to = const TimeOfDay(hour: 10, minute: 0);
  List<Json>? taken;
  String? warning;
  bool busy = false;

  @override
  void dispose() {
    title.dispose();
    super.dispose();
  }

  bool get vehicle => resource?.str('kind') == 'VEHICLE';
  DateTime _at(DateTime d, TimeOfDay t) => DateTime(d.year, d.month, d.day, t.hour, t.minute);
  DateTime get start => _at(day, from);
  DateTime get end => _at(vehicle ? (endDay ?? day) : day, to);
  String _iso(DateTime d) => '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  Future<void> _loadTaken() async {
    if (resource == null) return;
    setState(() => taken = null);
    try {
      final r = asJson(await ref.read(apiProvider).get('/doc-centre/resources/${resource!.str('id')}/availability', query: {'date': _iso(day), 'days': vehicle ? 7 : 1}, cache: false));
      if (mounted) setState(() { taken = r.list('taken'); warning = r.str('vehicle'); });
    } catch (_) {
      if (mounted) setState(() => taken = const []);
    }
  }

  bool get clash => (taken ?? const []).any((t) => (t.date('start')?.isBefore(end) ?? false) && (t.date('end')?.isAfter(start) ?? false));

  Future<void> _book() async {
    final tr = ref.read(trProvider);
    setState(() => busy = true);
    try {
      final r = asJson(await ref.read(apiProvider).post('/doc-centre/reservations', {
        'resourceId': resource!.str('id'), 'title': title.text.trim(), 'startsAt': start.toUtc().toIso8601String(), 'endsAt': end.toUtc().toIso8601String(), 'repeat': 'NONE',
      }));
      if (mounted) {
        showMessage(context, tr(r.str('status') == 'PENDING' ? 'Sent for approval' : 'Booked'));
        Navigator.of(context).pop();
      }
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    if (resource == null) {
      final value = ref.watch(resourceListProvider);
      return Scaffold(
        appBar: AppBar(title: Text(tr('Book a room or resource'))),
        body: AsyncBody<List<Json>>(
          value: value,
          onRefresh: () async => ref.invalidate(resourceListProvider),
          builder: (rows) {
            if (rows.isEmpty) return ListView(children: [EmptyView(title: tr('Nothing to book here'), subtitle: tr('Your administrators add rooms, equipment and pool vehicles on the web.'), icon: Iconsax.building)]);
            return ListView.separated(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
              itemCount: rows.length,
              separatorBuilder: (_, _) => const SizedBox(height: 10),
              itemBuilder: (_, i) {
                final r = rows[i];
                return TileCard(
                  icon: r.str('kind') == 'VEHICLE' ? Iconsax.car : Iconsax.building,
                  iconColor: r.str('kind') == 'VEHICLE' ? Accents.amber : Accents.blue,
                  title: r.str('name') ?? '',
                  subtitle: [tr(resourceKindLabels[r.str('kind')] ?? ''), if (r.str('location') != null) r.str('location')!, if (r.number('capacity') != null) '${r.number('capacity')!.toInt()} ${tr('people')}'].join(' · '),
                  trailing: r['needsApproval'] == true ? Tag(tr('Needs approval'), color: Accents.amber) : null,
                  onTap: () {
                    setState(() => resource = r);
                    _loadTaken();
                  },
                );
              },
            );
          },
        ),
      );
    }
    String hm(TimeOfDay t) => '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
    final ready = title.text.trim().isNotEmpty && end.isAfter(start) && !clash && !busy;
    return Scaffold(
      appBar: AppBar(title: Text(resource!.str('name') ?? ''), leading: IconButton(icon: const Icon(Icons.arrow_back), onPressed: () => setState(() => resource = null))),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        if (resource!['needsApproval'] == true) Text(tr('An administrator approves bookings of this one.'), style: TextStyle(color: scheme.onSurfaceVariant)),
        if (warning != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(warning!, style: const TextStyle(color: Colors.orange))),
        const SizedBox(height: 12),
        TextField(controller: title, onChanged: (_) => setState(() {}), decoration: InputDecoration(labelText: tr('What it is for'))),
        const SizedBox(height: 12),
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: const Icon(Iconsax.calendar_1),
          title: Text(vehicle ? tr('Collect on') : tr('Date')),
          subtitle: Text(fmtDate(day, lang: tr.lang)),
          onTap: () async {
            final now = DateTime.now();
            final d = await showDatePicker(context: context, firstDate: DateTime(now.year, now.month, now.day), lastDate: now.add(const Duration(days: 365)), initialDate: day);
            if (d != null) {
              setState(() { day = d; if (endDay != null && endDay!.isBefore(d)) endDay = d; });
              _loadTaken();
            }
          },
        ),
        if (vehicle)
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Iconsax.calendar_tick),
            title: Text(tr('Return on')),
            subtitle: Text(fmtDate(endDay ?? day, lang: tr.lang)),
            onTap: () async {
              final d = await showDatePicker(context: context, firstDate: day, lastDate: day.add(const Duration(days: 30)), initialDate: endDay ?? day);
              if (d != null) setState(() => endDay = d);
            },
          ),
        Row(children: [
          Expanded(child: ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Iconsax.clock), title: Text(tr('From')), subtitle: Text(hm(from)), onTap: () async {
            final t = await showTimePicker(context: context, initialTime: from);
            if (t != null) setState(() => from = t);
          })),
          Expanded(child: ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Iconsax.clock), title: Text(vehicle ? tr('Return by') : tr('To')), subtitle: Text(hm(to)), onTap: () async {
            final t = await showTimePicker(context: context, initialTime: to);
            if (t != null) setState(() => to = t);
          })),
        ]),
        const SizedBox(height: 8),
        Text(tr(vehicle ? 'Already taken this week' : 'Already taken that day'), style: const TextStyle(fontWeight: FontWeight.w700)),
        const SizedBox(height: 4),
        if (taken == null)
          const LinearProgressIndicator()
        else if (taken!.isEmpty)
          Text(tr('Nothing — it is free.'), style: const TextStyle(color: Colors.green))
        else
          for (final t in taken!)
            Text('${_when(t.date('start'), tr.lang)} – ${_when(t.date('end'), tr.lang)} · ${t.str('title') ?? ''}', style: TextStyle(color: t.str('kind') == 'UNAVAILABLE' ? Colors.red : scheme.onSurfaceVariant)),
        if (clash) Padding(padding: const EdgeInsets.only(top: 8), child: Text(tr('The time you chose overlaps a booking.'), style: const TextStyle(color: Colors.red))),
        const SizedBox(height: 24),
        GradientButton(label: tr(resource!['needsApproval'] == true ? 'Ask to book' : 'Book'), icon: Iconsax.tick_circle, onPressed: ready ? _book : null),
      ]),
    );
  }
}

/* ── My visitors ────────────────────────────────────────────────────────── */

const visitStatusLabels = {
  'EXPECTED': 'Expected', 'ARRIVED': 'Arrived', 'WAITING': 'Waiting', 'CHECKED_IN': 'Checked in', 'CHECKED_OUT': 'Checked out', 'CANCELLED': 'Cancelled', 'NO_SHOW': 'No show',
};
Color visitColor(String? s) => switch (s) { 'ARRIVED' || 'WAITING' => Accents.amber, 'CHECKED_IN' => Accents.green, 'NO_SHOW' => Accents.red, 'EXPECTED' => Accents.blue, _ => Colors.grey };

final visitorListProvider = FutureProvider.autoDispose.family<Json, String>((ref, box) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/doc-centre/visitors', query: {'box': box}, cache: false));
});
final visitorProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async => asJson(await ref.watch(apiProvider).get('/doc-centre/visitors/$id', cache: false)));

class VisitorsScreen extends ConsumerStatefulWidget {
  const VisitorsScreen({super.key});
  @override
  ConsumerState<VisitorsScreen> createState() => _VisitorsScreenState();
}

class _VisitorsScreenState extends ConsumerState<VisitorsScreen> {
  String box = 'upcoming';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(visitorListProvider(box));
    return Scaffold(
      appBar: AppBar(title: Text(tr('My visitors'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
          child: ChoicePills<String>(options: const ['upcoming', 'past'], value: box, label: (b) => tr(b == 'upcoming' ? 'Coming up' : 'Past'), onChanged: (b) => setState(() => box = b)),
        ),
        Expanded(
          child: AsyncBody<Json>(
            value: value,
            onRefresh: () async => ref.invalidate(visitorListProvider(box)),
            builder: (data) {
              final rows = data.list('rows');
              if (rows.isEmpty) return ListView(children: [EmptyView(title: tr('No visitors here'), subtitle: tr('Pre-register visitors on the web so reception is ready. You are told here when they arrive.'), icon: Iconsax.personalcard)]);
              return ListView.separated(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
                itemCount: rows.length,
                separatorBuilder: (_, _) => const SizedBox(height: 10),
                itemBuilder: (_, i) {
                  final v = rows[i];
                  return TileCard(
                    icon: Iconsax.personalcard,
                    iconColor: visitColor(v.str('status')),
                    title: v.str('name') ?? '',
                    subtitle: [if (v.str('organization') != null) v.str('organization')!, _when(v.date('expectedAt') ?? v.date('arrivedAt'), tr.lang)].join(' · '),
                    trailing: Tag(tr(visitStatusLabels[v.str('status')] ?? ''), color: visitColor(v.str('status'))),
                    onTap: () async {
                      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => VisitorScreen(id: v.str('id')!)));
                      ref.invalidate(visitorListProvider);
                    },
                  );
                },
              );
            },
          ),
        ),
      ]),
    );
  }
}

class VisitorScreen extends ConsumerStatefulWidget {
  const VisitorScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<VisitorScreen> createState() => _VisitorScreenState();
}

class _VisitorScreenState extends ConsumerState<VisitorScreen> {
  bool busy = false;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(visitorProvider(widget.id));
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Visitor'))),
      body: AsyncBody<Json>(
        value: value,
        onRefresh: () async => ref.invalidate(visitorProvider(widget.id)),
        builder: (v) {
          final can = v.obj('can') ?? const <String, dynamic>{};
          return ListView(padding: const EdgeInsets.all(16), children: [
            Tag(tr(visitStatusLabels[v.str('status')] ?? ''), color: visitColor(v.str('status'))),
            const SizedBox(height: 10),
            Text(v.str('name') ?? '', style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800)),
            Text([if (v.str('organization') != null) v.str('organization')!, v.str('number') ?? ''].join(' · '), style: TextStyle(color: scheme.onSurfaceVariant)),
            const SizedBox(height: 16),
            if (v.str('purpose') != null) ...[InfoTile(label: tr('Purpose'), value: v.str('purpose')!, icon: Iconsax.note_text), const SizedBox(height: 8)],
            InfoTile(label: tr('Visiting'), value: v.obj('host')?.str('name') ?? '', icon: Iconsax.user),
            const SizedBox(height: 8),
            InfoTile(label: tr('Expected'), value: _when(v.date('expectedAt'), tr.lang), icon: Iconsax.clock),
            if (v.date('arrivedAt') != null) ...[const SizedBox(height: 8), InfoTile(label: tr('Arrived'), value: _when(v.date('arrivedAt'), tr.lang), icon: Iconsax.login)],
            if (v.str('passNumber') != null) ...[const SizedBox(height: 8), InfoTile(label: tr('Pass'), value: v.str('passNumber')!, icon: Iconsax.card)],
            if (v.str('phone') != null) ...[const SizedBox(height: 8), InfoTile(label: tr('Phone'), value: v.str('phone')!, icon: Iconsax.call)],
            const SizedBox(height: 24),
            if (can['coming'] == true)
              GradientButton(
                label: tr("I'm coming"),
                icon: Iconsax.routing,
                onPressed: busy
                    ? null
                    : () async {
                        setState(() => busy = true);
                        await _run(context, ref, () async {
                          await ref.read(apiProvider).post('/doc-centre/visitors/${widget.id}/coming', {});
                          ref.invalidate(actionCentreProvider);
                        }, 'Reception was told you are on your way');
                        if (mounted) setState(() => busy = false);
                      },
              ),
          ]);
        },
      ),
    );
  }
}
