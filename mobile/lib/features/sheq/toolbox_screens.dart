import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/photo_field.dart';
import '../../widgets/ui.dart';
import 'sheq_data.dart';

/// GET /sheq/training-people — employees with a login (speakers, invitees)
/// and drivers linked to one. Same picker source as the web toolbox page.
final _toolboxPeopleProvider = FutureProvider.autoDispose<Json>((ref) async {
  try {
    return asJson(await ref.watch(apiProvider).get('/sheq/training-people'));
  } catch (_) {
    return const {'employees': [], 'drivers': []};
  }
});

/// Invitees are attendance rows with no confirmedAt until marked present.
bool _attended(Json a) => a.date('confirmedAt') != null;

/// Toolbox talks: plan one with speakers and invitees, take attendance, close
/// it out and thank the people who came.
class ToolboxTalksScreen extends ConsumerStatefulWidget {
  const ToolboxTalksScreen({super.key});

  @override
  ConsumerState<ToolboxTalksScreen> createState() => _ToolboxTalksScreenState();
}

class _ToolboxTalksScreenState extends ConsumerState<ToolboxTalksScreen> {
  String _filter = 'PLANNED';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Toolbox talks'))),
      floatingActionButton: FloatingActionButton.extended(
        heroTag: 'new-talk',
        onPressed: () => showActionSheet<void>(context, title: tr('New toolbox talk'), builder: (_) => const _NewTalkSheet()),
        icon: const Icon(Iconsax.add),
        label: Text(tr('New talk')),
      ),
      body: AsyncBody<List<Json>>(
        value: ref.watch(toolboxTalksProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(toolboxTalksProvider.future).then((_) {}),
        builder: (rows) {
          final filters = {
            'PLANNED': rows.where((t) => t.str('status') == 'PLANNED').toList(),
            'COMPLETED': rows.where((t) => t.str('status') == 'COMPLETED').toList(),
          };
          final visible = filters[_filter]!;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
            FilterPills<String>(
              options: filters.keys.toList(),
              value: _filter,
              counts: filters.map((k, v) => MapEntry(k, v.length)),
              label: (k) => tr(k == 'PLANNED' ? 'Planned' : 'Completed'),
              onChanged: (k) => setState(() => _filter = k),
            ),
            const SizedBox(height: 14),
            if (visible.isEmpty) EmptyView(title: tr('Nothing here'), icon: Iconsax.people),
            for (var i = 0; i < visible.length; i++) _TalkTile(talk: visible[i]).animateIn(i),
          ]);
        },
      ),
    );
  }
}

class _TalkTile extends ConsumerWidget {
  const _TalkTile({required this.talk});
  final Json talk;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final attendance = talk.list('attendance');
    // _count.attendance counts confirmed attendees only; rows without confirmedAt are invites.
    final attended = (talk.obj('_count')?.number('attendance') ?? attendance.where(_attended).length).round();
    final invited = attendance.where((a) => !_attended(a)).length;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: TileCard(
        icon: Iconsax.people,
        iconColor: talk.str('status') == 'COMPLETED' ? Accents.green : Accents.blue,
        title: talk.str('topic') ?? '',
        subtitle: [
          talk.str('talkNumber'),
          talk.str('location'),
          if ((talk.date('conductedAt') ?? talk.date('scheduledFor')) case final at?) fmtDateTime(at, lang: tr.lang),
          if (talk.str('speakerName') != null) '${tr('Speaker')}: ${talk.str('speakerName')}',
        ].whereType<String>().join(' · '),
        trailing: Tag(fmtNum(attended, decimals: 0), color: Accents.teal, icon: Iconsax.user_tick),
        footer: invited > 0 ? Wrap(children: [Tag('$invited ${tr('invited')}', color: Accents.violet, icon: Iconsax.sms)]) : null,
        onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ToolboxTalkScreen(talkId: talk.str('id')!))),
      ),
    );
  }
}

/// One choice in the people picker.
class _Person {
  const _Person(this.id, this.name, this.detail);
  final String id;
  final String name;
  final String? detail;
}

List<_Person> _employees(Json people, {bool byUser = false}) => [
      for (final e in people.list('employees'))
        if ((byUser ? e.str('userId') : e.str('id')) != null)
          _Person((byUser ? e.str('userId') : e.str('id'))!, e.str('name') ?? '—', e.str('employeeNo')),
    ];

List<_Person> _drivers(Json people) => [
      for (final d in people.list('drivers'))
        if (d.str('id') != null) _Person(d.str('id')!, d.str('name') ?? '—', (d.str('truck') ?? '').isEmpty ? null : d.str('truck')),
    ];

