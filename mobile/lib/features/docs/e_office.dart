import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import 'doc_centre.dart';
import 'e_office_workflows.dart';
import 'e_office_workspace.dart';
import 'e_office_workplace.dart';
import '../common/notes_screen.dart';

/// E-Office on the phone, beyond signing: tasks (My To-Do, and Team Tasks for
/// managers), Book Appointment (colleagues' free times, requests to answer),
/// and sending a document for signing — the boxes are laid out by the server.

/* ── Shared ─────────────────────────────────────────────────────────────── */

const taskStatusLabels = {'TODO': 'To do', 'IN_PROGRESS': 'In progress', 'DONE': 'Done', 'CANCELLED': 'Cancelled'};
const taskPriorityLabels = {'LOW': 'Low', 'NORMAL': 'Normal', 'HIGH': 'High', 'URGENT': 'Urgent'};
const apptStatusLabels = {
  'PENDING': 'Waiting for answer', 'ACCEPTED': 'Confirmed', 'PROPOSED': 'New time suggested', 'DECLINED': 'Declined',
  'CANCELLED': 'Cancelled', 'COMPLETED': 'Met', 'NO_SHOW': 'Did not come', 'EXPIRED': 'Expired',
};
const apptModeLabels = {'IN_PERSON': 'In person', 'ONLINE': 'Online', 'PHONE': 'Phone call'};

Color taskColor(Json t) => t['overdue'] == true
    ? Accents.red
    : switch (t.str('status')) { 'DONE' => Accents.green, 'IN_PROGRESS' => Accents.amber, 'CANCELLED' => Colors.grey, _ => Accents.blue };
Color priorityColor(String? p) => switch (p) { 'URGENT' => Accents.red, 'HIGH' => Accents.amber, 'LOW' => Accents.teal, _ => Accents.blue };
Color apptColor(String? s) => switch (s) {
      'ACCEPTED' || 'COMPLETED' => Accents.green,
      'PENDING' => Accents.amber,
      'PROPOSED' => Accents.blue,
      'DECLINED' || 'NO_SHOW' => Accents.red,
      _ => Colors.grey,
    };

String _dayTime(DateTime? d, String lang) => d == null ? '—' : fmtDateTime(d.toLocal(), lang: lang);

/// Open tasks given to me, and requests waiting for my answer.
final officeCountsProvider = FutureProvider.autoDispose<({int tasks, int overdue, int appointments, int actions, int notices, int meetings, int knowledge, int bookings, int visitors})>((ref) async {
  ref.watch(actingCompanyProvider);
  final api = ref.watch(apiProvider);
  final results = await Future.wait([
    api.get('/doc-centre/tasks', query: {'box': 'mine', 'status': 'OPEN', 'pageSize': 1}, cache: false).then(asJson).catchError((_) => <String, dynamic>{}),
    api.get('/doc-centre/appointments', query: {'box': 'incoming', 'pageSize': 1}, cache: false).then(asJson).catchError((_) => <String, dynamic>{}),
    api.get('/doc-centre/action-centre/counts', cache: false).then(asJson).catchError((_) => <String, dynamic>{}),
  ]);
  final t = results[0].obj('counts') ?? const <String, dynamic>{};
  final a = results[1].obj('counts') ?? const <String, dynamic>{};
  final c = results[2];
  return (
    tasks: (t.number('open') ?? 0).toInt(), overdue: (t.number('overdue') ?? 0).toInt(), appointments: (a.number('waiting') ?? 0).toInt(),
    actions: (c.number('total') ?? 0).toInt(), notices: (c.number('NOTICE') ?? 0).toInt(), meetings: (c.number('MEETING') ?? 0).toInt(),
    knowledge: (c.number('KNOWLEDGE') ?? 0).toInt(), bookings: (c.number('RESOURCE') ?? 0).toInt(), visitors: (c.number('VISITOR') ?? 0).toInt(),
  );
});

/// The row of ways in at the top of the E-Office screen.
class OfficeShortcuts extends ConsumerWidget {
  const OfficeShortcuts({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final c = ref.watch(officeCountsProvider).value;
    Future<void> go(Widget screen) async {
      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
      ref.invalidate(officeCountsProvider);
    }

    Widget tile(IconData icon, Color color, String label, int? count, Widget screen) => Expanded(
          child: Pressable(
            onTap: () => go(screen),
            child: Container(
              padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 8),
              decoration: BoxDecoration(color: color.withValues(alpha: .10), borderRadius: BorderRadius.circular(18)),
              child: Column(children: [
                Badge(isLabelVisible: (count ?? 0) > 0, label: Text('${count ?? 0}'), child: Icon(icon, color: color)),
                const SizedBox(height: 6),
                Text(label, textAlign: TextAlign.center, maxLines: 2, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5)),
              ]),
            ),
          ),
        );
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
      child: Column(children: [
        Row(children: [
          tile(Iconsax.flash_1, Accents.red, tr('Action Centre'), c?.actions, const ActionCentreScreen()),
          const SizedBox(width: 8),
          tile(Iconsax.task_square, Accents.violet, tr('My To-Do'), c?.tasks, const TasksScreen()),
          const SizedBox(width: 8),
          tile(Iconsax.calendar_tick, Accents.teal, tr('Appointments'), c?.appointments, const AppointmentsScreen()),
          const SizedBox(width: 8),
          tile(Iconsax.send_2, Accents.blue, tr('Send for signing'), null, const SendForSigningScreen()),
        ]),
        const SizedBox(height: 8),
        Row(children: [
          tile(Iconsax.notification_bing, Accents.green, tr('Notices'), c?.notices, const NoticesScreen()),
          const SizedBox(width: 8),
          tile(Iconsax.people, Accents.violet, tr('Meetings'), c?.meetings, const MeetingsScreen()),
          const SizedBox(width: 8),
          tile(Iconsax.message_question, Accents.blue, tr('Service requests'), null, const ServiceRequestsScreen()),
        ]),
        const SizedBox(height: 8),
        Row(children: [
          tile(Iconsax.book, Accents.teal, tr('Policies & SOPs'), c?.knowledge, KnowledgeScreen(initial: (c?.knowledge ?? 0) > 0 ? 'pending' : 'all')),
          const SizedBox(width: 8),
          tile(Iconsax.building, Accents.blue, tr('Book a room'), c?.bookings, const ReservationsScreen()),
          const SizedBox(width: 8),
          tile(Iconsax.personalcard, Accents.amber, tr('My visitors'), c?.visitors, const VisitorsScreen()),
        ]),
      ]),
    );
  }
}

