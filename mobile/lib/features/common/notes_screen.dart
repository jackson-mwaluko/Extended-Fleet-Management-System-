import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/sync.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../docs/doc_centre.dart';
import '../docs/e_office.dart';

/// Personal notes, to-dos and reminders (GET/POST/PATCH/DELETE /notes).
/// The server sends a notification and email when a reminder is due.
/// With E-Office on, to-dos live in one list (My To-Do, "My own") and this
/// screen keeps notes.
final notesProvider = FutureProvider.autoDispose<List<Json>>((ref) async => asJsonList(await ref.watch(apiProvider).get('/notes')));

enum _NoteFilter { open, reminders, done, all }

class NotesScreen extends ConsumerStatefulWidget {
  const NotesScreen({super.key});

  @override
  ConsumerState<NotesScreen> createState() => _NotesScreenState();
}

/// Tick a note or to-do done (or open again); works offline.
Future<void> toggleNoteDone(BuildContext context, WidgetRef ref, Json note) async {
  final tr = ref.read(trProvider);
  try {
    final result = await ref.read(syncProvider).submit(
          method: 'PATCH',
          path: '/notes/${note.str('id')}',
          body: {'isDone': !note.flag('isDone')},
          label: '${tr('Note')} · ${note.str('title')}',
          kind: 'note',
        );
    ref.invalidate(notesProvider);
    if (result == SubmitResult.queued && context.mounted) showMessage(context, tr('Saved on phone — will send when online'));
  } catch (e) {
    if (context.mounted) showMessage(context, e.toString(), error: true);
  }
}

class _NotesScreenState extends ConsumerState<NotesScreen> {
  _NoteFilter _filter = _NoteFilter.open;

  Future<void> _toggleDone(Json note) => toggleNoteDone(context, ref, note);

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final notesOnly = ref.watch(sessionProvider).documentsOn;
    return Scaffold(
      appBar: AppBar(title: Text(tr(notesOnly ? 'Notes' : 'Notes & reminders')), actions: [
        if (notesOnly)
          TextButton.icon(
            onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const TasksScreen(initialBox: 'own'))),
            icon: const Icon(Iconsax.task_square, size: 18),
            label: Text(tr('My To-Do')),
          ),
      ]),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => openNoteEditor(context, ref, null, todo: notesOnly ? false : null),
        icon: const Icon(Iconsax.note_add),
        label: Text(tr('New note')),
      ),
      body: AsyncBody<List<Json>>(
        value: ref.watch(notesProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(notesProvider.future).then((_) {}),
        builder: (all) {
          final notes = notesOnly ? all.where((n) => n.str('type') != 'TODO').toList() : all;
          final now = DateTime.now();
          bool upcoming(Json n) => !n.flag('isDone') && n.date('reminderAt') != null;
          final counts = {
            _NoteFilter.open: notes.where((n) => !n.flag('isDone')).length,
            _NoteFilter.reminders: notes.where(upcoming).length,
            _NoteFilter.done: notes.where((n) => n.flag('isDone')).length,
            _NoteFilter.all: notes.length,
          };
          final visible = notes.where((n) => switch (_filter) {
                _NoteFilter.open => !n.flag('isDone'),
                _NoteFilter.reminders => upcoming(n),
                _NoteFilter.done => n.flag('isDone'),
                _NoteFilter.all => true,
              }).toList();
          final overdue = notes.where((n) => upcoming(n) && n.date('reminderAt')!.isBefore(now)).length;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 110), children: [
            KpiGrid(children: [
              KpiTile(label: tr('Open'), value: counts[_NoteFilter.open], icon: Iconsax.note_2, color: Accents.blue),
              KpiTile(label: tr('Reminders'), value: counts[_NoteFilter.reminders], icon: Iconsax.alarm, color: Accents.amber, caption: overdue == 0 ? null : '$overdue ${tr('due now')}', captionColor: Accents.red),
            ]),
            const SizedBox(height: 14),
            FilterPills<_NoteFilter>(
              options: _NoteFilter.values,
              value: _filter,
              counts: counts,
              label: (f) => tr(switch (f) { _NoteFilter.open => 'Open', _NoteFilter.reminders => 'Reminders', _NoteFilter.done => 'Done', _NoteFilter.all => 'All' }),
              onChanged: (f) => setState(() => _filter = f),
            ),
            const SizedBox(height: 12),
            if (visible.isEmpty) EmptyView(title: tr('Nothing here'), subtitle: tr('Jot down a note or set yourself a reminder.'), icon: Iconsax.note_2),
            for (var i = 0; i < visible.length; i++)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Dismissible(
                  key: ValueKey(visible[i].str('id')),
                  direction: DismissDirection.endToStart,
                  background: Container(
                    alignment: Alignment.centerRight,
                    padding: const EdgeInsets.only(right: 20),
                    decoration: BoxDecoration(color: Accents.red, borderRadius: BorderRadius.circular(20)),
                    child: const Icon(Iconsax.trash, color: Colors.white),
                  ),
                  confirmDismiss: (_) async {
                    try {
                      await ref.read(apiProvider).delete('/notes/${visible[i].str('id')}');
                      ref.invalidate(notesProvider);
                      return true;
                    } catch (e) {
                      if (context.mounted) showMessage(context, e.toString(), error: true);
                      return false;
                    }
                  },
                  child: NoteCard(note: visible[i], onToggle: () => _toggleDone(visible[i]), onTap: () => openNoteEditor(context, ref, visible[i])).animateIn(i),
                ),
              ),
          ]);
        },
      ),
    );
  }
}