/// Searchable multi-select bottom sheet; returns the chosen ids (null = cancelled).
Future<Set<String>?> _pickPeople(BuildContext context, {required String title, required List<_Person> options, required Set<String> selected}) =>
    showModalBottomSheet<Set<String>>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (_) => _PeoplePicker(title: title, options: options, selected: selected),
    );

class _PeoplePicker extends ConsumerStatefulWidget {
  const _PeoplePicker({required this.title, required this.options, required this.selected});
  final String title;
  final List<_Person> options;
  final Set<String> selected;

  @override
  ConsumerState<_PeoplePicker> createState() => _PeoplePickerState();
}

class _PeoplePickerState extends ConsumerState<_PeoplePicker> {
  late final Set<String> _chosen = {...widget.selected};
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final q = _q.trim().toLowerCase();
    final shown = q.isEmpty ? widget.options : widget.options.where((p) => '${p.name} ${p.detail ?? ''}'.toLowerCase().contains(q)).toList();
    return SizedBox(
      height: MediaQuery.sizeOf(context).height * .8,
      child: Padding(
        padding: EdgeInsets.fromLTRB(16, 0, 16, 12 + MediaQuery.viewInsetsOf(context).bottom),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(widget.title, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 18)),
          const SizedBox(height: 10),
          SearchField(hint: tr('Search name, ID or truck'), onChanged: (v) => setState(() => _q = v)),
          const SizedBox(height: 8),
          Expanded(
            child: shown.isEmpty
                ? EmptyView(title: tr('No one matches'), icon: Iconsax.user_search)
                : ListView.builder(
                    itemCount: shown.length,
                    itemBuilder: (_, i) {
                      final p = shown[i];
                      return CheckboxListTile(
                        value: _chosen.contains(p.id),
                        contentPadding: EdgeInsets.zero,
                        controlAffinity: ListTileControlAffinity.leading,
                        title: Text(p.name, style: const TextStyle(fontWeight: FontWeight.w700)),
                        subtitle: p.detail == null ? null : Text(p.detail!),
                        onChanged: (v) => setState(() => v == true ? _chosen.add(p.id) : _chosen.remove(p.id)),
                      );
                    },
                  ),
          ),
          const SizedBox(height: 8),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(_chosen),
            child: Text(_chosen.isEmpty ? tr('Done') : '${tr('Done')} · ${_chosen.length}'),
          ),
        ]),
      ),
    );
  }
}

/// A picker field: label, chosen names as chips, tap to change.
class _PickerField extends ConsumerWidget {
  const _PickerField({required this.label, required this.icon, required this.options, required this.selected, required this.onChanged});
  final String label;
  final IconData icon;
  final List<_Person> options;
  final Set<String> selected;
  final ValueChanged<Set<String>> onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final names = {for (final p in options) p.id: p.name};
    return InkWell(
      borderRadius: BorderRadius.circular(14),
      onTap: () async {
        final picked = await _pickPeople(context, title: label, options: options, selected: selected);
        if (picked != null) onChanged(picked);
      },
      child: InputDecorator(
        decoration: InputDecoration(labelText: label, prefixIcon: Icon(icon), suffixIcon: const Icon(Iconsax.arrow_down_1, size: 18)),
        child: selected.isEmpty
            ? Text(tr('Tap to choose'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant))
            : Wrap(spacing: 6, runSpacing: 6, children: [for (final id in selected) Tag(names[id] ?? id, color: Accents.blue)]),
      ),
    );
  }
}

class _NewTalkSheet extends ConsumerStatefulWidget {
  const _NewTalkSheet();

  @override
  ConsumerState<_NewTalkSheet> createState() => _NewTalkSheetState();
}

