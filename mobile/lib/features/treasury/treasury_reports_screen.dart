import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:printing/printing.dart';
import 'package:share_plus/share_plus.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';

/// Treasury reports on the phone, the same ones as the web's report centre
/// (GET /treasury/reports/centre): Treasury payments or payment requests,
/// for a period, a company and a status (pending, completed, rejected),
/// searched, filtered by kind, currency and requester, grouped daily,
/// monthly, per company and more, and opened as PDF or shared as Excel.

const reportGroups = {'': 'All', 'pending': 'Pending', 'completed': 'Completed', 'rejected': 'Rejected'};
const reportPeriods = {
  'today': 'Today', 'yesterday': 'Yesterday', 'this_week': 'This week', 'last_week': 'Last week', 'this_month': 'This month', 'last_month': 'Last month',
  'this_quarter': 'This quarter', 'this_year': 'This year', 'custom': 'Pick dates',
};

/// The filters of one report.
class ReportFilters {
  ReportFilters({
    this.report = 'payments', this.period = 'this_month', this.from, this.to, this.status = '', this.q = '', this.companyId = '',
    this.dateBy = '', this.groupBy = '', this.kind = '', this.currency = '', this.requester = '', this.sort = 'date_desc',
  });
  String report, period, status, q, companyId, dateBy, groupBy, kind, currency, requester, sort;
  DateTime? from, to;

  /// How many of the "more filters" are set (for the badge).
  int get extra => [companyId, dateBy, groupBy, kind, currency, requester].where((v) => v.isNotEmpty).length + (sort != 'date_desc' ? 1 : 0);

  Map<String, dynamic> query([Map<String, dynamic> more = const {}]) {
    String ymd(DateTime d) => '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
    final out = <String, dynamic>{
      'report': report, 'period': period, 'status': status, 'q': q.trim(), 'companyId': companyId, 'dateBy': dateBy, 'groupBy': groupBy,
      'kind': kind, 'currency': currency, 'requester': requester.trim(), 'sort': sort,
      if (period == 'custom' && from != null) 'from': ymd(from!),
      if (period == 'custom' && to != null) 'to': ymd(to!),
      ...more,
    };
    out.removeWhere((_, v) => v == null || v == '');
    return out;
  }
}

Color reportStageColor(String? group, String? stage) => stage == 'AWAITING_TREASURY'
    ? Accents.blue
    : switch (group) { 'completed' => Accents.green, 'rejected' => Accents.red, _ => Accents.amber };

class TreasuryReportsScreen extends ConsumerStatefulWidget {
  const TreasuryReportsScreen({super.key});

  @override
  ConsumerState<TreasuryReportsScreen> createState() => _TreasuryReportsScreenState();
}

class _TreasuryReportsScreenState extends ConsumerState<TreasuryReportsScreen> {
  final f = ReportFilters();
  Json? opts;
  Json? data;
  final rows = <Json>[];
  int page = 1;
  bool loading = true;
  bool more = false;
  String? error;
  String busy = '';
  int _seq = 0;

  @override
  void initState() {
    super.initState();
    _loadOptions();
    _load();
  }

  Future<void> _loadOptions() async {
    try {
      final o = asJson(await ref.read(apiProvider).get('/treasury/reports/centre/options', cache: false));
      if (mounted) setState(() => opts = o);
    } catch (_) {}
  }

  Future<void> _load({bool next = false}) async {
    final mine = ++_seq;
    setState(() {
      if (next) { more = true; } else { loading = true; error = null; }
    });
    try {
      final p = next ? page + 1 : 1;
      final d = asJson(await ref.read(apiProvider).get('/treasury/reports/centre', query: f.query({'page': '$p', 'pageSize': '25'}), cache: false));
      if (!mounted || mine != _seq) return;
      setState(() {
        data = d;
        page = p;
        if (!next) rows.clear();
        rows.addAll(d.list('rows'));
      });
    } catch (e) {
      if (mounted && mine == _seq) setState(() => error = '$e');
    } finally {
      if (mounted && mine == _seq) setState(() { loading = false; more = false; });
    }
  }

