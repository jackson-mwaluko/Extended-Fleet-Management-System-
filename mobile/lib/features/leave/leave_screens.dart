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
import 'leave_config.dart';
import 'leave_data.dart';

/// My leave: balances, my requests (with cancel), and a way to request leave.
/// For a driver, approved leave also sets them "on leave" in Fleet for its dates.
class MyLeaveScreen extends ConsumerWidget {
  const MyLeaveScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final s = ref.watch(sessionProvider);
    final balances = ref.watch(myLeaveBalancesProvider);
    final requests = ref.watch(myLeaveRequestsProvider);

    Future<void> refresh() async {
      ref.invalidate(myLeaveBalancesProvider);
      ref.invalidate(myLeaveRequestsProvider);
    }

    return Scaffold(
      appBar: AppBar(title: Text(tr('My leave'))),
      floatingActionButton: s.leaveApply
          ? FloatingActionButton.extended(
              onPressed: () async {
                final saved = await openLeaveRequestSheet(context, ref);
                if (saved) await refresh();
              },
              icon: const Icon(Iconsax.calendar_add),
              label: Text(tr('Request leave')),
            )
          : null,
      body: RefreshIndicator(
        onRefresh: refresh,
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 120), children: [
          Text(tr('Balance this year'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
          const SizedBox(height: 8),
          balances.when(
            loading: () => const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator())),
            error: (e, _) => AlertStrip(message: '$e', tone: AlertTone.error),
            data: (rows) => rows.isEmpty
                ? AlertStrip(message: tr('No leave balance set up yet. Ask HR.'))
                : KpiGrid(children: [
                    for (final b in rows)
                      KpiTile(
                        label: b.obj('leaveType')?.str('name') ?? tr('Leave'),
                        value: b.number('available'),
                        decimals: 1,
                        suffix: ' ${tr('days')}',
                        icon: Iconsax.calendar_1,
                        color: Accents.teal,
                        caption: '${fmtNum(b.number('takenDays'), decimals: 1)} ${tr('taken')} · ${fmtNum(b.number('approvedDays'), decimals: 1)} ${tr('booked')}',
                      ),
                  ]),
          ),
          const SizedBox(height: 20),
          Text(tr('My requests'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
          const SizedBox(height: 8),
          requests.when(
            loading: () => const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator())),
            error: (e, _) => AlertStrip(message: '$e', tone: AlertTone.error),
            data: (rows) => rows.isEmpty
                ? EmptyView(title: tr('No leave requests yet'), icon: Iconsax.calendar_1)
                : Column(children: [
                    for (final (i, r) in rows.indexed)
                      Padding(padding: const EdgeInsets.only(bottom: 8), child: _RequestCard(row: r, onChanged: refresh).animateIn(i)),
                  ]),
          ),
        ]),
      ),
    );
  }
}

String _dates(Json r, String lang) {
  final from = fmtDate(r.date('startDate'), lang: lang);
  final to = fmtDate(r.date('endDate'), lang: lang);
  return from == to ? from : '$from – $to';
}

class _RequestCard extends ConsumerWidget {
  const _RequestCard({required this.row, required this.onChanged});
  final Json row;
  final Future<void> Function() onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final lang = tr.lang;
    final status = row.str('status');
    return TileCard(
      icon: Iconsax.calendar_1,
      iconColor: leaveStatusColor(status),
      title: '${row.obj('leaveType')?.str('name') ?? tr('Leave')} · ${fmtNum(row.number('totalDays'), decimals: 1)} ${tr('days')}',
      subtitle: '${_dates(row, lang)} · ${row.str('number') ?? ''}',
      trailing: Tag(tr(leaveStatusLabel(status)), color: leaveStatusColor(status)),
      onTap: () => showActionSheet<void>(
        context,
        title: tr('Leave request'),
        builder: (_) => _RequestDetail(row: row, onChanged: onChanged),
      ),
    );
  }
}