class _NewTalkSheetState extends ConsumerState<_NewTalkSheet> {
  final _topic = TextEditingController();
  final _category = TextEditingController();
  final _location = TextEditingController();
  final _speakerName = TextEditingController();
  DateTime _when = DateTime.now();
  Set<String> _speakers = {};
  Set<String> _inviteEmployees = {};
  Set<String> _inviteDrivers = {};
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_topic, _category, _location, _speakerName]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _pickWhen() async {
    final now = DateTime.now();
    final day = await showDatePicker(context: context, initialDate: _when, firstDate: now.subtract(const Duration(days: 30)), lastDate: now.add(const Duration(days: 365)));
    if (day == null || !mounted) return;
    final time = await showTimePicker(context: context, initialTime: TimeOfDay.fromDateTime(_when));
    setState(() => _when = DateTime(day.year, day.month, day.day, time?.hour ?? _when.hour, time?.minute ?? _when.minute));
  }

  Future<void> _create() async {
    final tr = ref.read(trProvider);
    if (_topic.text.trim().length < 3) return showMessage(context, tr('Add the talk topic.'), error: true);
    final people = ref.read(_toolboxPeopleProvider).value ?? const {};
    // Speaker names shown on the talk: chosen employees plus any external presenter.
    final speakerNames = [
      for (final e in people.list('employees'))
        if (_speakers.contains(e.str('userId'))) e.str('name'),
      if (_speakerName.text.trim().isNotEmpty) _speakerName.text.trim(),
    ].whereType<String>().join(', ');
    setState(() => _busy = true);
    try {
      final talk = asJson(await ref.read(apiProvider).post('/sheq/toolbox-talks', {
        'topic': _topic.text.trim(),
        if (_category.text.trim().isNotEmpty) 'category': _category.text.trim(),
        if (_location.text.trim().isNotEmpty) 'location': _location.text.trim(),
        // UTC instant so the day-before reminder lands on the right day.
        'scheduledFor': _when.toUtc().toIso8601String(),
        if (speakerNames.isNotEmpty) 'speakerName': speakerNames,
        'speakerUserIds': _speakers.toList(),
        'inviteeEmployeeIds': _inviteEmployees.toList(),
        'inviteeDriverIds': _inviteDrivers.toList(),
      }));
      ref.invalidate(toolboxTalksProvider);
      if (!mounted) return;
      final invited = _inviteEmployees.length + _inviteDrivers.length;
      final navigator = Navigator.of(context);
      navigator.pop();
      showMessage(context, invited > 0 ? '${tr('Talk created')} · $invited ${tr('invited and notified')}' : tr('Talk created'));
      navigator.push(MaterialPageRoute(builder: (_) => ToolboxTalkScreen(talkId: talk.str('id')!)));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final people = ref.watch(_toolboxPeopleProvider).value ?? const {};
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      TextField(controller: _topic, autofocus: true, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: '${tr('Topic')} *', prefixIcon: const Icon(Iconsax.message_text))),
      const SizedBox(height: 12),
      TextField(controller: _category, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: tr('Category'))),
      const SizedBox(height: 12),
      TextField(controller: _location, decoration: InputDecoration(labelText: tr('Location / landmark'), prefixIcon: const Icon(Iconsax.location))),
      const SizedBox(height: 12),
      InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: _pickWhen,
        child: InputDecorator(
          decoration: InputDecoration(labelText: tr('Date & time'), prefixIcon: const Icon(Iconsax.calendar_1)),
          child: Text(fmtDateTime(_when, lang: tr.lang)),
        ),
      ),
      const SizedBox(height: 12),
      _PickerField(
        label: tr('Employee speakers'), icon: Iconsax.microphone_2,
        options: _employees(people, byUser: true), selected: _speakers,
        onChanged: (v) => setState(() => _speakers = v),
      ),
      const SizedBox(height: 12),
      TextField(controller: _speakerName, textCapitalization: TextCapitalization.words, decoration: InputDecoration(labelText: tr('External speaker (optional)'), prefixIcon: const Icon(Iconsax.user))),
      const SizedBox(height: 12),
      _PickerField(
        label: tr('Invite employees'), icon: Iconsax.people,
        options: _employees(people), selected: _inviteEmployees,
        onChanged: (v) => setState(() => _inviteEmployees = v),
      ),
      const SizedBox(height: 12),
      _PickerField(
        label: tr('Invite drivers'), icon: Iconsax.driving,
        options: _drivers(people), selected: _inviteDrivers,
        onChanged: (v) => setState(() => _inviteDrivers = v),
      ),
      const SizedBox(height: 6),
      Text(tr('Speakers and invitees are notified now and reminded the day before.'), style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
      const SizedBox(height: 16),
      if (_busy) const Center(child: CircularProgressIndicator()) else FilledButton.icon(onPressed: _create, icon: const Icon(Iconsax.add_circle), label: Text(tr('Create talk'))),
    ]);
  }
}

class ToolboxTalkScreen extends ConsumerStatefulWidget {
  const ToolboxTalkScreen({super.key, required this.talkId});
  final String talkId;

  @override
  ConsumerState<ToolboxTalkScreen> createState() => _ToolboxTalkScreenState();
}

class _ToolboxTalkScreenState extends ConsumerState<ToolboxTalkScreen> {
  final _name = TextEditingController();
  final _summary = TextEditingController();
  XFile? _photo;
  bool _busy = false;

  @override
  void dispose() {
    _name.dispose();
    _summary.dispose();
    super.dispose();
  }

