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

/// Manual journals on the phone (Finance → Accounting → Manual Journals on
/// the web): read each journal's lines, and — for Finance Manager, GCFO, GCEO
/// and Super Admin — post it to the ledgers, reject it, or reverse a posted
/// one. Journals are prepared on the web, where the account picker and the
/// balance check have room.
/// GET /finance/journals · POST /finance/journals/:id/{post,reject,reverse}

const journalApproveRoles = {'SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO', 'GCEO'};
const _journalViewRoles = {'SUPER_ADMIN', 'GCFO', 'GCEO', 'GENERAL_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY'};

bool canSeeJournals(Session s) => _journalViewRoles.contains(s.role) && (s.user?['modules'] as Map?)?['finance'] != false;

/// Journals waiting to be posted (for the Finance home's Requires Attention).
final journalsToPostProvider = FutureProvider.autoDispose<int>((ref) async {
  ref.watch(actingCompanyProvider);
  try {
    final rows = await ref.watch(apiProvider).get('/finance/journals', query: {'status': 'SUBMITTED'});
    return rows is List ? rows.length : 0;
  } catch (_) {
    return 0;
  }
});

const _views = [('SUBMITTED', 'Waiting to post'), ('POSTED', 'Posted'), ('REJECTED', 'Rejected'), ('REVERSED', 'Reversed'), ('', 'All')];

class JournalsScreen extends ConsumerStatefulWidget {
  const JournalsScreen({super.key, this.initialView = 'SUBMITTED'});
  final String initialView;

  @override
  ConsumerState<JournalsScreen> createState() => _JournalsScreenState();
}

class _JournalsScreenState extends ConsumerState<JournalsScreen> {
  late String _view = widget.initialView;
  List<Json>? _rows;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final rows = await ref.read(apiProvider).get('/finance/journals', query: {if (_view.isNotEmpty) 'status': _view}, cache: false);
      if (mounted) setState(() => _rows = (rows is List ? rows : const []).map(asJson).toList());
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final rows = _rows ?? const <Json>[];
    return Scaffold(
      appBar: AppBar(title: Text(tr('Manual journals'))),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 24), children: [
          Wrap(spacing: 6, runSpacing: 6, children: [
            for (final (v, l) in _views)
              ChoiceChip(
                label: Text(tr(l)),
                selected: _view == v,
                onSelected: (_) {
                  setState(() {
                    _view = v;
                    _rows = null;
                  });
                  _load();
                },
              ),
          ]),
          const SizedBox(height: 12),
          if (_error != null) AlertStrip(message: _error!, tone: AlertTone.error),
          if (_rows == null && _error == null) const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator())),
          if (_rows != null && rows.isEmpty) Padding(padding: const EdgeInsets.all(32), child: Center(child: Text(tr('No journals here.')))),
          for (final r in rows)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: TileCard(
                icon: Iconsax.book_1,
                iconColor: journalStatusColor(r.str('status')),
                title: '${r.str('number') ?? ''} · ${r.str('memo') ?? ''}',
                subtitle: [
                  fmtDate(r.date('entryDate'), lang: tr.lang),
                  tr(journalStatusLabel(r.str('status'))),
                  if (r.str('createdBy') != null) '${tr('by')} ${r.str('createdBy')}',
                ].join(' · '),
                trailing: Text(fmtMoney(r.number('total'), r.str('currency')), style: const TextStyle(fontWeight: FontWeight.w900)),
                onTap: () async {
                  final changed = await showActionSheet<bool>(context, title: '${tr('Journal')} ${r.str('number') ?? ''}', builder: (_) => _JournalDetail(journal: r));
                  if (changed == true) {
                    ref.invalidate(journalsToPostProvider);
                    _load();
                  }
                },
              ),
            ),
        ]),
      ),
    );
  }
}

String journalStatusLabel(String? s) => switch (s) {
      'SUBMITTED' => 'Waiting to post',
      'POSTED' => 'Posted',
      'REJECTED' => 'Rejected',
      'REVERSED' => 'Reversed',
      _ => s ?? '',
    };