class _RequestDetail extends ConsumerWidget {
  const _RequestDetail({required this.row, required this.onChanged});
  final Json row;
  final Future<void> Function() onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final lang = tr.lang;
    final status = row.str('status');
    final muted = TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant);
    final decided = row.list('approvals').where((a) => a.str('status') != 'PENDING').toList();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [Expanded(child: Text(row.obj('leaveType')?.str('name') ?? tr('Leave'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))), Tag(tr(leaveStatusLabel(status)), color: leaveStatusColor(status))]),
      const SizedBox(height: 8),
      Text('${_dates(row, lang)} · ${fmtNum(row.number('totalDays'), decimals: 1)} ${tr('days')}', style: muted),
      if (row.str('reason') != null) ...[const SizedBox(height: 8), Text(row.str('reason')!)],
      for (final a in decided)
        if (a.str('comment') != null) ...[const SizedBox(height: 8), AlertStrip(message: '${tr(leaveStatusLabel(a.str('status')))}: ${a.str('comment')}', tone: a.str('status') == 'APPROVED' ? AlertTone.success : AlertTone.warning)],
      const SizedBox(height: 16),
      if (ref.watch(sessionProvider).leaveApply && leaveCancellable(status))
        OutlinedButton.icon(
          style: OutlinedButton.styleFrom(foregroundColor: Accents.red),
          icon: const Icon(Iconsax.close_circle),
          label: Text(tr('Cancel this leave')),
          onPressed: () async {
            final navigator = Navigator.of(context);
            final done = await openFuelForm(
              context, ref,
              title: 'Cancel this leave',
              intro: status == 'APPROVED' ? tr('The days go back to your balance.') : null,
              fields: const [FuelField('reason', 'Reason', kind: FuelFieldKind.multiline)],
              submitLabel: 'Cancel leave',
              successMessage: 'Leave cancelled',
              danger: true,
              onSubmit: (v) => ref.read(apiProvider).post('/leave/requests/${row.str('id')}/cancel', {'reason': v['reason']}),
            );
            if (done) {
              navigator.pop();
              await onChanged();
            }
          },
        ),
    ]);
  }
}

/// Opens the request-leave sheet; true when a request was sent.
Future<bool> openLeaveRequestSheet(BuildContext context, WidgetRef ref) async {
  final saved = await showActionSheet<bool>(context, title: ref.read(trProvider)('Request leave'), builder: (_) => const _LeaveRequestSheet());
  return saved == true;
}

class _LeaveRequestSheet extends ConsumerStatefulWidget {
  const _LeaveRequestSheet();

  @override
  ConsumerState<_LeaveRequestSheet> createState() => _LeaveRequestSheetState();
}

class _LeaveRequestSheetState extends ConsumerState<_LeaveRequestSheet> with SheetSubmit {
  String? _typeId;
  DateTime? _from;
  DateTime? _to;
  final _reason = TextEditingController();

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  static DateTime _notBefore(DateTime d, DateTime first) => d.isBefore(first) ? first : d;

  Future<void> _pick({required bool start}) async {
    final today = DateUtils.dateOnly(DateTime.now());
    // Leave cannot be applied for days that have passed (the server refuses it too).
    final first = start ? today : (_from ?? today);
    final picked = await showDatePicker(
      context: context,
      firstDate: first,
      lastDate: today.add(const Duration(days: 366)),
      initialDate: _notBefore((start ? _from : _to) ?? (start ? today : (_from ?? today)), first),
    );
    if (picked == null) return;
    setState(() {
      if (start) {
        _from = picked;
        if (_to == null || _to!.isBefore(picked)) _to = picked;
      } else {
        _to = picked;
      }
    });
  }

  void _submit() {
    final tr = ref.read(trProvider);
    if (_typeId == null) return fail(tr('Choose the type of leave'));
    if (_from == null || _to == null) return fail(tr('Choose the dates'));
    submitWith(
      () => ref.read(apiProvider).post('/leave/requests', {
        'leaveTypeId': _typeId,
        'startDate': leaveDay(_from!),
        'endDate': leaveDay(_to!),
        if (_reason.text.trim().isNotEmpty) 'reason': _reason.text.trim(),
        'submit': true,
      }),
      successMessage: tr('Leave request sent'),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final lang = tr.lang;
    final types = ref.watch(leaveTypesProvider);
    final days = (_from != null && _to != null) ? _to!.difference(_from!).inDays + 1 : null;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('${tr('Type of leave')} *', style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 8),
      types.when(
        loading: () => const LinearProgressIndicator(),
        error: (e, _) => AlertStrip(message: '$e', tone: AlertTone.error),
        data: (rows) => rows.isEmpty
            ? AlertStrip(message: tr('No leave types set up yet. Ask HR.'))
            : ChoicePills<String>(
                options: rows.map((t) => t.str('id') ?? '').toList(),
                value: _typeId,
                label: (id) => rows.firstWhere((t) => t.str('id') == id).str('name') ?? '',
                onChanged: (v) => setState(() => _typeId = v),
              ),
      ),
      const SizedBox(height: 16),
      Row(children: [
        Expanded(child: OutlinedButton.icon(key: const Key('leave-from'), icon: const Icon(Iconsax.calendar_1, size: 18), label: Text(_from == null ? tr('From') : fmtDate(_from, lang: lang)), onPressed: () => _pick(start: true))),
        const SizedBox(width: 8),
        Expanded(child: OutlinedButton.icon(key: const Key('leave-to'), icon: const Icon(Iconsax.calendar_1, size: 18), label: Text(_to == null ? tr('To') : fmtDate(_to, lang: lang)), onPressed: _from == null ? null : () => _pick(start: false))),
      ]),
      if (days != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text('$days ${tr('calendar days')} · ${tr('weekends and holidays are not counted')}', style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant))),
      const SizedBox(height: 14),
      TextField(controller: _reason, minLines: 2, maxLines: 5, decoration: InputDecoration(labelText: tr('Reason'))),
      const SizedBox(height: 14),
      submitArea(tr('Send request'), _submit),
    ]);
  }
}