  void _reload() {
    ref.invalidate(toolboxTalkProvider(widget.talkId));
    ref.invalidate(toolboxTalksProvider);
  }

  Future<void> _run(Future<void> Function() action) async {
    setState(() => _busy = true);
    try {
      await action();
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _addAttendee() async {
    final names = _name.text.split(RegExp(r'[,\n]')).map((n) => n.trim()).where((n) => n.isNotEmpty).toList();
    if (names.isEmpty) return;
    await _run(() async {
      await ref.read(apiProvider).post('/sheq/toolbox-talks/${widget.talkId}/attendance', {
        'attendees': [for (final n in names) {'attendeeName': n}],
      });
      HapticFeedback.lightImpact();
      _name.clear();
      _reload();
    });
  }

  /// Adds (or confirms an invite for) employees/drivers picked from the list.
  Future<void> _addPeople({List<String> employeeIds = const [], List<String> driverIds = const []}) async {
    if (employeeIds.isEmpty && driverIds.isEmpty) return;
    await _run(() async {
      await ref.read(apiProvider).post('/sheq/toolbox-talks/${widget.talkId}/attendance', {
        'attendees': [
          for (final id in employeeIds) {'employeeId': id},
          for (final id in driverIds) {'driverId': id},
        ],
      });
      HapticFeedback.lightImpact();
      _reload();
    });
  }

  Future<void> _pickAttendees(Json people, {required bool drivers}) async {
    final tr = ref.read(trProvider);
    final picked = await _pickPeople(
      context,
      title: drivers ? tr('Add drivers') : tr('Add employees'),
      options: drivers ? _drivers(people) : _employees(people),
      selected: const {},
    );
    if (picked == null || picked.isEmpty) return;
    await _addPeople(employeeIds: drivers ? const [] : picked.toList(), driverIds: drivers ? picked.toList() : const []);
  }

  Future<void> _complete() async {
    final tr = ref.read(trProvider);
    await _run(() async {
      final api = ref.read(apiProvider);
      final photo = _photo == null ? null : await api.upload(_photo!, path: '/sheq/uploads');
      await api.post('/sheq/toolbox-talks/${widget.talkId}/complete', {
        if (_summary.text.trim().isNotEmpty) 'summary': _summary.text.trim(),
        if (photo != null) 'photoKeys': [photo['key']],
      });
      _reload();
      if (mounted) showMessage(context, tr('Toolbox talk completed'));
    });
  }

  Future<void> _sendThanks() async {
    final tr = ref.read(trProvider);
    await _run(() async {
      final r = asJson(await ref.read(apiProvider).post('/sheq/toolbox-talks/${widget.talkId}/recognize', {}));
      _reload();
      if (mounted) showMessage(context, '${tr('Thanks sent to')} ${fmtNum(r.number('notified'), decimals: 0)} ${tr('attendees')}');
    });
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final people = ref.watch(_toolboxPeopleProvider).value ?? const {};
    final employeeName = {for (final e in people.list('employees')) e.str('id'): e.str('name')};
    final driverName = {for (final d in people.list('drivers')) d.str('id'): d.str('name')};
    String nameOf(Json a) =>
        a.str('attendeeName') ?? employeeName[a.str('employeeId')] ?? driverName[a.str('driverId')] ?? (a.str('driverId') != null ? tr('Driver') : tr('Employee'));
    return Scaffold(
      appBar: AppBar(title: Text(tr('Toolbox talk'))),
      body: AsyncBody<Json>(
        value: ref.watch(toolboxTalkProvider(widget.talkId)),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(toolboxTalkProvider(widget.talkId).future).then((_) {}),
        builder: (talk) {
          final planned = talk.str('status') == 'PLANNED';
          final completed = talk.str('status') == 'COMPLETED';
          final attendance = talk.list('attendance');
          final attended = attendance.where(_attended).toList();
          final invited = attendance.where((a) => !_attended(a)).toList();
          final canThank = completed && attended.any((a) => a.date('recognitionSentAt') == null && (a.str('employeeId') != null || a.str('driverId') != null));
          final photos = (talk['photoKeys'] is List ? talk['photoKeys'] as List : const []).whereType<String>().toList();
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            SectionCard(
              title: talk.str('talkNumber'),
              icon: Iconsax.people,
              trailing: StatusChip(talk.str('status')),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Text(talk.str('topic') ?? '', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                const SizedBox(height: 10),
                Wrap(spacing: 6, runSpacing: 6, children: [
                  if (talk.str('category') != null) Tag(talk.str('category')!, color: Accents.violet),
                  if (talk.str('location') != null) Tag(talk.str('location')!, color: Accents.slate, icon: Iconsax.location),
                  Tag(fmtDateTime(talk.date('conductedAt') ?? talk.date('scheduledFor'), lang: tr.lang), color: Accents.slate, icon: Iconsax.calendar_1),
                  if (talk.str('speakerName') != null) Tag('${tr('Speaker')}: ${talk.str('speakerName')}', color: Accents.blue, icon: Iconsax.microphone_2),
                ]),
                if (talk.str('summary') != null) ...[const SizedBox(height: 12), Text(talk.str('summary')!, style: const TextStyle(fontSize: 15))],
              ]),
            ),
            for (final url in photos.map(ref.read(apiProvider).absoluteUrl).whereType<String>())
              Padding(
                padding: const EdgeInsets.only(top: 12),
                child: ClipRRect(borderRadius: BorderRadius.circular(14), child: Image.network(url, height: 180, fit: BoxFit.cover, errorBuilder: (_, _, _) => const SizedBox.shrink())),
              ),
            if (canThank) ...[
              const SizedBox(height: 12),
              FilledButton.tonalIcon(
                onPressed: _busy ? null : _sendThanks,
                icon: const Icon(Iconsax.medal_star),
                label: Text(tr('Send thanks to attendees')),
              ),
            ],
            if (invited.isNotEmpty) ...[
              SectionHeader(tr('Invited'), count: invited.length),
              for (final a in invited)
                ListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Iconsax.sms, color: Accents.violet),
                  title: Text(nameOf(a), style: const TextStyle(fontWeight: FontWeight.w700)),
                  subtitle: Text(tr('Invited')),
                  trailing: planned
                      ? TextButton.icon(
                          onPressed: _busy ? null : () => _addPeople(employeeIds: [?a.str('employeeId')], driverIds: [?a.str('driverId')]),
                          icon: const Icon(Iconsax.tick_circle, size: 18),
                          label: Text(tr('Mark present')),
                        )
                      : Tag(tr('Did not attend'), color: Accents.slate),
                ),
            ],
            SectionHeader(tr('Attended'), count: attended.length),
            if (planned) ...[
              Row(children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: _busy ? null : () => _pickAttendees(people, drivers: false),
                    icon: const Icon(Iconsax.people),
                    label: Text(tr('Add employees')),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: _busy ? null : () => _pickAttendees(people, drivers: true),
                    icon: const Icon(Iconsax.driving),
                    label: Text(tr('Add drivers')),
                  ),
                ),
              ]),
              const SizedBox(height: 10),
              Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Expanded(
                  child: TextField(
                    controller: _name,
                    textCapitalization: TextCapitalization.words,
                    textInputAction: TextInputAction.done,
                    onSubmitted: (_) => _addAttendee(),
                    decoration: InputDecoration(labelText: tr('Other attendee name'), helperText: tr('Separate several names with commas'), isDense: true),
                  ),
                ),
                const SizedBox(width: 8),
                IconButton.filled(onPressed: _busy ? null : _addAttendee, icon: const Icon(Iconsax.user_add)),
              ]),
              const SizedBox(height: 10),
            ],
            if (attended.isEmpty) Text(tr('No one signed in yet.'), style: TextStyle(color: scheme.onSurfaceVariant)),
            for (final a in attended)
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Iconsax.user_tick, color: Accents.teal),
                title: Text(nameOf(a), style: const TextStyle(fontWeight: FontWeight.w700)),
                subtitle: Text(fmtDateTime(a.date('confirmedAt'), lang: tr.lang)),
                trailing: a.date('recognitionSentAt') != null
                    ? Tag(tr('Thanked'), color: Accents.green, icon: Iconsax.medal_star)
                    : Tag(tr('Attended'), color: Accents.teal),
              ),
            if (planned) ...[
              SectionHeader(tr('Close out')),
              TextField(controller: _summary, minLines: 2, maxLines: 5, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: tr('Key points discussed'))),
              const SizedBox(height: 12),
              PhotoField(label: 'Photo (optional)', file: _photo, onChanged: (f) => setState(() => _photo = f)),
              const SizedBox(height: 16),
              FilledButton.icon(
                onPressed: _busy || attended.isEmpty ? null : _complete,
                icon: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.tick_circle),
                label: Text(tr('Mark talk completed')),
              ),
              if (attended.isEmpty) ...[
                const SizedBox(height: 6),
                Text(tr('Mark at least one attendee present first.'), textAlign: TextAlign.center, style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
              ],
            ],
          ]);
        },
      ),
    );
  }
}
