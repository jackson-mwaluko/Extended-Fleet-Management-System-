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
import '../notifications/notification_links.dart';
import 'e_office.dart';

/// E-Office workflows on the phone: the Action Centre (everything waiting for
/// me), notices to read and acknowledge, meetings to answer, and service
/// requests to ICT, Administration, HR, Finance and Legal.

String _when(DateTime? d, String lang) => d == null ? '—' : fmtDateTime(d.toLocal(), lang: lang);

/* ── Action Centre ──────────────────────────────────────────────────────── */

const actionCategoryLabels = {
  'SIGNING': 'Signing', 'TASK': 'Tasks', 'APPOINTMENT': 'Appointments', 'CORRESPONDENCE': 'Correspondence',
  'NOTICE': 'Notices', 'SERVICE': 'Service requests', 'MEETING': 'Meetings',
  'KNOWLEDGE': 'Policies & SOPs', 'RESOURCE': 'Bookings', 'REVIEW': 'Document reviews', 'VISITOR': 'Visitors',
  'OPERATIONS': 'Operations',
};
Color actionColor(String? c) => switch (c) {
      'SIGNING' => Accents.blue,
      'TASK' => Accents.violet,
      'APPOINTMENT' => Accents.teal,
      'CORRESPONDENCE' => Accents.amber,
      'NOTICE' => Accents.green,
      'SERVICE' => Accents.blue,
      'KNOWLEDGE' => Accents.teal,
      'RESOURCE' => Accents.blue,
      'REVIEW' => Accents.amber,
      'VISITOR' => Accents.red,
      'OPERATIONS' => Accents.amber,
      _ => Accents.violet,
    };
IconData actionIcon(String? c) => switch (c) {
      'SIGNING' => Iconsax.edit_2,
      'TASK' => Iconsax.task_square,
      'APPOINTMENT' => Iconsax.calendar_tick,
      'CORRESPONDENCE' => Iconsax.sms,
      'NOTICE' => Iconsax.notification_bing,
      'SERVICE' => Iconsax.message_question,
      'KNOWLEDGE' => Iconsax.book,
      'RESOURCE' => Iconsax.building,
      'REVIEW' => Iconsax.document_text,
      'VISITOR' => Iconsax.personalcard,
      'OPERATIONS' => Iconsax.truck,
      _ => Iconsax.people,
    };

final actionCentreProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/doc-centre/action-centre', query: {'kind': 'ACTION'}, cache: false));
});

class ActionCentreScreen extends ConsumerStatefulWidget {
  const ActionCentreScreen({super.key});
  @override
  ConsumerState<ActionCentreScreen> createState() => _ActionCentreScreenState();
}

class _ActionCentreScreenState extends ConsumerState<ActionCentreScreen> {
  String category = 'ALL';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final value = ref.watch(actionCentreProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Action Centre'))),
      body: AsyncBody<Json>(
        value: value,
        onRefresh: () async => ref.invalidate(actionCentreProvider),
        builder: (data) {
          final counts = data.obj('counts') ?? const <String, dynamic>{};
          final cats = ['ALL', ...actionCategoryLabels.keys.where((k) => (counts.number(k) ?? 0) > 0)];
          final items = data.list('items').where((x) => category == 'ALL' || x.str('category') == category).toList();
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 32), children: [
            Row(children: [
              Expanded(child: InfoTile(label: tr('Waiting for me'), value: '${(counts.number('total') ?? 0).toInt()}', icon: Iconsax.flash_1)),
              const SizedBox(width: 8),
              Expanded(child: InfoTile(label: tr('Overdue'), value: '${(counts.number('overdue') ?? 0).toInt()}', icon: Iconsax.timer_1)),
            ]),
            const SizedBox(height: 12),
            if (cats.length > 2)
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: ChoicePills<String>(options: cats, value: category, label: (c) => c == 'ALL' ? tr('Everywhere') : tr(actionCategoryLabels[c]!), onChanged: (c) => setState(() => category = c)),
              ),
            const SizedBox(height: 8),
            if (items.isEmpty) EmptyView(title: tr('Nothing is waiting for you'), subtitle: tr('Documents to sign, tasks, requests and meetings that need you appear here.'), icon: Iconsax.flash_1),
            for (final it in items)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: TileCard(
                  icon: actionIcon(it.str('category')),
                  iconColor: it['overdue'] == true ? Accents.red : actionColor(it.str('category')),
                  title: it.str('title') ?? '',
                  subtitle: [
                    tr(it.str('what') ?? ''),
                    if (it.str('forUser') != null) '${tr('For')} ${it.str('forUser')}',
                    if (it.date('dueAt') != null) '${tr('Due')} ${fmtDate(it.date('dueAt')!, lang: tr.lang)}',
                  ].join(' · '),
                  trailing: Tag(it['overdue'] == true ? tr('Overdue') : tr(actionCategoryLabels[it.str('category')] ?? ''), color: it['overdue'] == true ? Accents.red : priorityColor(it.str('priority'))),
                  onTap: () async {
                    final link = it.str('link');
                    if (link == null) return;
                    if (!openOfficeLink(context, Uri.parse(link), session) && !openNotificationLink(context, link, role: session.role, can: session.can, session: session)) {
                      showMessage(context, tr('Open this one on the web.'));
                      return;
                    }
                  },
                ),
              ),
          ]);
        },
      ),
    );
  }
}