/// Leave waiting for my decision (managers, HR).
class LeaveApprovalsScreen extends ConsumerWidget {
  const LeaveApprovalsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(leaveApprovalsProvider);
    Future<void> refresh() async => ref.invalidate(leaveApprovalsProvider);

    return Scaffold(
      appBar: AppBar(title: Text(tr('Leave to approve'))),
      body: RefreshIndicator(
        onRefresh: refresh,
        child: value.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (e, _) => ListView(padding: const EdgeInsets.all(16), children: [AlertStrip(message: '$e', tone: AlertTone.error)]),
          data: (rows) => ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 24), children: [
            if (rows.isEmpty) EmptyView(title: tr('Nothing waiting for you'), icon: Iconsax.tick_circle),
            for (final (i, r) in rows.indexed)
              Padding(padding: const EdgeInsets.only(bottom: 8), child: LeaveApprovalCard(row: r, onDecided: refresh).animateIn(i)),
          ]),
        ),
      ),
    );
  }
}

/// One leave request waiting for the caller, with approve / reject (a reason
/// is required to reject). Shared by [LeaveApprovalsScreen] and the HR inbox.
class LeaveApprovalCard extends ConsumerWidget {
  const LeaveApprovalCard({super.key, required this.row, required this.onDecided});
  final Json row;
  final Future<void> Function() onDecided;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final lang = tr.lang;
    final r = row;

    Future<void> decide(String decision) async {
      final done = await openFuelForm(
        context, ref,
        title: decision == 'approve' ? 'Approve leave' : 'Reject leave',
        intro: '${leaveEmployeeName(r)} · ${r.obj('leaveType')?.str('name') ?? ''} · ${_dates(r, lang)}',
        fields: [FuelField('comment', decision == 'approve' ? 'Comment' : 'Reason', kind: FuelFieldKind.multiline, required: decision == 'reject')],
        submitLabel: decision == 'approve' ? 'Approve' : 'Reject',
        successMessage: decision == 'approve' ? 'Leave approved' : 'Leave rejected',
        danger: decision == 'reject',
        onSubmit: (v) => ref.read(apiProvider).post('/leave/requests/${r.str('id')}/$decision', {if (v['comment'] != null) 'comment': v['comment']}),
      );
      if (done) await onDecided();
    }

    return TileCard(
      icon: Iconsax.calendar_1,
      iconColor: Accents.blue,
      title: '${leaveEmployeeName(r)} · ${fmtNum(r.number('totalDays'), decimals: 1)} ${tr('days')}',
      subtitle: '${r.obj('leaveType')?.str('name') ?? ''} · ${_dates(r, lang)}${r.str('reason') == null ? '' : '\n${r.str('reason')}'}',
      footer: Row(children: [
        Expanded(child: OutlinedButton(onPressed: () => decide('reject'), style: OutlinedButton.styleFrom(foregroundColor: Accents.red), child: Text(tr('Reject')))),
        const SizedBox(width: 8),
        Expanded(child: FilledButton(onPressed: () => decide('approve'), child: Text(tr('Approve')))),
      ]),
    );
  }
}

/// "My leave" tile for the Me tab / profile, and the approvals tile for approvers.
class LeaveTiles extends ConsumerWidget {
  const LeaveTiles({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final s = ref.watch(sessionProvider);
    if (!s.leaveOn && !s.leaveApprove && !s.leaveConfigure) return const SizedBox.shrink();
    return Column(children: [
      if (s.leaveOn) ...[
        TileCard(
          icon: Iconsax.calendar_1,
          iconColor: Accents.teal,
          title: tr('My leave'),
          subtitle: tr('Balance, requests and requesting leave'),
          trailing: const Icon(Iconsax.arrow_right_3, size: 18),
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const MyLeaveScreen())),
        ),
        const SizedBox(height: 12),
      ],
      if (s.leaveApprove) ...[
        TileCard(
          icon: Iconsax.task_square,
          iconColor: Accents.blue,
          title: tr('Leave to approve'),
          subtitle: tr('Requests from my team waiting for my decision'),
          trailing: Builder(builder: (_) {
            final n = ref.watch(leaveApprovalsProvider).value?.length ?? 0;
            return n > 0 ? Tag('$n', color: Accents.blue) : const Icon(Iconsax.arrow_right_3, size: 18);
          }),
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const LeaveApprovalsScreen())),
        ),
        const SizedBox(height: 12),
      ],
      if (s.leaveConfigure) ...[
        TileCard(
          icon: Iconsax.setting_4,
          iconColor: Accents.violet,
          title: tr('Leave Configuration'),
          subtitle: tr('Leave types, policies, calendars, holidays and delegations'),
          trailing: const Icon(Iconsax.arrow_right_3, size: 18),
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const LeaveConfigScreen())),
        ),
        const SizedBox(height: 12),
      ],
    ]);
  }
}