/* ── Tasks ──────────────────────────────────────────────────────────────── */

final taskOptionsProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await ref.watch(apiProvider).get('/doc-centre/tasks/options', cache: false)));
final taskListProvider = FutureProvider.autoDispose.family<Json, String>((ref, box) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/doc-centre/tasks', query: {'box': box, 'pageSize': 100, if (box == 'mine') 'status': 'OPEN'}, cache: false));
});
final taskProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async => asJson(await ref.watch(apiProvider).get('/doc-centre/tasks/$id', cache: false)));

class TasksScreen extends ConsumerStatefulWidget {
  const TasksScreen({super.key, this.initialBox = 'mine'});
  final String initialBox;
  @override
  ConsumerState<TasksScreen> createState() => _TasksScreenState();
}

class _TasksScreenState extends ConsumerState<TasksScreen> {
  late String box = widget.initialBox;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final canAssign = ref.watch(taskOptionsProvider).value?['canAssign'] == true;
    final own = box == 'own';
    final value = own ? null : ref.watch(taskListProvider(box));
    return Scaffold(
      appBar: AppBar(title: Text(tr(box == 'team' ? 'Team Tasks' : 'My To-Do'))),
      floatingActionButton: own
          ? FloatingActionButton.extended(
              onPressed: () => openNoteEditor(context, ref, null, todo: true),
              icon: const Icon(Iconsax.add),
              label: Text(tr('New to-do')),
            )
          : canAssign
          ? FloatingActionButton.extended(
              onPressed: () async {
                final done = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => const AssignTaskScreen()));
                if (done == true) ref.invalidate(taskListProvider);
              },
              icon: const Icon(Iconsax.add),
              label: Text(tr('Give a task')),
            )
          : null,
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
          child: ChoicePills<String>(
            options: ['mine', 'own', if (canAssign) 'team'], value: box,
            label: (b) => tr(switch (b) { 'mine' => 'Given to me', 'own' => 'My own', _ => 'My team' }),
            onChanged: (b) => setState(() => box = b),
          ),
        ),
        Expanded(
          child: own ? const OwnTodoList() : AsyncBody<Json>(
            value: value!,
            onRefresh: () async => ref.invalidate(taskListProvider(box)),
            builder: (data) {
              final rows = data.list('rows').where((t) => box == 'mine' || t.str('status') != 'CANCELLED').toList();
              if (rows.isEmpty) {
                return ListView(children: [
                  EmptyView(
                    title: tr(box == 'mine' ? 'Nothing waiting for you' : 'No tasks yet'),
                    subtitle: tr(box == 'mine' ? 'Tasks your manager gives you appear here straight away.' : 'Give a task and it appears in that person’s My To-Do at once.'),
                    icon: Iconsax.task_square,
                  ),
                ]);
              }
              return ListView.separated(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 96),
                itemCount: rows.length,
                separatorBuilder: (_, _) => const SizedBox(height: 10),
                itemBuilder: (_, i) => TaskTile(task: rows[i], showAssignee: box == 'team'),
              );
            },
          ),
        ),
      ]),
    );
  }
}

/// Your own to-dos (notes of type TODO): the same list as the web's
/// "My own" tab, so there is one to-do list.
class OwnTodoList extends ConsumerWidget {
  const OwnTodoList({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return AsyncBody<List<Json>>(
      value: ref.watch(notesProvider),
      onRefresh: () => ref.refresh(notesProvider.future).then((_) {}),
      builder: (notes) {
        final todos = notes.where((n) => n.str('type') == 'TODO').toList()
          ..sort((a, b) => (a.flag('isDone') ? 1 : 0).compareTo(b.flag('isDone') ? 1 : 0));
        if (todos.isEmpty) {
          return ListView(children: [
            EmptyView(title: tr('No to-dos of your own'), subtitle: tr('Add one with New to-do; tick it when it is done.'), icon: Iconsax.task_square),
          ]);
        }
        return ListView.separated(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 96),
          itemCount: todos.length,
          separatorBuilder: (_, _) => const SizedBox(height: 10),
          itemBuilder: (_, i) => NoteCard(
            note: todos[i],
            onToggle: () => toggleNoteDone(context, ref, todos[i]),
            onTap: () => openNoteEditor(context, ref, todos[i], todo: true),
          ),
        );
      },
    );
  }
}

class TaskTile extends ConsumerWidget {
  const TaskTile({super.key, required this.task, this.showAssignee = false});
  final Json task;
  final bool showAssignee;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final due = task.date('dueDate');
    final who = showAssignee ? task.obj('assignee')?.str('name') : task.obj('assignedBy')?.str('name');
    return TileCard(
      icon: Iconsax.task_square,
      iconColor: taskColor(task),
      title: task.str('title') ?? '',
      subtitle: [
        if (who != null) '${tr(showAssignee ? 'For' : 'From')} $who',
        if (due != null) '${tr('Due')} ${fmtDate(due.toLocal(), lang: tr.lang)}',
      ].join(' · '),
      trailing: Tag(task['overdue'] == true ? tr('Overdue') : tr(taskStatusLabels[task.str('status')] ?? ''), color: taskColor(task)),
      onTap: () async {
        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => TaskScreen(id: task.str('id')!)));
        ref.invalidate(taskListProvider);
        ref.invalidate(officeCountsProvider);
      },
    );
  }
}

class TaskScreen extends ConsumerStatefulWidget {
  const TaskScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<TaskScreen> createState() => _TaskScreenState();
}

class _TaskScreenState extends ConsumerState<TaskScreen> {
  double? progress;
  final note = TextEditingController();
  final comment = TextEditingController();
  bool busy = false;

  @override
  void dispose() {
    note.dispose();
    comment.dispose();
    super.dispose();
  }