  void _set(VoidCallback change) {
    setState(change);
    _load();
  }

  Json? _stage(String? key) {
    final side = opts?.obj(f.report);
    return side?.list('stages').where((s) => s.str('key') == key).firstOrNull;
  }

  Future<void> _export(String format) async {
    final tr = ref.read(trProvider);
    setState(() => busy = format);
    try {
      final bytes = await ref.read(apiProvider).getBytes('/treasury/reports/centre/export', query: f.query({'format': format}));
      final name = '${f.report == 'requests' ? 'payment-requests' : 'treasury-payments'}-${f.period}.$format';
      if (format == 'pdf') {
        await Printing.layoutPdf(name: name, onLayout: (_) async => bytes);
      } else {
        await SharePlus.instance.share(ShareParams(
          files: [XFile.fromData(bytes, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name: name)],
          fileNameOverrides: [name],
          subject: tr(f.report == 'requests' ? 'Payment requests report' : 'Treasury payments report'),
        ));
      }
    } catch (e) {
      if (mounted) showMessage(context, tr('Could not make the file.'), error: true);
    } finally {
      if (mounted) setState(() => busy = '');
    }
  }

  Future<void> _pickPeriod(String key) async {
    if (key != 'custom') return _set(() => f.period = key);
    final now = DateTime.now();
    final range = await showDateRangePicker(
      context: context, firstDate: DateTime(now.year - 3), lastDate: now,
      initialDateRange: f.from != null && f.to != null ? DateTimeRange(start: f.from!, end: f.to!) : DateTimeRange(start: DateTime(now.year, now.month, 1), end: now),
    );
    if (range == null) return;
    _set(() { f.period = 'custom'; f.from = range.start; f.to = range.end; });
  }