Color journalStatusColor(String? s) => switch (s) {
      'POSTED' => Accents.green,
      'REJECTED' => Accents.red,
      'REVERSED' => Accents.slate,
      _ => Accents.amber,
    };

class _JournalDetail extends ConsumerWidget {
  const _JournalDetail({required this.journal});
  final Json journal;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final api = ref.watch(apiProvider);
    final scheme = Theme.of(context).colorScheme;
    final j = journal;
    final id = j.str('id') ?? '';
    final ccy = j.str('currency');
    final approver = journalApproveRoles.contains(session.role);
    final own = j.str('createdById') != null && j.str('createdById') == session.user?.str('id');
    final status = j.str('status');

    Future<void> act(Future<void> Function() call) async {
      await call();
      if (context.mounted) Navigator.of(context).pop(true);
    }

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      InfoTile(label: tr('For'), value: j.str('memo') ?? '', icon: Iconsax.note_text),
      InfoTile(label: tr('Date · status'), value: '${fmtDate(j.date('entryDate'), lang: tr.lang)} · ${tr(journalStatusLabel(status))}', icon: Iconsax.calendar_1),
      if (j.str('reference') != null) InfoTile(label: tr('Reference'), value: j.str('reference')!, icon: Iconsax.hashtag),
      InfoTile(
        label: tr('Prepared · posted'),
        value: [j.str('createdBy') ?? '—', if (j.str('approvedBy') != null) j.str('approvedBy')!].join(' → '),
        icon: Iconsax.profile_2user,
      ),
      if (j.str('rejectionReason') != null) AlertStrip(tone: AlertTone.error, message: '${tr('Rejected')}: ${j.str('rejectionReason')}'),
      if (j.str('reversalReason') != null) AlertStrip(tone: AlertTone.warning, message: '${tr('Reversed')}: ${j.str('reversalReason')}'),
      const SizedBox(height: 12),
      Text(tr('Lines'), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
      const SizedBox(height: 6),
      for (final l in j.list('lines'))
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 5),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(l.str('label') ?? l.str('key') ?? '', style: const TextStyle(fontWeight: FontWeight.w700)),
                if (l.str('description') != null) Text(l.str('description')!, style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
              ]),
            ),
            const SizedBox(width: 8),
            Text(
              (l.number('debit') ?? 0) > 0 ? '${tr('Dr')} ${fmtMoneyCents(l.number('debit'), ccy)}' : '${tr('Cr')} ${fmtMoneyCents(l.number('credit'), ccy)}',
              style: TextStyle(fontWeight: FontWeight.w800, color: (l.number('debit') ?? 0) > 0 ? null : scheme.onSurfaceVariant),
            ),
          ]),
        ),
      const Divider(),
      Row(children: [
        Text(tr('Total'), style: const TextStyle(fontWeight: FontWeight.w900)),
        const Spacer(),
        Text(fmtMoneyCents(j.number('total'), ccy), style: const TextStyle(fontWeight: FontWeight.w900)),
      ]),
      if (approver && status == 'SUBMITTED') ...[
        const SizedBox(height: 14),
        if (own)
          AlertStrip(tone: AlertTone.info, message: tr('You prepared this journal: someone else must post it.'))
        else
          DecisionButtons(
            approveLabel: tr('Post to ledgers'),
            onApprove: () => act(() => api.post('/finance/journals/$id/post')),
            onReject: (reason) => act(() => api.post('/finance/journals/$id/reject', {'reason': reason})),
          ),
      ],
      if (approver && status == 'POSTED') ...[
        const SizedBox(height: 14),
        OutlinedButton.icon(
          onPressed: () async {
            final reason = await askText(context, title: tr('Why reverse it?'), confirm: tr('Reverse'));
            if (reason == null || reason.trim().isEmpty) return;
            try {
              await act(() => api.post('/finance/journals/$id/reverse', {'reason': reason.trim()}));
            } catch (e) {
              if (context.mounted) showMessage(context, e.toString(), error: true);
            }
          },
          icon: const Icon(Iconsax.undo),
          label: Text(tr('Reverse journal')),
        ),
      ],
    ]);
  }
}
