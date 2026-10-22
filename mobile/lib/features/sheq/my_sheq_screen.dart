import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/session.dart';
import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/resource.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';

/// GET /sheq/my-schedule — my training, toolbox talks, meetings and the
/// controlled documents I still have to acknowledge. Works for every user.
const mySheqScheduleResource = Resource('/sheq/my-schedule');
final mySheqScheduleProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await loadResource(ref, mySheqScheduleResource)));

/// Number to badge an entry point with: documents to read + upcoming invites.
final mySheqAttentionProvider = Provider.autoDispose<int>((ref) {
  final counts = ref.watch(mySheqScheduleProvider).value?.obj('counts');
  if (counts == null) return 0;
  return ((counts.number('documentsToAcknowledge') ?? 0) + (counts.number('invitations') ?? 0) + (counts.number('upcomingTraining') ?? 0)).round();
});

bool _upcoming(DateTime? d) => d != null && d.isAfter(DateTime.now());

class MySheqScreen extends ConsumerWidget {
  const MySheqScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('My training & invitations'))),
      body: AsyncBody<Json>(
        value: ref.watch(mySheqScheduleProvider),
        resource: mySheqScheduleResource,
        provider: mySheqScheduleProvider,
        skeletonHeader: false,
        onRefresh: () => ref.refresh(mySheqScheduleProvider.future).then((_) {}),
        builder: (data) => _Body(data: data),
      ),
    );
  }
}

class _Body extends ConsumerWidget {
  const _Body({required this.data});
  final Json data;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final counts = data.obj('counts') ?? const {};
    final docs = data.list('documents');
    final toRead = docs.where((d) => d.date('acknowledgedAt') == null).toList();
    final read = docs.where((d) => d.date('acknowledgedAt') != null).toList();
    final training = data.list('training');
    final upcomingTraining = training.where((t) => t.date('completedAt') == null && (t.date('sessionAt') == null || _upcoming(t.date('sessionAt')))).toList();
    final history = training.where((t) => !upcomingTraining.contains(t)).toList();
    final talks = data.list('toolboxTalks');
    final meetings = data.list('meetings');
    final nothing = docs.isEmpty && training.isEmpty && talks.isEmpty && meetings.isEmpty;
    var i = 0;

    return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
      KpiGrid(children: [
        KpiTile(label: tr('Documents to read'), value: counts.number('documentsToAcknowledge') ?? 0, icon: Iconsax.document_text, color: Accents.violet, highlight: (counts.number('documentsToAcknowledge') ?? 0) > 0),
        KpiTile(label: tr('Upcoming training'), value: counts.number('upcomingTraining') ?? 0, icon: Iconsax.teacher, color: Accents.blue),
        KpiTile(label: tr('Invitations'), value: counts.number('invitations') ?? 0, icon: Iconsax.calendar_tick, color: Accents.teal, caption: tr('Toolbox talks and meetings')),
      ]),
      if (nothing) ...[
        const SizedBox(height: 24),
        EmptyView(title: tr('Nothing scheduled for you'), icon: Iconsax.calendar_1),
      ],
      if (toRead.isNotEmpty) ...[
        SectionHeader(tr('Documents to read'), count: toRead.length),
        for (final d in toRead) Padding(padding: const EdgeInsets.only(bottom: 8), child: _DocumentCard(doc: d).animateIn(i++)),
      ],
      if (upcomingTraining.isNotEmpty) ...[
        SectionHeader(tr('Upcoming training'), count: upcomingTraining.length),
        for (final t in upcomingTraining) Padding(padding: const EdgeInsets.only(bottom: 8), child: _TrainingCard(row: t).animateIn(i++)),
      ],
      if (talks.isNotEmpty) ...[
        SectionHeader(tr('Toolbox talks'), count: talks.length),
        for (final t in talks) Padding(padding: const EdgeInsets.only(bottom: 8), child: _TalkCard(row: t).animateIn(i++)),
      ],
      if (meetings.isNotEmpty) ...[
        SectionHeader(tr('Meetings'), count: meetings.length),
        for (final m in meetings) Padding(padding: const EdgeInsets.only(bottom: 8), child: _MeetingCard(row: m).animateIn(i++)),
      ],
      if (history.isNotEmpty) ...[
        SectionHeader(tr('Training history'), count: history.length),
        for (final t in history) Padding(padding: const EdgeInsets.only(bottom: 8), child: _TrainingCard(row: t).animateIn(i++)),
      ],
      if (read.isNotEmpty) ...[
        SectionHeader(tr('Documents you have read'), count: read.length),
        for (final d in read) Padding(padding: const EdgeInsets.only(bottom: 8), child: _DocumentCard(doc: d).animateIn(i++)),
      ],
    ]);
  }
}

String _when(Tr tr, DateTime? at, String? place) =>
    [if (at != null) fmtDateTime(at.toLocal(), lang: tr.lang), if (place != null && place.isNotEmpty) place].join(' · ');