class NoteCard extends ConsumerWidget {
  const NoteCard({super.key, required this.note, required this.onToggle, required this.onTap});
  final Json note;
  final VoidCallback onToggle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final done = note.flag('isDone');
    final todo = note.str('type') == 'TODO';
    final reminder = note.date('reminderAt');
    final late = reminder != null && !done && reminder.isBefore(DateTime.now());
    return Pressable(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.fromLTRB(8, 10, 14, 12),
        decoration: BoxDecoration(
          color: note.flag('isPinned') ? Accents.amber.withValues(alpha: .08) : scheme.surface,
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: late ? Accents.red.withValues(alpha: .5) : scheme.outlineVariant.withValues(alpha: .45)),
        ),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          IconButton(
            onPressed: onToggle,
            icon: AnimatedSwitcher(
              duration: const Duration(milliseconds: 250),
              transitionBuilder: (c, a) => ScaleTransition(scale: a, child: c),
              child: Icon(
                done ? Iconsax.tick_circle : (todo ? Iconsax.record : Iconsax.note_2),
                key: ValueKey(done),
                color: done ? Accents.green : scheme.outline,
              ),
            ),
          ),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const SizedBox(height: 8),
              Row(children: [
                if (note.flag('isPinned')) ...[const Icon(Iconsax.star_1, size: 15, color: Accents.amber), const SizedBox(width: 4)],
                Expanded(
                  child: Text(
                    note.str('title') ?? '',
                    style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15, decoration: done ? TextDecoration.lineThrough : null, color: done ? scheme.outline : null),
                  ),
                ),
              ]),
              if (note.str('body') != null) ...[
                const SizedBox(height: 4),
                Text(note.str('body')!, maxLines: 3, overflow: TextOverflow.ellipsis, style: TextStyle(color: scheme.onSurfaceVariant)),
              ],
              if (reminder != null) ...[
                const SizedBox(height: 8),
                Tag(fmtDateTime(reminder, lang: tr.lang), color: late ? Accents.red : Accents.amber, icon: Iconsax.alarm),
              ],
            ]),
          ),
        ]),
      ),
    );
  }
}

/// Add or edit a note; [todo] fixes it as a to-do (true) or a note (false).
Future<void> openNoteEditor(BuildContext context, WidgetRef ref, Json? note, {bool? todo}) async {
  final tr = ref.read(trProvider);
  final title = todo == true ? tr(note == null ? 'New to-do' : 'Edit to-do') : tr(note == null ? 'New note' : 'Edit note');
  final saved = await showActionSheet<bool>(context, title: title, builder: (_) => _NoteEditor(note: note, fixedTodo: todo));
  if (saved == true) ref.invalidate(notesProvider);
}