  Future<void> _post(String path, Map<String, dynamic> body, String done) async {
    final tr = ref.read(trProvider);
    setState(() => busy = true);
    try {
      await ref.read(apiProvider).post('/doc-centre/tasks/${widget.id}/$path', body);
      note.clear();
      comment.clear();
      progress = null;
      ref.invalidate(taskProvider(widget.id));
      if (mounted) showMessage(context, tr(done));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _status(String status, {int? value}) => _post('status', {
        'status': status,
        'progress': ?value,
        if (note.text.trim().isNotEmpty) 'note': note.text.trim(),
      }, status == 'DONE' ? 'Marked done' : status == 'CANCELLED' ? 'Task cancelled' : 'Saved');

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(taskProvider(widget.id));
    return Scaffold(
      appBar: AppBar(title: Text(tr('Task'))),
      body: AsyncBody<Json>(
        value: value,
        onRefresh: () async => ref.invalidate(taskProvider(widget.id)),
        builder: (t) {
          final can = t.obj('can') ?? const <String, dynamic>{};
          final work = can['work'] == true;
          final current = progress ?? (t.number('progress') ?? 0);
          final scheme = Theme.of(context).colorScheme;
          return ListView(padding: const EdgeInsets.all(16), children: [
            Text(t.str('title') ?? '', style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800)),
            const SizedBox(height: 8),
            Wrap(spacing: 6, runSpacing: 6, children: [
              Tag(t['overdue'] == true ? tr('Overdue') : tr(taskStatusLabels[t.str('status')] ?? ''), color: taskColor(t)),
              Tag(tr(taskPriorityLabels[t.str('priority')] ?? ''), color: priorityColor(t.str('priority')), icon: Iconsax.flag),
            ]),
            if ((t.str('description') ?? '').isNotEmpty) ...[const SizedBox(height: 12), Text(t.str('description')!)],
            const SizedBox(height: 12),
            InfoGrid(children: [
              InfoTile(label: tr('From'), value: t.obj('assignedBy')?.str('name') ?? '—'),
              InfoTile(label: tr('For'), value: t.obj('assignee')?.str('name') ?? '—'),
              InfoTile(label: tr('Due'), value: t.date('dueDate') == null ? '—' : fmtDate(t.date('dueDate')!.toLocal(), lang: tr.lang)),
              InfoTile(label: tr('Number'), value: t.str('number') ?? ''),
            ]),
            const SizedBox(height: 16),
            Row(children: [Text(tr('Progress'), style: const TextStyle(fontWeight: FontWeight.w800)), const Spacer(), Text('${current.round()}%', style: const TextStyle(fontWeight: FontWeight.w800))]),
            if (work)
              Slider(value: current.toDouble().clamp(0, 100), min: 0, max: 100, divisions: 20, onChanged: (v) => setState(() => progress = v))
            else
              Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: LinearProgressIndicator(value: current / 100, minHeight: 8, borderRadius: BorderRadius.circular(4))),
            if (work || can['cancel'] == true || can['reopen'] == true) ...[
              TextField(controller: note, decoration: InputDecoration(labelText: tr('Note with your update (optional)'))),
              const SizedBox(height: 12),
              Wrap(spacing: 8, runSpacing: 8, children: [
                if (work && t.str('status') == 'TODO') OutlinedButton(onPressed: busy ? null : () => _status('IN_PROGRESS', value: current < 10 ? 10 : current.round()), child: Text(tr('Start'))),
                if (work && t.str('status') == 'IN_PROGRESS' && progress != null) OutlinedButton(onPressed: busy ? null : () => _status('IN_PROGRESS', value: current.round()), child: Text(tr('Save progress'))),
                if (work) FilledButton(style: FilledButton.styleFrom(backgroundColor: Accents.green), onPressed: busy ? null : () => _status('DONE'), child: Text(tr('Mark done'))),
                if (can['cancel'] == true) TextButton(style: TextButton.styleFrom(foregroundColor: Accents.red), onPressed: busy ? null : () => _status('CANCELLED'), child: Text(tr('Cancel task'))),
                if (can['reopen'] == true) OutlinedButton(onPressed: busy ? null : () => _status('TODO'), child: Text(tr('Reopen'))),
              ]),
            ],
            const SizedBox(height: 20),
            Text(tr('Activity'), style: const TextStyle(fontWeight: FontWeight.w800)),
            const SizedBox(height: 8),
            for (final c in t.list('comments'))
              Container(
                margin: const EdgeInsets.only(bottom: 10),
                padding: const EdgeInsets.only(left: 10),
                decoration: BoxDecoration(border: Border(left: BorderSide(color: c.str('kind') == 'COMMENT' ? scheme.primary : scheme.outlineVariant, width: 3))),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${c.obj('by')?.str('name') ?? ''} · ${_dayTime(c.date('at'), tr.lang)}', style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
                  Text(c.str('body') ?? '', style: TextStyle(fontStyle: c.str('kind') == 'COMMENT' ? FontStyle.normal : FontStyle.italic)),
                ]),
              ),
            Row(children: [
              Expanded(child: TextField(controller: comment, minLines: 1, maxLines: 4, decoration: InputDecoration(hintText: tr('Write a comment')))),
              IconButton(
                icon: const Icon(Iconsax.send_1),
                onPressed: busy ? null : () { if (comment.text.trim().isNotEmpty) _post('comments', {'body': comment.text.trim()}, 'Sent'); },
              ),
            ]),
          ]);
        },
      ),
    );
  }
}

class AssignTaskScreen extends ConsumerStatefulWidget {
  const AssignTaskScreen({super.key});
  @override
  ConsumerState<AssignTaskScreen> createState() => _AssignTaskScreenState();
}

class _AssignTaskScreenState extends ConsumerState<AssignTaskScreen> {
  final title = TextEditingController();
  final details = TextEditingController();
  final chosen = <String>{};
  String priority = 'NORMAL';
  DateTime? due;
  bool busy = false;

