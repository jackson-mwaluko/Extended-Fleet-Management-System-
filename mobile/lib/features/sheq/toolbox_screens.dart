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

/// Toolbox talks: plan or record one on site, take attendance, close it out.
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
            for (var i = 0; i < visible.length; i++)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: TileCard(
                  icon: Iconsax.people,
                  iconColor: visible[i].str('status') == 'COMPLETED' ? Accents.green : Accents.blue,
                  title: visible[i].str('topic') ?? '',
                  subtitle: [
                    visible[i].str('talkNumber'),
                    visible[i].str('location'),
                    if ((visible[i].date('conductedAt') ?? visible[i].date('scheduledFor')) case final at?) fmtDateTime(at, lang: tr.lang),
                  ].whereType<String>().join(' · '),
                  trailing: Tag(fmtNum(visible[i].obj('_count')?.number('attendance') ?? 0, decimals: 0), color: Accents.teal, icon: Iconsax.user_tick),
                  onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ToolboxTalkScreen(talkId: visible[i].str('id')!))),
                ).animateIn(i),
              ),
          ]);
        },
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
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_topic, _category, _location]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _create() async {
    final tr = ref.read(trProvider);
    if (_topic.text.trim().length < 3) return showMessage(context, tr('Add the talk topic.'), error: true);
    setState(() => _busy = true);
    try {
      final talk = asJson(await ref.read(apiProvider).post('/sheq/toolbox-talks', {
        'topic': _topic.text.trim(),
        if (_category.text.trim().isNotEmpty) 'category': _category.text.trim(),
        if (_location.text.trim().isNotEmpty) 'location': _location.text.trim(),
        'scheduledFor': DateTime.now().toIso8601String(),
      }));
      ref.invalidate(toolboxTalksProvider);
      if (!mounted) return;
      final navigator = Navigator.of(context);
      navigator.pop();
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
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      TextField(controller: _topic, autofocus: true, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: '${tr('Topic')} *', prefixIcon: const Icon(Iconsax.message_text))),
      const SizedBox(height: 12),
      TextField(controller: _category, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: tr('Category'))),
      const SizedBox(height: 12),
      TextField(controller: _location, decoration: InputDecoration(labelText: tr('Location / landmark'), prefixIcon: const Icon(Iconsax.location))),
      const SizedBox(height: 16),
      if (_busy) const Center(child: CircularProgressIndicator()) else FilledButton.icon(onPressed: _create, icon: const Icon(Iconsax.play), label: Text(tr('Start talk'))),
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
      ref.invalidate(toolboxTalkProvider(widget.talkId));
      ref.invalidate(toolboxTalksProvider);
    });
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
      ref.invalidate(toolboxTalkProvider(widget.talkId));
      ref.invalidate(toolboxTalksProvider);
      if (mounted) showMessage(context, tr('Toolbox talk completed'));
    });
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Toolbox talk'))),
      body: AsyncBody<Json>(
        value: ref.watch(toolboxTalkProvider(widget.talkId)),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(toolboxTalkProvider(widget.talkId).future).then((_) {}),
        builder: (talk) {
          final planned = talk.str('status') == 'PLANNED';
          final attendance = talk.list('attendance');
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
                ]),
                if (talk.str('summary') != null) ...[const SizedBox(height: 12), Text(talk.str('summary')!, style: const TextStyle(fontSize: 15))],
              ]),
            ),
            for (final url in photos.map(ref.read(apiProvider).absoluteUrl).whereType<String>())
              Padding(
                padding: const EdgeInsets.only(top: 12),
                child: ClipRRect(borderRadius: BorderRadius.circular(14), child: Image.network(url, height: 180, fit: BoxFit.cover, errorBuilder: (_, _, _) => const SizedBox.shrink())),
              ),
            SectionHeader(tr('Attendance'), count: attendance.length),
            if (planned) ...[
              Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Expanded(
                  child: TextField(
                    controller: _name,
                    textCapitalization: TextCapitalization.words,
                    textInputAction: TextInputAction.done,
                    onSubmitted: (_) => _addAttendee(),
                    decoration: InputDecoration(labelText: tr('Attendee name'), helperText: tr('Separate several names with commas'), isDense: true),
                  ),
                ),
                const SizedBox(width: 8),
                IconButton.filled(onPressed: _busy ? null : _addAttendee, icon: const Icon(Iconsax.user_add)),
              ]),
              const SizedBox(height: 10),
            ],
            if (attendance.isEmpty) Text(tr('No one signed in yet.'), style: TextStyle(color: scheme.onSurfaceVariant)),
            for (final a in attendance)
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Iconsax.user_tick, color: Accents.teal),
                title: Text(a.str('attendeeName') ?? tr('Employee'), style: const TextStyle(fontWeight: FontWeight.w700)),
                trailing: Text(fmtDateTime(a.date('confirmedAt'), lang: tr.lang), style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
              ),
            if (planned) ...[
              SectionHeader(tr('Close out')),
              TextField(controller: _summary, minLines: 2, maxLines: 5, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: tr('Key points discussed'))),
              const SizedBox(height: 12),
              PhotoField(label: 'Photo (optional)', file: _photo, onChanged: (f) => setState(() => _photo = f)),
              const SizedBox(height: 16),
              FilledButton.icon(
                onPressed: _busy || attendance.isEmpty ? null : _complete,
                icon: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.tick_circle),
                label: Text(tr('Mark talk completed')),
              ),
              if (attendance.isEmpty) ...[
                const SizedBox(height: 6),
                Text(tr('Record at least one attendee first.'), textAlign: TextAlign.center, style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
              ],
            ],
          ]);
        },
      ),
    );
  }
}