class _NoteEditor extends ConsumerStatefulWidget {
  const _NoteEditor({this.note, this.fixedTodo});
  final Json? note;
  final bool? fixedTodo;

  @override
  ConsumerState<_NoteEditor> createState() => _NoteEditorState();
}

class _NoteEditorState extends ConsumerState<_NoteEditor> {
  late final _title = TextEditingController(text: widget.note?.str('title'));
  late final _body = TextEditingController(text: widget.note?.str('body'));
  late bool _todo = widget.fixedTodo ?? widget.note?.str('type') == 'TODO';
  late bool _pinned = widget.note?.flag('isPinned') ?? false;
  late DateTime? _reminder = widget.note?.date('reminderAt');
  bool _saving = false;

  @override
  void dispose() {
    _title.dispose();
    _body.dispose();
    super.dispose();
  }

  Future<void> _pickReminder() async {
    final now = DateTime.now();
    final date = await showDatePicker(context: context, firstDate: DateTime(now.year, now.month, now.day), lastDate: now.add(const Duration(days: 365)), initialDate: _reminder ?? now);
    if (date == null || !mounted) return;
    final time = await showTimePicker(context: context, initialTime: TimeOfDay.fromDateTime(_reminder ?? now.add(const Duration(hours: 1))));
    if (time == null) return;
    setState(() => _reminder = DateTime(date.year, date.month, date.day, time.hour, time.minute));
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    if (_title.text.trim().isEmpty) return showMessage(context, tr('Add a title'), error: true);
    setState(() => _saving = true);
    try {
      final body = {
        'type': _todo ? 'TODO' : 'NOTE',
        'title': _title.text.trim(),
        'body': _body.text.trim().isEmpty ? null : _body.text.trim(),
        'isPinned': _pinned,
        'reminderAt': _reminder?.toUtc().toIso8601String(),
      };
      final result = await ref.read(syncProvider).submit(
            method: widget.note == null ? 'POST' : 'PATCH',
            path: widget.note == null ? '/notes' : '/notes/${widget.note!.str('id')}',
            body: body,
            label: '${tr('Note')} · ${_title.text.trim()}',
            kind: 'note',
          );
      if (!mounted) return;
      Navigator.of(context).pop(true);
      showMessage(context, result == SubmitResult.queued ? tr('Saved on phone — will send when online') : tr('Saved'));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (widget.fixedTodo == null) SegmentedButton<bool>(
        segments: [
          ButtonSegment(value: false, label: Text(tr('Note')), icon: const Icon(Iconsax.note_2, size: 18)),
          ButtonSegment(value: true, label: Text(tr('To-do')), icon: const Icon(Iconsax.task_square, size: 18)),
        ],
        selected: {_todo},
        showSelectedIcon: false,
        onSelectionChanged: (s) => setState(() => _todo = s.first),
      ),
      if (widget.fixedTodo == null) const SizedBox(height: 14),
      TextField(controller: _title, autofocus: widget.note == null, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: '${tr('Title')} *')),
      const SizedBox(height: 12),
      TextField(controller: _body, minLines: 3, maxLines: 8, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: tr('Details'))),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(
          child: OutlinedButton.icon(
            onPressed: _pickReminder,
            icon: const Icon(Iconsax.alarm, size: 18),
            label: Text(_reminder == null ? tr('Add reminder') : fmtDateTime(_reminder, lang: tr.lang)),
          ),
        ),
        if (_reminder != null) IconButton(onPressed: () => setState(() => _reminder = null), icon: const Icon(Iconsax.close_circle)),
      ]),
      SwitchListTile(
        contentPadding: EdgeInsets.zero,
        value: _pinned,
        onChanged: (v) => setState(() => _pinned = v),
        title: Text(tr('Pin to top')),
        secondary: const Icon(Iconsax.star_1),
      ),
      if (_reminder != null)
        Text(tr('You will get a notification and an email when it is due.'), style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)).animate().fadeIn(),
      const SizedBox(height: 14),
      FilledButton.icon(
        onPressed: _saving ? null : _save,
        icon: _saving ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.tick_circle),
        label: Text(tr('Save')),
      ),
    ]);
  }
}