  @override
  void dispose() {
    title.dispose();
    details.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    setState(() => busy = true);
    try {
      final form = FormData.fromMap({
        'title': title.text.trim(),
        'description': details.text.trim(),
        'priority': priority,
        if (due != null) 'dueDate': '${due!.year}-${due!.month.toString().padLeft(2, '0')}-${due!.day.toString().padLeft(2, '0')}',
        'assigneeIds': jsonEncode(chosen.toList()),
      });
      await ref.read(apiProvider).post('/doc-centre/tasks', form);
      if (mounted) {
        showMessage(context, tr(chosen.length > 1 ? 'Task given to everyone chosen' : 'Task given'));
        Navigator.of(context).pop(true);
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
    final value = ref.watch(taskOptionsProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Give a task'))),
      body: AsyncBody<Json>(
        value: value,
        onRefresh: () async => ref.invalidate(taskOptionsProvider),
        builder: (opts) {
          final team = opts.list('people').where((p) => p['team'] == true).toList();
          final all = team.isNotEmpty && team.every((p) => chosen.contains(p.str('id')));
          return ListView(padding: const EdgeInsets.all(16), children: [
            TextField(controller: title, decoration: InputDecoration(labelText: tr('Task')), onChanged: (_) => setState(() {})),
            const SizedBox(height: 12),
            TextField(controller: details, minLines: 2, maxLines: 5, decoration: InputDecoration(labelText: tr('Details'))),
            const SizedBox(height: 12),
            Text(tr('Priority'), style: const TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 6),
            ChoicePills<String>(options: taskPriorityLabels.keys.toList(), value: priority, label: (p) => tr(taskPriorityLabels[p]!), colorOf: priorityColor, onChanged: (p) => setState(() => priority = p)),
            const SizedBox(height: 12),
            OutlinedButton.icon(
              icon: const Icon(Iconsax.calendar_1),
              label: Text(due == null ? tr('Choose a due date') : '${tr('Due')} ${fmtDate(due, lang: tr.lang)}'),
              onPressed: () async {
                final now = DateTime.now();
                final picked = await showDatePicker(context: context, firstDate: DateTime(now.year, now.month, now.day), lastDate: now.add(const Duration(days: 730)), initialDate: due ?? now);
                if (picked != null) setState(() => due = picked);
              },
            ),
            const SizedBox(height: 16),
            Row(children: [
              Expanded(child: Text(tr('For'), style: const TextStyle(fontWeight: FontWeight.w800))),
              if (team.length > 1)
                TextButton(
                  onPressed: () => setState(() => all ? chosen.removeAll(team.map((p) => p.str('id'))) : chosen.addAll(team.map((p) => p.str('id')!))),
                  child: Text(tr(all ? 'Clear' : 'Whole team')),
                ),
            ]),
            if (team.isEmpty) Text(tr('You have no team yet. People appear here when you are their line manager or manage their department.')),
            for (final p in team)
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                value: chosen.contains(p.str('id')),
                title: Text(p.str('name') ?? ''),
                subtitle: Text([p.str('jobTitle'), p.str('department')].whereType<String>().join(' · ')),
                onChanged: (v) => setState(() => v == true ? chosen.add(p.str('id')!) : chosen.remove(p.str('id'))),
              ),
            const SizedBox(height: 16),
            GradientButton(
              label: busy ? tr('Saving…') : (chosen.length > 1 ? '${tr('Give to')} ${chosen.length}' : tr('Give task')),
              onPressed: busy || title.text.trim().isEmpty || chosen.isEmpty ? null : _save,
            ),
          ]);
        },
      ),
    );
  }
}

/* ── Appointments ───────────────────────────────────────────────────────── */

const apptBoxes = ['incoming', 'outgoing', 'upcoming', 'past'];
const apptBoxLabels = {'incoming': 'Requests to me', 'outgoing': 'My requests', 'upcoming': 'Confirmed', 'past': 'History'};

final apptListProvider = FutureProvider.autoDispose.family<Json, String>((ref, box) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/doc-centre/appointments', query: {'box': box, 'pageSize': 100}, cache: false));
});
final apptProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async => asJson(await ref.watch(apiProvider).get('/doc-centre/appointments/$id', cache: false)));

class AppointmentsScreen extends ConsumerStatefulWidget {
  const AppointmentsScreen({super.key, this.initialBox = 'incoming'});
  final String initialBox;
  @override
  ConsumerState<AppointmentsScreen> createState() => _AppointmentsScreenState();
}