  Future<void> _moreFilters() async {
    final tr = ref.read(trProvider);
    final o = opts;
    if (o == null) return;
    final side = o.obj(f.report) ?? const <String, dynamic>{};
    final draft = ReportFilters(report: f.report, companyId: f.companyId, dateBy: f.dateBy, groupBy: f.groupBy, kind: f.kind, currency: f.currency, requester: f.requester, sort: f.sort);
    final requester = TextEditingController(text: f.requester);
    Widget pick(String label, String value, Map<String, String> options, ValueChanged<String> onChanged) => Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: DropdownButtonFormField<String>(
            initialValue: options.containsKey(value) ? value : '',
            isExpanded: true,
            decoration: InputDecoration(labelText: label, border: OutlineInputBorder(borderRadius: BorderRadius.circular(14))),
            items: [for (final e in options.entries) DropdownMenuItem(value: e.key, child: Text(e.value, overflow: TextOverflow.ellipsis))],
            onChanged: (v) => onChanged(v ?? ''),
          ),
        );
    Map<String, String> keyed(List<Json> list, String all, [String label = 'label']) => {'': all, for (final x in list) x.str('key') ?? x.str('id') ?? '': x.str(label) ?? x.str('name') ?? ''};
    final applied = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setSheet) => Padding(
            padding: EdgeInsets.fromLTRB(20, 0, 20, 20 + MediaQuery.of(ctx).viewInsets.bottom),
            child: SingleChildScrollView(
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Text(tr('More filters'), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                const SizedBox(height: 16),
                if (o.list('companies').length > 1)
                  pick(tr('Company'), draft.companyId, {'': tr('All companies'), for (final c in o.list('companies')) c.str('id') ?? '': c.str('name') ?? ''}, (v) => setSheet(() => draft.companyId = v)),
                pick(tr('Dates by'), draft.dateBy, keyed(side.list('dateBy'), tr('Default')), (v) => setSheet(() => draft.dateBy = v)),
                pick(tr('Group by'), draft.groupBy, keyed(o.list('groupBy').where((g) => !(f.report == 'requests' && g.str('key') == 'account')).toList(), tr('No grouping')), (v) => setSheet(() => draft.groupBy = v)),
                pick(tr('Kind'), draft.kind, keyed(side.list('kinds'), tr('All kinds')), (v) => setSheet(() => draft.kind = v)),
                pick(tr('Currency'), draft.currency, {'': tr('All currencies'), for (final c in (o['currencies'] as List? ?? const [])) '$c': '$c'}, (v) => setSheet(() => draft.currency = v)),
                pick(tr('Sort'), draft.sort, {'date_desc': tr('Newest first'), 'date_asc': tr('Oldest first'), 'amount_desc': tr('Largest amount'), 'amount_asc': tr('Smallest amount')}, (v) => setSheet(() => draft.sort = v.isEmpty ? 'date_desc' : v)),
                TextField(controller: requester, decoration: InputDecoration(labelText: tr('Requested by'), hintText: tr('Name'), border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)))),
                const SizedBox(height: 16),
                Row(children: [
                  TextButton(onPressed: () => setSheet(() { draft..companyId = ''..dateBy = ''..groupBy = ''..kind = ''..currency = ''..sort = 'date_desc'; requester.clear(); }), child: Text(tr('Clear'))),
                  const Spacer(),
                  FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(tr('Show'))),
                ]),
              ]),
            ),
          )),
    );
    if (applied != true) return;
    _set(() {
      f..companyId = draft.companyId..dateBy = draft.dateBy..groupBy = draft.groupBy..kind = draft.kind..currency = draft.currency..sort = draft.sort..requester = requester.text;
    });
  }

  void _open(Json r) {
    final tr = ref.read(trProvider);
    final requests = f.report == 'requests';
    final stage = _stage(r.str('stage'));
    String? d(String k) => r.date(k) != null ? fmtDate(r.date(k), lang: tr.lang) : null;
    final facts = <(String, String?)>[
      (tr('Company'), r.str('company')),
      (tr('Kind'), r.str('kindLabel')),
      if (!requests) (tr('Reference'), [r.str('number'), r.str('payment')].whereType<String>().join(' · ')),
      (tr(requests ? 'Beneficiaries' : 'Paid to'), r.str('beneficiary')),
      if (!requests) (tr('Bank / account'), [r.str('bank'), r.str('accountNumber')].whereType<String>().join(' · ')),
      (tr('Reason'), r.str('reason')),
      if (requests) (tr('Why it is needed'), r.str('justification')),
      (tr('Requested by'), r.str('requestedBy')),
      if (!requests) (tr('Prepared by'), r.str('preparedBy')),
      if (!requests) (tr('Released by'), r.str('releasedBy')),
      if (!requests) (tr('Paid from'), r.str('paidFrom')),
      (tr(requests ? 'Raised' : 'Date'), d('date')),
      (tr('Due'), d('dueDate')),
      (tr('Paid on'), d('paidAt')),
      if (requests) (tr('Paid'), fmtMoney(r.number('paid'), r.str('currency'))),
      if (requests) (tr('Outstanding'), fmtMoney(r.number('outstanding'), r.str('currency'))),
      (tr('Bank reference'), r.str('reference')),
      if (requests) (tr('Last decision'), r.str('decidedBy')),
      (tr(requests ? 'Rejection / return reason' : 'Note'), r.str('note')),
    ].where((x) => x.$2 != null && x.$2!.trim().isNotEmpty).toList();
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (ctx) => DraggableScrollableSheet(
        expand: false,
        initialChildSize: .75,
        maxChildSize: .95,
        builder: (ctx, scroll) => ListView(controller: scroll, padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Text(r.str('number') ?? r.str('beneficiary') ?? '', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
          const SizedBox(height: 6),
          Text(fmtMoney(r.number('amount'), r.str('currency')), style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w900)),
          const SizedBox(height: 8),
          Align(alignment: Alignment.centerLeft, child: Tag(r.str('stageLabel') ?? '', color: reportStageColor(stage?.str('group'), r.str('stage')))),
          const SizedBox(height: 16),
          for (final (k, v) in facts) InfoTile(label: k, value: v!),
          if (requests && r.list('lines').length > 1) ...[
            SectionHeader(tr('Beneficiary lines'), count: r.list('lines').length),
            for (final l in r.list('lines'))
              TileCard(
                title: '${l.number('sequence')?.toInt() ?? ''}. ${l.str('beneficiaryName') ?? ''}',
                subtitle: [l.str('bankName'), l.str('accountNumber') ?? l.str('mobileNumber')].whereType<String>().join(' · '),
                trailing: Text(fmtMoney(l.number('amount'), r.str('currency')), style: const TextStyle(fontWeight: FontWeight.w800)),
              ),
          ],
        ]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final requests = f.report == 'requests';
    final d = data;
    final totals = d?.list('totals') ?? const <Json>[];
    final total = d?.number('total')?.toInt() ?? 0;
    final periods = {for (final p in (opts?.list('periods') ?? const <Json>[])) p.str('key') ?? '': p.str('label') ?? ''};
    final periodOptions = periods.isEmpty ? reportPeriods : {for (final k in reportPeriods.keys) if (periods.containsKey(k)) k: reportPeriods[k]!};
    return Scaffold(
      appBar: AppBar(title: Text(tr('Treasury reports')), actions: [
        IconButton(key: const Key('report-pdf'), tooltip: tr('Open as PDF'), icon: busy == 'pdf' ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.document_text), onPressed: busy.isEmpty && total > 0 ? () => _export('pdf') : null),
        IconButton(key: const Key('report-excel'), tooltip: tr('Share as Excel'), icon: busy == 'xlsx' ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.document_download), onPressed: busy.isEmpty && total > 0 ? () => _export('xlsx') : null),
      ]),
      body: RefreshIndicator(
        onRefresh: () => _load(),
        child: ListView(padding: const EdgeInsets.all(16), children: [
          SegmentedButton<String>(
            segments: [
              ButtonSegment(value: 'payments', icon: const Icon(Iconsax.money_send, size: 18), label: Text(tr('Payments'))),
              ButtonSegment(value: 'requests', icon: const Icon(Iconsax.receipt_item, size: 18), label: Text(tr('Requests'))),
            ],
            selected: {f.report},
            onSelectionChanged: (s) => _set(() { f.report = s.first; f.kind = ''; f.dateBy = ''; f.status = ''; if (f.report == 'requests' && f.groupBy == 'account') f.groupBy = ''; }),
          ),
          const SizedBox(height: 12),
          Row(children: [
            Expanded(child: SearchField(hint: tr(requests ? 'Search number, reason, beneficiary' : 'Search beneficiary, reason, reference'), onChanged: (v) { f.q = v; _load(); })),
            const SizedBox(width: 8),
            Badge(
              isLabelVisible: f.extra > 0,
              label: Text('${f.extra}'),
              child: IconButton.filledTonal(key: const Key('report-filters'), tooltip: tr('More filters'), onPressed: _moreFilters, icon: const Icon(Iconsax.setting_4)),
            ),
          ]),
          const SizedBox(height: 10),
          FilterPills<String>(
            options: periodOptions.keys.toList(),
            value: f.period,
            label: (k) => k == 'custom' && f.period == 'custom' && f.from != null ? '${fmtDate(f.from, lang: tr.lang)} – ${fmtDate(f.to, lang: tr.lang)}' : tr(periodOptions[k] ?? k),
            onChanged: _pickPeriod,
          ),
          const SizedBox(height: 8),
          FilterPills<String>(
            options: reportGroups.keys.toList(),
            value: reportGroups.containsKey(f.status) ? f.status : '',
            label: (k) => tr(reportGroups[k]!),
            onChanged: (k) => _set(() => f.status = k),
          ),
          if (loading) const Padding(padding: EdgeInsets.only(top: 12), child: LinearProgressIndicator()),
          if (error != null) Padding(padding: const EdgeInsets.only(top: 12), child: AlertStrip(tone: AlertTone.error, message: tr('Could not load the report.'))),
          if (d != null) ...[
            const SizedBox(height: 14),
            for (final t in totals.take(3)) ...[
              KpiGrid(children: [
                KpiTile(label: '${tr(requests ? 'Requested' : 'Total')} · ${t.str('currency')}', value: t.number('amount') ?? 0, prefix: '${t.str('currency')} ', icon: Iconsax.chart_2, color: Accents.blue, compact: true),
                KpiTile(label: tr('Paid'), value: t.number('completed') ?? 0, prefix: '${t.str('currency')} ', icon: Iconsax.tick_circle, color: Accents.green, compact: true),
                KpiTile(label: tr(requests ? 'Still to pay' : 'Pending'), value: t.number('pending') ?? 0, prefix: '${t.str('currency')} ', icon: Iconsax.clock, color: Accents.amber, compact: true),
                KpiTile(label: tr(requests ? 'Rejected or cancelled' : 'Rejected or failed'), value: t.number('rejected') ?? 0, prefix: '${t.str('currency')} ', icon: Iconsax.close_circle, color: Accents.red, compact: true),
              ]),
              const SizedBox(height: 10),
            ],
            if (d.list('stages').isNotEmpty)
              Wrap(spacing: 6, runSpacing: 6, children: [
                for (final s in d.list('stages'))
                  GestureDetector(
                    onTap: () => _set(() => f.status = f.status == s.str('key') ? '' : s.str('key') ?? ''),
                    child: Tag('${tr(s.str('label') ?? '')} · ${s.number('count')?.toInt() ?? 0}', color: reportStageColor(s.str('group'), s.str('key'))),
                  ),
              ]),
            if (d.str('groupBy') != null) ...[
              SectionHeader('${tr('By')} ${tr((opts?.list('groupBy') ?? const <Json>[]).where((g) => g.str('key') == d.str('groupBy')).firstOrNull?.str('label') ?? '').toLowerCase()}', count: d.list('groups').length),
              for (final g in d.list('groups'))
                Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: TileCard(
                    title: g.str('label') ?? '',
                    subtitle: '${g.number('count')?.toInt() ?? 0} ${tr(requests ? 'requests' : 'payments')}',
                    trailing: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.end, children: [
                      for (final a in g.list('amounts')) Text(fmtMoney(a.number('amount'), a.str('currency')), style: const TextStyle(fontWeight: FontWeight.w800)),
                    ]),
                  ),
                ),
            ],
            SectionHeader(tr(requests ? 'Payment requests' : 'Payments'), count: total),
            if (rows.isEmpty && !loading)
              EmptyView(title: tr('Nothing matches these filters'), icon: Iconsax.document_filter)
            else
              for (final r in rows)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: TileCard(
                    icon: requests ? Iconsax.receipt_item : Iconsax.money_send,
                    iconColor: reportStageColor(_stage(r.str('stage'))?.str('group'), r.str('stage')),
                    title: '${r.str('beneficiary') ?? r.str('number') ?? ''} · ${fmtMoney(r.number('amount'), r.str('currency'))}',
                    subtitle: [
                      r.str('reason'),
                      [r.str('number'), if (r.str('requestedBy') != null) '${tr('by')} ${r.str('requestedBy')}', fmtDate(r.date('date'), lang: tr.lang)].whereType<String>().where((s) => s.isNotEmpty).join(' · '),
                      if (r.str('note') != null) r.str('note'),
                    ].whereType<String>().join('\n'),
                    trailing: Tag(tr(r.str('stageLabel') ?? ''), color: reportStageColor(_stage(r.str('stage'))?.str('group'), r.str('stage'))),
                    onTap: () => _open(r),
                  ),
                ),
            if (rows.length < total)
              Center(
                child: TextButton.icon(
                  onPressed: more ? null : () => _load(next: true),
                  icon: more ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.arrow_down_1),
                  label: Text('${tr('Show more')} (${rows.length} / $total)'),
                ),
              ),
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(tr('PDF and Excel follow the filters shown here.'), textAlign: TextAlign.center, style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 12)),
            ),
          ],
        ]),
      ),
    );
  }
}