/* ── Notices ────────────────────────────────────────────────────────────── */

const noticeKindLabels = {
  'MEMO': 'Memo', 'DIRECTIVE': 'Management directive', 'CIRCULAR': 'Circular', 'DEPARTMENT_NOTICE': 'Department notice', 'ANNOUNCEMENT': 'Announcement', 'URGENT': 'Urgent',
};
Color noticeColor(String? k) => switch (k) { 'URGENT' || 'DIRECTIVE' => Accents.red, 'ANNOUNCEMENT' => Accents.green, 'CIRCULAR' => Accents.teal, _ => Accents.blue };

final noticeFeedProvider = FutureProvider.autoDispose.family<Json, String>((ref, box) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/doc-centre/notices', query: {'box': box, 'pageSize': 50}, cache: false));
});
final noticeProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async => asJson(await ref.watch(apiProvider).get('/doc-centre/notices/$id', cache: false)));

class NoticesScreen extends ConsumerStatefulWidget {
  const NoticesScreen({super.key});
  @override
  ConsumerState<NoticesScreen> createState() => _NoticesScreenState();
}

class _NoticesScreenState extends ConsumerState<NoticesScreen> {
  String box = 'all';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(noticeFeedProvider(box));
    return Scaffold(
      appBar: AppBar(title: Text(tr('Notices'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
          child: ChoicePills<String>(options: const ['all', 'unread', 'pending'], value: box, label: (b) => tr(switch (b) { 'unread' => 'Unread', 'pending' => 'To acknowledge', _ => 'All' }), onChanged: (b) => setState(() => box = b)),
        ),
        Expanded(
          child: AsyncBody<Json>(
            value: value,
            onRefresh: () async => ref.invalidate(noticeFeedProvider(box)),
            builder: (data) {
              final rows = data.list('rows');
              if (rows.isEmpty) return ListView(children: [EmptyView(title: tr('No notices here'), subtitle: tr('When management publishes a memo or announcement for you, it appears here.'), icon: Iconsax.notification_bing)]);
              return ListView.separated(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
                itemCount: rows.length,
                separatorBuilder: (_, _) => const SizedBox(height: 10),
                itemBuilder: (_, i) {
                  final n = rows[i];
                  final mine = n.obj('mine') ?? const <String, dynamic>{};
                  final needsAck = n['requiresAck'] == true && mine['acknowledgedAt'] == null;
                  return TileCard(
                    icon: mine['readAt'] == null ? Iconsax.notification_status : Iconsax.notification_bing,
                    iconColor: noticeColor(n.str('kind')),
                    title: n.str('title') ?? '',
                    subtitle: '${tr(noticeKindLabels[n.str('kind')] ?? '')} · ${n.obj('author')?.str('name') ?? ''} · ${fmtDate(n.date('publishedAt') ?? DateTime.now(), lang: tr.lang)}',
                    trailing: needsAck ? Tag(tr('Acknowledge'), color: Accents.amber) : null,
                    onTap: () async {
                      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => NoticeScreen(id: n.str('id')!)));
                      ref.invalidate(noticeFeedProvider);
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

class NoticeScreen extends ConsumerStatefulWidget {
  const NoticeScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<NoticeScreen> createState() => _NoticeScreenState();
}

class _NoticeScreenState extends ConsumerState<NoticeScreen> {
  bool busy = false;

  Future<void> _acknowledge() async {
    final tr = ref.read(trProvider);
    setState(() => busy = true);
    try {
      await ref.read(apiProvider).post('/doc-centre/notices/${widget.id}/acknowledge');
      ref.invalidate(noticeProvider(widget.id));
      ref.invalidate(actionCentreProvider);
      if (mounted) showMessage(context, tr('Acknowledged'));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(noticeProvider(widget.id));
    return Scaffold(
      appBar: AppBar(title: Text(tr('Notice'))),
      body: AsyncBody<Json>(
        value: value,
        onRefresh: () async => ref.invalidate(noticeProvider(widget.id)),
        builder: (n) {
          final mine = n.obj('mine') ?? const <String, dynamic>{};
          final can = n.obj('can') ?? const <String, dynamic>{};
          return ListView(padding: const EdgeInsets.all(16), children: [
            Wrap(spacing: 6, runSpacing: 6, children: [
              Tag(tr(noticeKindLabels[n.str('kind')] ?? ''), color: noticeColor(n.str('kind'))),
              if (n['requiresAck'] == true)
                Tag(mine['acknowledgedAt'] != null ? tr('Acknowledged') : tr('Acknowledgement needed'), color: mine['acknowledgedAt'] != null ? Accents.green : Accents.amber),
            ]),
            const SizedBox(height: 10),
            Text(n.str('title') ?? '', style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800)),
            const SizedBox(height: 4),
            Text('${n.str('number') ?? ''} · ${n.obj('author')?.str('name') ?? ''} · ${_when(n.date('publishedAt'), tr.lang)}', style: TextStyle(fontSize: 12.5, color: Theme.of(context).colorScheme.onSurfaceVariant)),
            const SizedBox(height: 16),
            SelectableText(n.str('body') ?? '', style: const TextStyle(fontSize: 15.5, height: 1.55)),
            if (n.list('files').isNotEmpty) ...[
              const SizedBox(height: 16),
              Text('${tr('Attachments')}: ${n.list('files').map((f) => f.str('name')).join(', ')}', style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
              Text(tr('Open attachments on the web.'), style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
            ],
            const SizedBox(height: 24),
            if (can['acknowledge'] == true) GradientButton(label: tr('I have read and understood'), icon: Iconsax.tick_circle, onPressed: busy ? null : _acknowledge),
          ]);
        },
      ),
    );
  }
}

/* ── Meetings ───────────────────────────────────────────────────────────── */

const meetingResponseLabels = {'PENDING': 'No reply', 'ACCEPTED': 'Attending', 'DECLINED': 'Not attending'};
const minutesLabels = {'NONE': 'No minutes yet', 'DRAFT': 'Minutes draft', 'IN_REVIEW': 'Minutes in review', 'APPROVED': 'Minutes approved'};
Color responseColor(String? r) => switch (r) { 'ACCEPTED' => Accents.green, 'DECLINED' => Accents.red, _ => Accents.amber };

final meetingListProvider = FutureProvider.autoDispose.family<Json, String>((ref, box) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/doc-centre/meetings', query: {'box': box, 'pageSize': 50}, cache: false));
});
final meetingProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async => asJson(await ref.watch(apiProvider).get('/doc-centre/meetings/$id', cache: false)));

class MeetingsScreen extends ConsumerStatefulWidget {
  const MeetingsScreen({super.key});
  @override
  ConsumerState<MeetingsScreen> createState() => _MeetingsScreenState();
}

class _MeetingsScreenState extends ConsumerState<MeetingsScreen> {
  String box = 'upcoming';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(meetingListProvider(box));
    return Scaffold(
      appBar: AppBar(title: Text(tr('Meetings'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
          child: ChoicePills<String>(options: const ['upcoming', 'past'], value: box, label: (b) => tr(b == 'upcoming' ? 'Coming up' : 'Past'), onChanged: (b) => setState(() => box = b)),
        ),
        Expanded(
          child: AsyncBody<Json>(
            value: value,
            onRefresh: () async => ref.invalidate(meetingListProvider(box)),
            builder: (data) {
              final rows = data.list('rows');
              if (rows.isEmpty) return ListView(children: [EmptyView(title: tr('No meetings here'), subtitle: tr('Meetings you are invited to appear here.'), icon: Iconsax.people)]);
              return ListView.separated(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
                itemCount: rows.length,
                separatorBuilder: (_, _) => const SizedBox(height: 10),
                itemBuilder: (_, i) {
                  final m = rows[i];
                  return TileCard(
                    icon: Iconsax.people,
                    iconColor: m.str('status') == 'CANCELLED' ? Colors.grey : Accents.violet,
                    title: m.str('title') ?? '',
                    subtitle: '${_when(m.date('start'), tr.lang)} · ${m.str('location') ?? tr('Online')}',
                    trailing: m.str('status') == 'CANCELLED'
                        ? Tag(tr('Cancelled'), color: Colors.grey)
                        : m.str('myResponse') != null ? Tag(tr(meetingResponseLabels[m.str('myResponse')] ?? ''), color: responseColor(m.str('myResponse'))) : null,
                    onTap: () async {
                      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => MeetingScreen(id: m.str('id')!)));
                      ref.invalidate(meetingListProvider);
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

class MeetingScreen extends ConsumerStatefulWidget {
  const MeetingScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<MeetingScreen> createState() => _MeetingScreenState();
}

class _MeetingScreenState extends ConsumerState<MeetingScreen> {
  bool busy = false;

  Future<void> _post(String path, Object? body, String done) async {
    final tr = ref.read(trProvider);
    setState(() => busy = true);
    try {
      await ref.read(apiProvider).post('/doc-centre/meetings/${widget.id}/$path', body);
      ref.invalidate(meetingProvider(widget.id));
      ref.invalidate(actionCentreProvider);
      if (mounted) showMessage(context, tr(done));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(meetingProvider(widget.id));
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Meeting'))),
      body: AsyncBody<Json>(
        value: value,
        onRefresh: () async => ref.invalidate(meetingProvider(widget.id)),
        builder: (m) {
          final can = m.obj('can') ?? const <String, dynamic>{};
          final minutes = m.obj('minutes');
          final counts = m.obj('counts') ?? const <String, dynamic>{};
          return ListView(padding: const EdgeInsets.all(16), children: [
            Text(m.str('title') ?? '', style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800)),
            const SizedBox(height: 8),
            Wrap(spacing: 6, runSpacing: 6, children: [
              if (m.str('status') == 'CANCELLED') Tag(tr('Cancelled'), color: Colors.grey),
              if (m.str('myResponse') != null && can['respond'] == true) Tag(tr(meetingResponseLabels[m.str('myResponse')] ?? ''), color: responseColor(m.str('myResponse'))),
              Tag(tr(minutesLabels[m.str('minutesStatus')] ?? ''), color: m.str('minutesStatus') == 'APPROVED' ? Accents.green : Accents.blue),
            ]),
            if (m.str('cancelReason') != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(m.str('cancelReason')!, style: const TextStyle(color: Accents.red))),
            const SizedBox(height: 12),
            InfoGrid(children: [
              InfoTile(label: tr('When'), value: _when(m.date('start'), tr.lang)),
              InfoTile(label: tr('Where'), value: m.str('location') ?? (m.str('onlineLink') != null ? tr('Online') : '—')),
              InfoTile(label: tr('Organiser'), value: m.obj('organizer')?.str('name') ?? '—'),
              InfoTile(label: tr('Replies'), value: '${(counts.number('accepted') ?? 0).toInt()} ✓ · ${(counts.number('declined') ?? 0).toInt()} ✗ · ${(counts.number('pending') ?? 0).toInt()} ?'),
            ]),
            if (m.str('onlineLink') != null) ...[const SizedBox(height: 8), SelectableText(m.str('onlineLink')!, style: TextStyle(color: scheme.primary))],
            if (m.list('agenda').isNotEmpty) ...[
              const SizedBox(height: 16),
              Text(tr('Agenda'), style: const TextStyle(fontWeight: FontWeight.w800)),
              for (final (i, a) in m.list('agenda').indexed) Padding(padding: const EdgeInsets.only(top: 4), child: Text('${i + 1}. ${a.str('title') ?? ''}${a.str('presenter') != null ? ' — ${a.str('presenter')}' : ''}')),
            ],
            const SizedBox(height: 16),
            Text(tr('People'), style: const TextStyle(fontWeight: FontWeight.w800)),
            for (final p in m.list('participants'))
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Row(children: [Expanded(child: Text(p.str('name') ?? '')), Tag(tr(meetingResponseLabels[p.str('response')] ?? ''), color: responseColor(p.str('response')))]),
              ),
            if (minutes != null && minutes.list('items').isNotEmpty) ...[
              const SizedBox(height: 20),
              Text(tr('Minutes'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
              for (final (i, it) in minutes.list('items').indexed) ...[
                const SizedBox(height: 10),
                Text('${i + 1}. ${it.str('title') ?? ''}', style: const TextStyle(fontWeight: FontWeight.w800)),
                if (it.str('discussion') != null) Text(it.str('discussion')!),
                for (final d in (it['decisions'] as List? ?? const [])) Text('• $d'),
                for (final a in it.list('actions')) Text('→ ${a.str('title') ?? ''} (${a.obj('assignee')?.str('name') ?? ''})', style: TextStyle(color: scheme.primary)),
              ],
            ],
            const SizedBox(height: 24),
            Wrap(spacing: 8, runSpacing: 8, children: [
              if (can['respond'] == true && m.str('myResponse') != 'ACCEPTED')
                FilledButton(style: FilledButton.styleFrom(backgroundColor: Accents.green), onPressed: busy ? null : () => _post('respond', {'response': 'ACCEPTED'}, 'You will attend'), child: Text(tr('Attend'))),
              if (can['respond'] == true && m.str('myResponse') != 'DECLINED')
                OutlinedButton(onPressed: busy ? null : () => _post('respond', {'response': 'DECLINED'}, 'The organiser was told'), child: Text(tr('Cannot attend'))),
              if (can['reviewMinutes'] == true)
                FilledButton(onPressed: busy ? null : () => _post('minutes/review', null, 'Marked as reviewed'), child: Text(tr('The minutes are right'))),
              if (can['approveMinutes'] == true)
                FilledButton(style: FilledButton.styleFrom(backgroundColor: Accents.green), onPressed: busy ? null : () => _post('minutes/approve', null, 'Minutes approved'), child: Text(tr('Approve minutes'))),
            ]),
            if (can['writeMinutes'] == true || can['edit'] == true)
              Padding(padding: const EdgeInsets.only(top: 10), child: Text(tr('Write the minutes or change the meeting on the web.'), style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant))),
          ]);
        },
      ),
    );
  }
}

/* ── Service requests ───────────────────────────────────────────────────── */

const srStatusLabels = {
  'SUBMITTED': 'Submitted', 'ASSIGNED': 'Assigned', 'IN_PROGRESS': 'In progress', 'AWAITING_INFORMATION': 'Waiting for information',
  'AWAITING_APPROVAL': 'Waiting for approval', 'RESOLVED': 'Resolved', 'CLOSED': 'Closed', 'REOPENED': 'Reopened', 'REJECTED': 'Rejected',
};
Color srColor(Json r) => r['overdue'] == true
    ? Accents.red
    : switch (r.str('status')) { 'RESOLVED' || 'CLOSED' => Accents.green, 'AWAITING_INFORMATION' || 'REOPENED' => Accents.amber, 'REJECTED' => Accents.red, _ => Accents.blue };

final srListProvider = FutureProvider.autoDispose.family<Json, String>((ref, box) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/doc-centre/service-requests', query: {'box': box, 'pageSize': 50}, cache: false));
});
final srProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async => asJson(await ref.watch(apiProvider).get('/doc-centre/service-requests/$id', cache: false)));
final srCategoriesProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await ref.watch(apiProvider).get('/doc-centre/service-desk/categories', cache: false)));

class ServiceRequestsScreen extends ConsumerStatefulWidget {
  const ServiceRequestsScreen({super.key});
  @override
  ConsumerState<ServiceRequestsScreen> createState() => _ServiceRequestsScreenState();
}

class _ServiceRequestsScreenState extends ConsumerState<ServiceRequestsScreen> {
  String box = 'mine';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(srListProvider(box));
    return Scaffold(
      appBar: AppBar(title: Text(tr('Service requests'))),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () async {
          final id = await Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => const NewServiceRequestScreen()));
          ref.invalidate(srListProvider);
          if (id != null && context.mounted) await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ServiceRequestScreen(id: id)));
        },
        icon: const Icon(Iconsax.add),
        label: Text(tr('New request')),
      ),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
          child: ChoicePills<String>(options: const ['mine', 'approve'], value: box, label: (b) => tr(b == 'mine' ? 'My requests' : 'To approve'), onChanged: (b) => setState(() => box = b)),
        ),
        Expanded(
          child: AsyncBody<Json>(
            value: value,
            onRefresh: () async => ref.invalidate(srListProvider(box)),
            builder: (data) {
              final rows = data.list('rows');
              if (rows.isEmpty) {
                return ListView(children: [
                  EmptyView(title: tr('No requests here'), subtitle: tr(box == 'mine' ? 'Ask for an account, a letter, office supplies or legal advice.' : 'Requests from your team that need your approval appear here.'), icon: Iconsax.message_question),
                ]);
              }
              return ListView.separated(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 96),
                itemCount: rows.length,
                separatorBuilder: (_, _) => const SizedBox(height: 10),
                itemBuilder: (_, i) {
                  final r = rows[i];
                  return TileCard(
                    icon: Iconsax.message_question,
                    iconColor: srColor(r),
                    title: r.str('subject') ?? '',
                    subtitle: '${r.str('departmentLabel') ?? ''} · ${r.str('categoryName') ?? ''}${box == 'approve' ? ' · ${r.obj('requester')?.str('name') ?? ''}' : ''}',
                    trailing: Tag(r['overdue'] == true ? tr('Overdue') : tr(srStatusLabels[r.str('status')] ?? ''), color: srColor(r)),
                    onTap: () async {
                      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ServiceRequestScreen(id: r.str('id')!)));
                      ref.invalidate(srListProvider);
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

class ServiceRequestScreen extends ConsumerStatefulWidget {
  const ServiceRequestScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<ServiceRequestScreen> createState() => _ServiceRequestScreenState();
}

class _ServiceRequestScreenState extends ConsumerState<ServiceRequestScreen> {
  final note = TextEditingController();
  final message = TextEditingController();
  bool busy = false;

  @override
  void dispose() {
    note.dispose();
    message.dispose();
    super.dispose();
  }

  Future<void> _post(String path, Map<String, dynamic> body, String done) async {
    final tr = ref.read(trProvider);
    setState(() => busy = true);
    try {
      await ref.read(apiProvider).post('/doc-centre/service-requests/${widget.id}/$path', body);
      note.clear();
      message.clear();
      ref.invalidate(srProvider(widget.id));
      ref.invalidate(actionCentreProvider);
      if (mounted) showMessage(context, tr(done));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(srProvider(widget.id));
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Service request'))),
      body: AsyncBody<Json>(
        value: value,
        onRefresh: () async => ref.invalidate(srProvider(widget.id)),
        builder: (r) {
          final can = r.obj('can') ?? const <String, dynamic>{};
          final noteText = note.text.trim();
          return ListView(padding: const EdgeInsets.all(16), children: [
            Text(r.str('subject') ?? '', style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800)),
            const SizedBox(height: 8),
            Wrap(spacing: 6, runSpacing: 6, children: [
              Tag(r['overdue'] == true ? tr('Overdue') : tr(srStatusLabels[r.str('status')] ?? ''), color: srColor(r)),
              Tag(tr(taskPriorityLabels[r.str('priority')] ?? ''), color: priorityColor(r.str('priority')), icon: Iconsax.flag),
            ]),
            if (r.str('status') == 'AWAITING_INFORMATION' && can['work'] != true)
              Padding(padding: const EdgeInsets.only(top: 10), child: Text(tr('The department needs more information. Answer below.'), style: const TextStyle(color: Accents.amber, fontWeight: FontWeight.w700))),
            if (r.str('resolution') != null && ['RESOLVED', 'CLOSED'].contains(r.str('status')))
              Padding(padding: const EdgeInsets.only(top: 10), child: Text('${tr('Resolved')}: ${r.str('resolution')}', style: const TextStyle(color: Accents.green, fontWeight: FontWeight.w700))),
            const SizedBox(height: 12),
            Text(r.str('description') ?? ''),
            const SizedBox(height: 12),
            InfoGrid(children: [
              InfoTile(label: tr('Department'), value: '${r.str('departmentLabel') ?? ''} · ${r.str('categoryName') ?? ''}'),
              InfoTile(label: tr('Handled by'), value: r.obj('assignee')?.str('name') ?? tr('Not assigned yet')),
              InfoTile(label: tr('Answer by'), value: _when(r.date('responseDueAt'), tr.lang)),
              InfoTile(label: tr('Done by'), value: _when(r.date('resolutionDueAt'), tr.lang)),
            ]),
            if (can['decide'] == true || can['close'] == true || can['reopen'] == true) ...[
              const SizedBox(height: 16),
              TextField(controller: note, onChanged: (_) => setState(() {}), decoration: InputDecoration(labelText: tr(can['decide'] == true ? 'Note (needed to reject)' : 'What is still wrong (needed to reopen)'))),
              const SizedBox(height: 10),
              Wrap(spacing: 8, runSpacing: 8, children: [
                if (can['decide'] == true) FilledButton(style: FilledButton.styleFrom(backgroundColor: Accents.green), onPressed: busy ? null : () => _post('decide', {'approve': true, if (noteText.isNotEmpty) 'note': noteText}, 'Approved'), child: Text(tr('Approve'))),
                if (can['decide'] == true) TextButton(style: TextButton.styleFrom(foregroundColor: Accents.red), onPressed: busy || noteText.isEmpty ? null : () => _post('decide', {'approve': false, 'note': noteText}, 'Not approved'), child: Text(tr('Do not approve'))),
                if (can['close'] == true) FilledButton(style: FilledButton.styleFrom(backgroundColor: Accents.green), onPressed: busy ? null : () => _post('status', {'status': 'CLOSED'}, 'Closed — thank you'), child: Text(tr('It is fixed — close'))),
                if (can['reopen'] == true) OutlinedButton(onPressed: busy || noteText.isEmpty ? null : () => _post('status', {'status': 'REOPENED', 'note': noteText}, 'Reopened'), child: Text(tr('Reopen'))),
              ]),
            ],
            if (can['work'] == true) Padding(padding: const EdgeInsets.only(top: 10), child: Text(tr('Assign and resolve requests on the web service desk.'), style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant))),
            const SizedBox(height: 20),
            Text(tr('Conversation'), style: const TextStyle(fontWeight: FontWeight.w800)),
            const SizedBox(height: 8),
            for (final c in r.list('comments'))
              Container(
                margin: const EdgeInsets.only(bottom: 10),
                padding: const EdgeInsets.only(left: 10),
                decoration: BoxDecoration(border: Border(left: BorderSide(color: c.str('kind') == 'COMMENT' ? scheme.primary : c.str('kind') == 'INTERNAL' ? Accents.amber : scheme.outlineVariant, width: 3))),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${c.obj('by')?.str('name') ?? ''} · ${_when(c.date('at'), tr.lang)}', style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
                  Text(c.str('body') ?? '', style: TextStyle(fontStyle: c.str('kind') == 'STATUS' ? FontStyle.italic : FontStyle.normal)),
                ]),
              ),
            if (can['comment'] == true)
              Row(children: [
                Expanded(child: TextField(controller: message, minLines: 1, maxLines: 4, decoration: InputDecoration(hintText: tr('Write a message')))),
                IconButton(icon: const Icon(Iconsax.send_1), onPressed: busy ? null : () { if (message.text.trim().isNotEmpty) _post('comments', {'body': message.text.trim()}, 'Sent'); }),
              ]),
          ]);
        },
      ),
    );
  }
}

class NewServiceRequestScreen extends ConsumerStatefulWidget {
  const NewServiceRequestScreen({super.key});
  @override
  ConsumerState<NewServiceRequestScreen> createState() => _NewServiceRequestScreenState();
}

class _NewServiceRequestScreenState extends ConsumerState<NewServiceRequestScreen> {
  String dept = 'ICT';
  Json? cat;
  String priority = 'NORMAL';
  final subject = TextEditingController();
  final details = TextEditingController();
  bool busy = false;

  @override
  void dispose() {
    subject.dispose();
    details.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final tr = ref.read(trProvider);
    setState(() => busy = true);
    try {
      final r = asJson(await ref.read(apiProvider).post('/doc-centre/service-requests', {
        'categoryId': cat!.str('code'), 'subject': subject.text.trim(), 'description': details.text.trim(), 'priority': priority,
      }));
      if (mounted) {
        showMessage(context, tr(r.str('status') == 'AWAITING_APPROVAL' ? 'Sent to your manager for approval' : 'Request sent'));
        Navigator.of(context).pop(r.str('id'));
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
    final value = ref.watch(srCategoriesProvider);
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(
        title: Text(cat == null ? tr('New request') : cat!.str('name') ?? ''),
        leading: cat == null ? null : IconButton(icon: const Icon(Icons.arrow_back), onPressed: () => setState(() => cat = null)),
      ),
      body: AsyncBody<Json>(
        value: value,
        onRefresh: () async => ref.invalidate(srCategoriesProvider),
        builder: (opts) {
          if (cat != null) {
            final ready = subject.text.trim().isNotEmpty && details.text.trim().isNotEmpty && !busy;
            return ListView(padding: const EdgeInsets.all(16), children: [
              Text(
                '${tr('Answer within')} ${(cat!.number('responseHours') ?? 0).toInt()} h · ${tr('done within')} ${(cat!.number('resolutionHours') ?? 0).toInt()} h${cat!['approvalRequired'] == true ? ' · ${tr('your manager approves first')}' : ''}',
                style: TextStyle(color: scheme.onSurfaceVariant),
              ),
              const SizedBox(height: 12),
              TextField(controller: subject, onChanged: (_) => setState(() {}), decoration: InputDecoration(labelText: tr('Subject'))),
              const SizedBox(height: 12),
              TextField(controller: details, onChanged: (_) => setState(() {}), minLines: 4, maxLines: 10, decoration: InputDecoration(labelText: tr('Details'))),
              const SizedBox(height: 12),
              Text(tr('Priority'), style: const TextStyle(fontWeight: FontWeight.w700)),
              const SizedBox(height: 6),
              ChoicePills<String>(options: const ['LOW', 'NORMAL', 'HIGH', 'URGENT'], value: priority, label: (p) => tr(taskPriorityLabels[p]!), colorOf: priorityColor, onChanged: (p) => setState(() => priority = p)),
              const SizedBox(height: 24),
              GradientButton(label: tr('Send request'), onPressed: ready ? _send : null),
            ]);
          }
          final depts = opts.list('departments');
          final cats = opts.list('categories').where((c) => c.str('department') == dept).toList();
          return ListView(padding: const EdgeInsets.all(16), children: [
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: ChoicePills<String>(options: [for (final d in depts) d.str('key')!], value: dept, label: (k) => tr(depts.firstWhere((d) => d.str('key') == k).str('label') ?? k), onChanged: (k) => setState(() => dept = k)),
            ),
            const SizedBox(height: 12),
            for (final c in cats)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: TileCard(
                  icon: c.str('routeLink') != null ? Iconsax.export_3 : Iconsax.message_question,
                  iconColor: c.str('routeLink') != null ? Colors.grey : Accents.blue,
                  title: c.str('name') ?? '',
                  subtitle: c.str('description'),
                  onTap: () {
                    if (c.str('routeLink') != null) {
                      showMessage(context, tr('This is handled elsewhere: use it on the web.'));
                      return;
                    }
                    setState(() => cat = c);
                  },
                ),
              ),
          ]);
        },
      ),
    );
  }
}