class _AppointmentsScreenState extends ConsumerState<AppointmentsScreen> {
  late String box = widget.initialBox;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(apptListProvider(box));
    return Scaffold(
      appBar: AppBar(title: Text(tr('Book Appointment'))),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () async {
          final done = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => const BookAppointmentScreen()));
          if (done == true) setState(() => box = 'outgoing');
          ref.invalidate(apptListProvider);
        },
        icon: const Icon(Iconsax.calendar_add),
        label: Text(tr('Book appointment')),
      ),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
          child: ChoicePills<String>(options: apptBoxes, value: box, label: (b) => tr(apptBoxLabels[b]!), onChanged: (b) => setState(() => box = b)),
        ),
        Expanded(
          child: AsyncBody<Json>(
            value: value,
            onRefresh: () async => ref.invalidate(apptListProvider(box)),
            builder: (data) {
              final rows = data.list('rows');
              if (rows.isEmpty) {
                return ListView(children: [
                  EmptyView(
                    title: tr('Nothing here.'),
                    subtitle: tr(box == 'incoming' ? 'When a colleague or a visitor asks for your time, the request appears here.' : 'Book an appointment to see someone at a time that suits them.'),
                    icon: Iconsax.calendar_1,
                  ),
                ]);
              }
              return ListView.separated(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 96),
                itemCount: rows.length,
                separatorBuilder: (_, _) => const SizedBox(height: 10),
                itemBuilder: (_, i) {
                  final a = rows[i];
                  final other = a.str('role') == 'HOST' ? a.obj('requester') : a.obj('host');
                  return TileCard(
                    icon: a['external'] == true ? Iconsax.user_tag : Iconsax.calendar_1,
                    iconColor: apptColor(a.str('status')),
                    title: a.str('subject') ?? '',
                    subtitle: '${_dayTime(a.date('start'), tr.lang)} · ${other?.str('name') ?? ''}${other?.str('organisation') != null ? ' (${other!.str('organisation')})' : ''}',
                    trailing: Tag(tr(apptStatusLabels[a.str('status')] ?? ''), color: apptColor(a.str('status'))),
                    onTap: () async {
                      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => AppointmentScreen(id: a.str('id')!)));
                      ref.invalidate(apptListProvider);
                      ref.invalidate(officeCountsProvider);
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

class AppointmentScreen extends ConsumerStatefulWidget {
  const AppointmentScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<AppointmentScreen> createState() => _AppointmentScreenState();
}

class _AppointmentScreenState extends ConsumerState<AppointmentScreen> {
  bool busy = false;

  Future<void> _post(String path, Map<String, dynamic> body, String done) async {
    final tr = ref.read(trProvider);
    setState(() => busy = true);
    try {
      await ref.read(apiProvider).post('/doc-centre/appointments/${widget.id}/$path', body);
      ref.invalidate(apptProvider(widget.id));
      if (mounted) showMessage(context, tr(done));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  /// Asks for a note (and, to accept, the place; to suggest, a new time), then answers.
  Future<void> _answer(Json a, String decision) async {
    final tr = ref.read(trProvider);
    final note = TextEditingController();
    final place = TextEditingController(text: a.str('location') ?? '');
    final link = TextEditingController(text: a.str('meetingLink') ?? '');
    DateTime? start;
    final ok = await showActionSheet<bool>(context, title: tr(switch (decision) {
      'ACCEPT' => 'Confirm the appointment', 'DECLINE' => 'Decline the request', 'PROPOSE' => 'Suggest another time', _ => 'Cancel the appointment',
    }), builder: (ctx) => StatefulBuilder(builder: (ctx, set) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (decision == 'ACCEPT') TextField(controller: place, decoration: InputDecoration(labelText: tr('Where'))),
          if (decision == 'ACCEPT' && a.str('mode') == 'ONLINE') ...[const SizedBox(height: 10), TextField(controller: link, decoration: InputDecoration(labelText: tr('Meeting link')))],
          if (decision == 'PROPOSE')
            OutlinedButton.icon(
              icon: const Icon(Iconsax.calendar_1),
              label: Text(start == null ? tr('Choose the new time') : _dayTime(start, tr.lang)),
              onPressed: () async {
                final now = DateTime.now();
                final d = await showDatePicker(context: ctx, firstDate: now, lastDate: now.add(const Duration(days: 180)), initialDate: now);
                if (d == null || !ctx.mounted) return;
                final t = await showTimePicker(context: ctx, initialTime: const TimeOfDay(hour: 10, minute: 0));
                if (t != null) set(() => start = DateTime(d.year, d.month, d.day, t.hour, t.minute));
              },
            ),
          const SizedBox(height: 10),
          TextField(controller: note, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: tr(decision == 'CANCEL' ? 'Reason' : 'Note (optional)'))),
          const SizedBox(height: 16),
          FilledButton(onPressed: decision == 'PROPOSE' && start == null ? null : () => Navigator.of(ctx).pop(true), child: Text(tr('Confirm'))),
        ])));
    if (ok != true) return;
    if (decision == 'CANCEL') {
      await _post('cancel', {'reason': note.text.trim()}, 'Appointment cancelled');
    } else {
      await _post('respond', {
        'decision': decision, 'note': note.text.trim(), 'location': place.text.trim(), 'meetingLink': link.text.trim(),
        if (start != null) 'start': start!.toUtc().toIso8601String(),
      }, decision == 'ACCEPT' ? 'Appointment confirmed' : decision == 'DECLINE' ? 'Request declined' : 'New time suggested');
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(apptProvider(widget.id));
    return Scaffold(
      appBar: AppBar(title: Text(tr('Appointment'))),
      body: AsyncBody<Json>(
        value: value,
        onRefresh: () async => ref.invalidate(apptProvider(widget.id)),
        builder: (a) {
          final can = a.obj('can') ?? const <String, dynamic>{};
          final host = a.str('role') == 'HOST';
          final other = host ? a.obj('requester') : a.obj('host');
          return ListView(padding: const EdgeInsets.all(16), children: [
            Text(a.str('subject') ?? '', style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800)),
            const SizedBox(height: 8),
            Wrap(spacing: 6, children: [
              Tag(tr(apptStatusLabels[a.str('status')] ?? ''), color: apptColor(a.str('status'))),
              if (a['external'] == true) Tag(tr('Visitor'), color: Accents.teal),
            ]),
            const SizedBox(height: 12),
            InfoGrid(children: [
              InfoTile(label: tr('When'), value: _dayTime(a.date('start'), tr.lang)),
              InfoTile(label: tr(host ? 'Visitor' : 'Seeing'), value: other?.str('name') ?? '—'),
              InfoTile(label: tr('How'), value: tr(apptModeLabels[a.str('mode')] ?? '')),
              InfoTile(label: tr('Where'), value: a.str('location') ?? '—'),
              if (a.str('status') == 'PROPOSED') InfoTile(label: tr('Suggested'), value: _dayTime(a.date('proposedStart'), tr.lang)),
              if (other?.str('organisation') != null) InfoTile(label: tr('Organisation'), value: other!.str('organisation')!),
              if (a['external'] == true) InfoTile(label: tr('Contact'), value: [other?.str('email'), other?.str('phone')].whereType<String>().join(' · ')),
              InfoTile(label: tr('Number'), value: a.str('number') ?? ''),
            ]),
            if ((a.str('purpose') ?? '').isNotEmpty) ...[const SizedBox(height: 12), Text(a.str('purpose')!)],
            if ((a.str('responseNote') ?? '').isNotEmpty) ...[const SizedBox(height: 8), AlertStrip(icon: Iconsax.message_text, message: a.str('responseNote')!)],
            if ((a.str('meetingLink') ?? '').isNotEmpty) ...[const SizedBox(height: 8), SelectableText(a.str('meetingLink')!)],
            const SizedBox(height: 20),
            Wrap(spacing: 8, runSpacing: 8, children: [
              if (can['respond'] == true) FilledButton(style: FilledButton.styleFrom(backgroundColor: Accents.green), onPressed: busy ? null : () => _answer(a, 'ACCEPT'), child: Text(tr('Accept'))),
              if (can['respond'] == true) OutlinedButton(onPressed: busy ? null : () => _answer(a, 'PROPOSE'), child: Text(tr('Suggest another time'))),
              if (can['respond'] == true) TextButton(style: TextButton.styleFrom(foregroundColor: Accents.red), onPressed: busy ? null : () => _answer(a, 'DECLINE'), child: Text(tr('Decline'))),
              if (can['answerProposal'] == true) FilledButton(onPressed: busy ? null : () => _post('answer', {'accept': true}, 'New time accepted'), child: Text(tr('Accept new time'))),
              if (can['answerProposal'] == true) TextButton(style: TextButton.styleFrom(foregroundColor: Accents.red), onPressed: busy ? null : () => _post('answer', {'accept': false}, 'Appointment cancelled'), child: Text(tr('Decline new time'))),
              if (can['close'] == true) FilledButton(onPressed: busy ? null : () => _post('close', {'outcome': 'COMPLETED'}, 'Recorded as met'), child: Text(tr('We met'))),
              if (can['close'] == true) OutlinedButton(onPressed: busy ? null : () => _post('close', {'outcome': 'NO_SHOW'}, 'Recorded as did not come'), child: Text(tr('Did not come'))),
              if (can['cancel'] == true && can['respond'] != true) TextButton(style: TextButton.styleFrom(foregroundColor: Accents.red), onPressed: busy ? null : () => _answer(a, 'CANCEL'), child: Text(tr('Cancel appointment'))),
            ]),
          ]);
        },
      ),
    );
  }
}

class BookAppointmentScreen extends ConsumerStatefulWidget {
  const BookAppointmentScreen({super.key});
  @override
  ConsumerState<BookAppointmentScreen> createState() => _BookAppointmentScreenState();
}

class _BookAppointmentScreenState extends ConsumerState<BookAppointmentScreen> {
  List<Json> hosts = const [];
  Json? host;
  Json? slots;
  bool loadingSlots = false;
  String? day;
  String? start;
  String mode = 'IN_PERSON';
  final subject = TextEditingController();
  final details = TextEditingController();
  bool busy = false;

  @override
  void initState() {
    super.initState();
    _search('');
  }

  @override
  void dispose() {
    subject.dispose();
    details.dispose();
    super.dispose();
  }

  Future<void> _search(String q) async {
    try {
      final data = await ref.read(apiProvider).get('/doc-centre/appointments/hosts', query: {if (q.isNotEmpty) 'q': q}, cache: false);
      if (mounted) setState(() => hosts = (data as List).map((e) => Map<String, dynamic>.from(e as Map)).toList());
    } catch (_) {}
  }

  Future<void> _pick(Json h) async {
    setState(() { host = h; slots = null; start = null; day = null; loadingSlots = true; });
    try {
      final data = asJson(await ref.read(apiProvider).get('/doc-centre/appointments/hosts/${h.str('id')}/slots', query: {'days': 14}, cache: false));
      if (mounted) setState(() { slots = data; day = data.list('days').firstOrNull?.str('date'); });
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loadingSlots = false);
    }
  }

  Future<void> _send() async {
    final tr = ref.read(trProvider);
    setState(() => busy = true);
    try {
      await ref.read(apiProvider).post('/doc-centre/appointments', {'hostId': host!.str('id'), 'start': start, 'subject': subject.text.trim(), 'purpose': details.text.trim(), 'mode': mode});
      if (mounted) {
        showMessage(context, '${tr('Request sent to')} ${host!.str('name')}');
        Navigator.of(context).pop(true);
      }
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
      if (host != null) _pick(host!); // the time may have just been taken
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final days = slots?.list('days') ?? const <Json>[];
    final today = days.where((d) => d.str('date') == day).firstOrNull;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Book appointment'))),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        if (host == null) ...[
          Text(tr('Who do you want to see?'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
          const SizedBox(height: 8),
          SearchField(hint: tr('Search by name or job'), onChanged: _search),
          const SizedBox(height: 8),
          for (final h in hosts)
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: CircleAvatar(child: Text((h.str('name') ?? '?').characters.first)),
              title: Text(h.str('name') ?? ''),
              subtitle: Text([h.str('jobTitle'), h.str('department'), if (h['bookable'] != true) tr('not taking appointments')].whereType<String>().join(' · ')),
              enabled: h['bookable'] == true,
              onTap: () => _pick(h),
            ),
        ] else ...[
          TileCard(
            icon: Iconsax.user, iconColor: Accents.teal, title: host!.str('name') ?? '',
            subtitle: [host!.str('jobTitle'), slots?.str('location')].whereType<String>().join(' · '),
            trailing: TextButton(onPressed: () => setState(() => host = null), child: Text(tr('Change'))),
          ),
          const SizedBox(height: 16),
          Text('${tr('Choose a free time')}${slots?.number('slotMinutes') != null ? ' (${slots!.number('slotMinutes')!.toInt()} min)' : ''}', style: const TextStyle(fontWeight: FontWeight.w800)),
          const SizedBox(height: 8),
          if (loadingSlots) const Center(child: Padding(padding: EdgeInsets.all(20), child: CircularProgressIndicator()))
          else if (slots?['enabled'] == false) AlertStrip(icon: Iconsax.info_circle, message: tr('This person is not taking appointments at the moment.'))
          else if (days.isEmpty) Text(tr('No free times in the next two weeks.'))
          else ...[
            SizedBox(
              height: 40,
              child: ListView(scrollDirection: Axis.horizontal, children: [
                for (final d in days)
                  Padding(
                    padding: const EdgeInsets.only(right: 6),
                    child: ChoiceChip(
                      label: Text('${fmtDate(DateTime.parse(d.str('date')!), lang: tr.lang)} · ${d.list('slots').length}'),
                      selected: d.str('date') == day,
                      onSelected: (_) => setState(() => day = d.str('date')),
                    ),
                  ),
              ]),
            ),
            const SizedBox(height: 8),
            Wrap(spacing: 6, runSpacing: 6, children: [
              for (final s in today?.list('slots') ?? const <Json>[])
                ChoiceChip(label: Text(s.str('time') ?? ''), selected: start == s.str('start'), onSelected: (_) => setState(() => start = s.str('start'))),
            ]),
          ],
          const SizedBox(height: 16),
          TextField(controller: subject, decoration: InputDecoration(labelText: tr('What is it about?')), onChanged: (_) => setState(() {})),
          const SizedBox(height: 12),
          TextField(controller: details, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: tr('Details (optional)'))),
          const SizedBox(height: 12),
          ChoicePills<String>(options: apptModeLabels.keys.toList(), value: mode, label: (m) => tr(apptModeLabels[m]!), onChanged: (m) => setState(() => mode = m)),
          const SizedBox(height: 20),
          GradientButton(label: busy ? tr('Sending…') : tr('Send request'), onPressed: busy || start == null || subject.text.trim().isEmpty ? null : _send),
        ],
      ]),
    );
  }
}