class _TrainingCard extends ConsumerWidget {
  const _TrainingCard({required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final trainer = row.str('role') == 'TRAINER';
    final session = row.date('sessionAt');
    final completed = row.date('completedAt');
    final expiry = row.date('expiryDate');
    final expired = expiry != null && expiry.isBefore(DateTime.now());
    final lines = <String>[
      if (session != null || row.str('sessionLocation') != null) _when(tr, session, row.str('sessionLocation')),
      if (!trainer && row.str('trainerName') != null) '${tr('Trainer')}: ${row.str('trainerName')}',
      if (completed != null) '${tr('Completed')} ${fmtDateTime(completed.toLocal(), lang: tr.lang)}',
      if (expiry != null) '${expired ? tr('Expired') : tr('Valid until')} ${fmtDateTime(expiry.toLocal(), lang: tr.lang)}',
      if (session == null && completed == null) tr('Session date to be confirmed'),
    ];
    return TileCard(
      icon: trainer ? Iconsax.teacher : Iconsax.book_1,
      iconColor: completed != null ? (expired ? Accents.red : Accents.green) : Accents.blue,
      title: row.str('trainingName') ?? tr('Training'),
      subtitle: lines.join('\n'),
      trailing: Tag(trainer ? tr('Trainer') : tr('Trainee'), color: trainer ? Accents.violet : Accents.blue),
      footer: _upcoming(session) && completed == null
          ? Text(tr('You will get a reminder the day before.'), style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant))
          : null,
    );
  }
}

class _TalkCard extends ConsumerWidget {
  const _TalkCard({required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final role = row.str('myRole');
    final (label, color) = switch (role) {
      'SPEAKER' => (tr('Speaker'), Accents.violet),
      'ATTENDED' => (tr('Attended'), Accents.green),
      _ => (tr('Invited'), Accents.teal),
    };
    return TileCard(
      icon: Iconsax.people,
      iconColor: color,
      title: row.str('topic') ?? tr('Toolbox talk'),
      subtitle: [
        _when(tr, row.date('scheduledFor'), row.str('location')),
        if (row.str('speakerName') != null) '${tr('Speaker')}: ${row.str('speakerName')}',
        '${row.str('talkNumber') ?? ''} · ${tr.code(row.str('status'))}',
      ].where((s) => s.isNotEmpty).join('\n'),
      trailing: Tag(label, color: color),
    );
  }
}

class _MeetingCard extends ConsumerWidget {
  const _MeetingCard({required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final role = row.str('myRole');
    return TileCard(
      icon: Iconsax.calendar_tick,
      iconColor: Accents.teal,
      title: row.str('title') ?? tr('Meeting'),
      subtitle: [
        _when(tr, row.date('scheduledFor'), row.str('location')),
        '${row.str('meetingNumber') ?? ''} · ${tr.code(row.str('type'))} · ${tr.code(row.str('status'))}',
      ].where((s) => s.isNotEmpty).join('\n'),
      trailing: Tag(
        switch (role) { 'CHAIR' => tr('Chair'), 'SECRETARY' => tr('Secretary'), _ => tr('Attendee') },
        color: role == 'ATTENDEE' ? Accents.blue : Accents.violet,
      ),
    );
  }
}

class _DocumentCard extends ConsumerStatefulWidget {
  const _DocumentCard({required this.doc});
  final Json doc;

  @override
  ConsumerState<_DocumentCard> createState() => _DocumentCardState();
}

class _DocumentCardState extends ConsumerState<_DocumentCard> {
  bool _busy = false;

  Future<void> _acknowledge() async {
    final tr = ref.read(trProvider);
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).post('/sheq/documents/${widget.doc.str('id')}/acknowledge');
      ref.invalidate(mySheqScheduleProvider);
      if (mounted) showMessage(context, tr('Thank you — acknowledgement recorded'));
    } catch (e) {
      if (mounted) showMessage(context, '$e', error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final doc = widget.doc;
    final acknowledged = doc.date('acknowledgedAt');
    final url = ref.read(apiProvider).absoluteUrl(doc.str('fileKey'));
    return TileCard(
      icon: acknowledged != null ? Iconsax.document_like : Iconsax.document_text,
      iconColor: acknowledged != null ? Accents.green : Accents.violet,
      title: doc.str('title') ?? tr('Document'),
      subtitle: [
        '${doc.str('documentNumber') ?? ''} · v${fmtNum(doc.number('version'), decimals: 0)}${doc.str('category') != null ? ' · ${tr.code(doc.str('category'))}' : ''}',
        if (acknowledged != null) '${tr('Read on')} ${fmtDateTime(acknowledged.toLocal(), lang: tr.lang)}',
      ].join('\n'),
      footer: Wrap(spacing: 8, runSpacing: 8, children: [
        if (url != null)
          OutlinedButton.icon(
            onPressed: () => launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication),
            icon: const Icon(Iconsax.document_download, size: 18),
            label: Text(tr('Open document')),
          ),
        if (acknowledged == null)
          FilledButton.icon(
            onPressed: _busy ? null : _acknowledge,
            icon: _busy ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.tick_circle, size: 18),
            label: Text(tr('I have read this')),
          ),
      ]),
    );
  }
}