/* ── Send for signing ───────────────────────────────────────────────────── */

/// One person on the signing list: a colleague (id) or someone outside (name + email).
class _Signer {
  _Signer({this.id, required this.name, this.email});
  final String? id;
  final String name;
  final String? email;
  String action = 'SIGN';
  bool get external => id == null;
  Map<String, dynamic> toJson() => external ? {'external': {'name': name, 'email': email}, 'action': 'SIGN'} : {'signerId': id, 'action': action};
}

class SendForSigningScreen extends ConsumerStatefulWidget {
  const SendForSigningScreen({super.key});
  @override
  ConsumerState<SendForSigningScreen> createState() => _SendForSigningScreenState();
}

class _SendForSigningScreenState extends ConsumerState<SendForSigningScreen> {
  XFile? file;
  final title = TextEditingController();
  final instructions = TextEditingController();
  final signers = <_Signer>[];
  String mode = 'SEQUENTIAL';
  String place = 'LAST';
  String priority = 'NORMAL';
  DateTime? deadline;
  String? stage; // what is happening while sending
  List<Json> found = const [];

  @override
  void dispose() {
    title.dispose();
    instructions.dispose();
    super.dispose();
  }

  Future<void> _pickFile() async {
    final picked = await FilePicker.pickFile(type: FileType.custom, allowedExtensions: const ['pdf', 'doc', 'docx', 'jpg', 'jpeg', 'png']);
    if (picked != null) _take(picked.xFile);
  }

  Future<void> _photo() async {
    final picked = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 80, maxWidth: 2400);
    if (picked != null) _take(picked);
  }

  void _take(XFile f) => setState(() {
        file = f;
        if (title.text.trim().isEmpty) title.text = f.name.replaceAll(RegExp(r'\.[^.]+$'), '');
      });

  Future<void> _search(String q) async {
    if (q.trim().length < 2) {
      setState(() => found = const []);
      return;
    }
    try {
      final data = await ref.read(apiProvider).get('/doc-centre/people', query: {'q': q.trim()}, cache: false);
      if (mounted) setState(() => found = (data as List).map((e) => Map<String, dynamic>.from(e as Map)).toList());
    } catch (_) {}
  }

  Future<void> _addOutside() async {
    final tr = ref.read(trProvider);
    final name = TextEditingController();
    final email = TextEditingController();
    final ok = await showActionSheet<bool>(context, title: tr('Someone outside the company'), builder: (ctx) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          TextField(controller: name, decoration: InputDecoration(labelText: tr('Name'))),
          const SizedBox(height: 10),
          TextField(controller: email, keyboardType: TextInputType.emailAddress, decoration: InputDecoration(labelText: tr('Email'), helperText: tr('They get a link to sign by email'))),
          const SizedBox(height: 16),
          FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: Text(tr('Add'))),
        ]));
    if (ok == true && name.text.trim().isNotEmpty && email.text.contains('@')) {
      setState(() => signers.add(_Signer(name: name.text.trim(), email: email.text.trim())));
    }
  }

  Future<void> _send() async {
    final tr = ref.read(trProvider);
    final api = ref.read(apiProvider);
    String? id;
    try {
      setState(() => stage = tr('Uploading…'));
      final created = asJson(await api.upload(file!, path: '/doc-centre/documents', fields: {
        'title': title.text.trim(),
        'instructions': instructions.text.trim(),
        'priority': priority,
        'mode': mode,
        if (deadline != null) 'deadline': DateTime(deadline!.year, deadline!.month, deadline!.day, 23, 59).toUtc().toIso8601String(),
      }));
      id = created.str('id');
      setState(() => stage = tr('Placing the signature boxes…'));
      await api.patch('/doc-centre/documents/$id', {'steps': signers.map((s) => s.toJson()).toList(), 'autoPlace': place});
      setState(() => stage = tr('Sending…'));
      await api.postSlow('/doc-centre/documents/$id/submit', {});
      if (!mounted) return;
      showMessage(context, tr('Sent for signing'));
      Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => DocumentScreen(id: id!)));
    } catch (e) {
      if (!mounted) return;
      showMessage(context, id == null ? e.toString() : '${tr('Saved as a draft, not sent')}: $e', error: true);
      setState(() => stage = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final ready = file != null && title.text.trim().isNotEmpty && signers.isNotEmpty && stage == null;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Send for signing'))),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Text(tr('1. The document'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
        const SizedBox(height: 8),
        if (file != null)
          TileCard(icon: Iconsax.document_text, iconColor: Accents.blue, title: file!.name, subtitle: tr('PDF, Word or photo'), trailing: TextButton(onPressed: () => setState(() => file = null), child: Text(tr('Change'))))
        else
          Row(children: [
            Expanded(child: OutlinedButton.icon(onPressed: _pickFile, icon: const Icon(Iconsax.document_upload), label: Text(tr('Choose a file')))),
            const SizedBox(width: 8),
            Expanded(child: OutlinedButton.icon(onPressed: _photo, icon: const Icon(Iconsax.camera), label: Text(tr('Take a photo')))),
          ]),
        const SizedBox(height: 12),
        TextField(controller: title, decoration: InputDecoration(labelText: tr('Title')), onChanged: (_) => setState(() {})),
        const SizedBox(height: 12),
        TextField(controller: instructions, minLines: 1, maxLines: 3, decoration: InputDecoration(labelText: tr('Instructions for the signers (optional)'))),
        const SizedBox(height: 20),
        Text(tr('2. Who signs'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
        const SizedBox(height: 8),
        for (final (i, s) in signers.indexed)
          Card(
            margin: const EdgeInsets.only(bottom: 8),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 8, 4, 8),
              child: Row(children: [
                CircleAvatar(radius: 14, child: Text('${i + 1}', style: const TextStyle(fontSize: 12))),
                const SizedBox(width: 10),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(s.name, style: const TextStyle(fontWeight: FontWeight.w700)),
                  if (s.external)
                    Text('${s.email} · ${tr('outside, signs only')}', style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant))
                  else
                    DropdownButton<String>(
                      value: s.action, isDense: true, underline: const SizedBox.shrink(),
                      items: [for (final a in docActionLabels.keys) DropdownMenuItem(value: a, child: Text(tr(docActionLabels[a]!)))],
                      onChanged: (v) => setState(() => s.action = v ?? 'SIGN'),
                    ),
                ])),
                if (i > 0) IconButton(tooltip: tr('Move up'), icon: const Icon(Iconsax.arrow_up_2, size: 18), onPressed: () => setState(() => signers.insert(i - 1, signers.removeAt(i)))),
                IconButton(tooltip: tr('Remove'), icon: const Icon(Iconsax.trash, size: 18), onPressed: () => setState(() => signers.removeAt(i))),
              ]),
            ),
          ),
        SearchField(hint: tr('Add a colleague: search by name'), onChanged: _search),
        for (final p in found.where((p) => !signers.any((s) => s.id == p.str('id'))))
          ListTile(
            dense: true,
            leading: const Icon(Iconsax.user_add),
            title: Text(p.str('name') ?? ''),
            subtitle: Text([p.str('jobTitle'), p.str('department')].whereType<String>().join(' · ')),
            onTap: () => setState(() { signers.add(_Signer(id: p.str('id'), name: p.str('name') ?? '')); found = const []; }),
          ),
        Align(alignment: Alignment.centerLeft, child: TextButton.icon(onPressed: _addOutside, icon: const Icon(Iconsax.sms), label: Text(tr('Add someone outside the company')))),
        const SizedBox(height: 12),
        Text(tr('Order'), style: const TextStyle(fontWeight: FontWeight.w700)),
        const SizedBox(height: 6),
        ChoicePills<String>(options: const ['SEQUENTIAL', 'PARALLEL'], value: mode, label: (m) => tr(m == 'SEQUENTIAL' ? 'One after another' : 'All at once'), onChanged: (m) => setState(() => mode = m)),
        const SizedBox(height: 12),
        Text(tr('Where the signatures go'), style: const TextStyle(fontWeight: FontWeight.w700)),
        const SizedBox(height: 6),
        ChoicePills<String>(options: const ['LAST', 'FIRST'], value: place, label: (p) => tr(p == 'LAST' ? 'Bottom of the last page' : 'Bottom of the first page'), onChanged: (p) => setState(() => place = p)),
        const SizedBox(height: 4),
        Text(tr('To place boxes exactly, send it from the web.'), style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
        const SizedBox(height: 12),
        Text(tr('Priority'), style: const TextStyle(fontWeight: FontWeight.w700)),
        const SizedBox(height: 6),
        ChoicePills<String>(options: const ['NORMAL', 'HIGH', 'URGENT'], value: priority, label: (p) => tr(taskPriorityLabels[p]!), colorOf: priorityColor, onChanged: (p) => setState(() => priority = p)),
        const SizedBox(height: 12),
        OutlinedButton.icon(
          icon: const Icon(Iconsax.calendar_1),
          label: Text(deadline == null ? tr('Deadline (optional)') : '${tr('Deadline')} ${fmtDate(deadline, lang: tr.lang)}'),
          onPressed: () async {
            final now = DateTime.now();
            final picked = await showDatePicker(context: context, firstDate: DateTime(now.year, now.month, now.day), lastDate: now.add(const Duration(days: 365)), initialDate: deadline ?? now.add(const Duration(days: 3)));
            if (picked != null) setState(() => deadline = picked);
          },
        ),
        const SizedBox(height: 24),
        if (stage != null) Padding(padding: const EdgeInsets.only(bottom: 12), child: Row(children: [const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)), const SizedBox(width: 10), Text(stage!)])),
        GradientButton(label: tr('Send for signing'), onPressed: ready ? _send : null),
      ]),
    );
  }
}

/// Opens an E-Office notification link (web path) on the phone; false when it is not one.
bool openOfficeLink(BuildContext context, Uri uri, Session session) {
  if (!session.documentsOn) return false;
  final nav = Navigator.of(context);
  void push(Widget screen) => nav.push(MaterialPageRoute(builder: (_) => screen));
  final path = uri.path;
  final open = uri.queryParameters['open'];
  if (path.startsWith('/doc-centre/documents/')) {
    push(DocumentScreen(id: path.split('/').last));
    return true;
  }
  if (path == '/doc-centre/tasks' || path == '/doc-centre/team-tasks') {
    push(open != null ? TaskScreen(id: open) : TasksScreen(initialBox: path == '/doc-centre/team-tasks' ? 'team' : 'mine'));
    return true;
  }
  if (path == '/doc-centre/appointments') {
    push(open != null ? AppointmentScreen(id: open) : const AppointmentsScreen());
    return true;
  }
  if (path == '/doc-centre/action-centre') {
    push(const ActionCentreScreen());
    return true;
  }
  if (path == '/doc-centre/workspace') {
    push(const OfficeWorkspaceScreen());
    return true;
  }
  if (path == '/doc-centre/search') {
    push(const OfficeSearchScreen());
    return true;
  }
  if (path == '/doc-centre/notices' || path == '/doc-centre/notices/manage') {
    push(open != null ? NoticeScreen(id: open) : const NoticesScreen());
    return true;
  }
  if (path == '/doc-centre/meetings') {
    push(open != null ? MeetingScreen(id: open) : const MeetingsScreen());
    return true;
  }
  if (path == '/doc-centre/service-requests' || path == '/doc-centre/service-desk') {
    push(open != null ? ServiceRequestScreen(id: open) : const ServiceRequestsScreen());
    return true;
  }
  if (path == '/doc-centre/knowledge' || path == '/doc-centre/knowledge/manage') {
    push(open != null ? KnowledgeDocScreen(id: open) : KnowledgeScreen(initial: uri.queryParameters['pending'] == 'true' ? 'pending' : (uri.queryParameters['category'] ?? 'all')));
    return true;
  }
  if (path == '/doc-centre/reservations' || path == '/doc-centre/resources') {
    push(open != null ? ReservationScreen(id: open) : path == '/doc-centre/resources' ? const BookResourceScreen() : ReservationsScreen(initialBox: uri.queryParameters['box'] ?? 'upcoming'));
    return true;
  }
  if (path == '/doc-centre/visitors') {
    push(open != null ? VisitorScreen(id: open) : const VisitorsScreen());
    return true;
  }
  if (path == '/doc-centre' || path == '/doc-centre/calendar') {
    push(const DocCentreScreen());
    return true;
  }
  return false;
}
