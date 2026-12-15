import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';
import 'package:printing/printing.dart';
import 'package:share_plus/share_plus.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';

/// SHEQ incident reports on the phone: the same API as the web
/// (backend services/sheq/incidentReport.service.js). SHEQ answers what the
/// case is missing, writes (or lets AI draft) the summary and next steps,
/// picks the photos, issues the report, then opens it as PDF, sends the PDF or
/// Word file, or shares it with people in the company.

/// Who prepares and shares incident reports (the backend's INCIDENT_REPORT_ROLES).
const incidentReportRoles = {'SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO'};

extension IncidentReportAccess on Session {
  bool get incidentReports => incidentReportRoles.contains(role);
}

/// GET /sheq/reports/:id/incident-report — missing facts, photos and reports already issued.
final incidentPrepProvider = FutureProvider.autoDispose.family<Json, String>((ref, reportId) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/sheq/reports/$reportId/incident-report', cache: false));
});

/// GET /sheq/incident-reports/:id — an issued report (for the people it was shared with).
final incidentReportProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/sheq/incident-reports/$id', cache: false));
});

/// Follow-up questions shown only while their yes/no is not "No" (pure).
List<Json> visibleQuestions(List<Json> questions, Map<String, Object?> answers) => questions.where((q) {
      final key = q.str('key');
      if ({'medicalTreatment', 'lostTimeCase'}.contains(key) && answers['anyoneInjured'] == false) return false;
      if (key == 'estimatedLoss' && answers['propertyDamaged'] == false) return false;
      if ({'vehicleText', 'policeRef'}.contains(key) && answers['vehicleInvolved'] == false) return false;
      if (key == 'thirdPartyDetails' && answers['thirdPartyInvolved'] == false) return false;
      return true;
    }).toList();

/// Text boxes of the incident report form, in the order shown (key, label, lines).
const incidentFormText = <(String, String, int)>[
  ('routeSite', 'Route / site', 1), ('customer', 'Customer', 1), ('truck', 'Truck / trailer', 1), ('location', 'Location', 1),
  ('driver', 'Driver / staff', 1), ('status', 'Status (e.g. The truck is at Sionje, Mbeya)', 1), ('eventType', 'Type of event (e.g. Vehicle Accident)', 1),
  ('injuries', 'Injuries', 2), ('damages', 'Damages', 2), ('costEstimation', 'Cost estimation', 1),
  ('preliminaryCauses', 'Preliminary cause/s', 3), ('underlyingCauses', 'Underlying causes', 3), ('thirdParty', '3rd party involvement details', 2),
  ('immediateActions', 'Immediate remedial actions', 3), ('measures', 'Incident measures', 3),
  ('contactName', 'For further information: name', 1), ('contactEmail', 'For further information: email', 1),
  ('preparedBy', 'Prepared by', 1),
];

/// Answers to the missing-facts questions fill the matching empty boxes of the form (pure).
Map<String, Object?> applyIncidentAnswers(Map<String, Object?> details, Map<String, Object?> answers) {
  final d = {...details};
  void fill(String key, Object? value) {
    if (value != null && '$value'.isNotEmpty && '${d[key] ?? ''}'.trim().isEmpty) d[key] = value;
  }
  fill('location', answers['location']);
  fill('immediateActions', answers['immediateAction']);
  fill('thirdParty', answers['thirdPartyDetails']);
  if (answers['likelyCause'] != null) fill('preliminaryCauses', '- ${answers['likelyCause']}');
  fill('truck', answers['vehicleText']);
  if (answers['estimatedLoss'] != null) d['costEstimation'] = 'TZS ${answers['estimatedLoss']}';
  if (answers['anyoneInjured'] == false) fill('injuries', 'No injuries reported.');
  if (answers['propertyDamaged'] == false) fill('damages', 'No damage reported.');
  return d;
}

/// The file name for an issued report (pure).
String incidentFileName(Json ir, String format) => 'Incident_Report_${ir.str('number') ?? 'report'}.${format == 'docx' ? 'docx' : 'pdf'}';

/// Open the PDF to read or print, or send the PDF or Word file to another app.
Future<void> openIncidentFile(BuildContext context, WidgetRef ref, Json ir, {String format = 'pdf', bool share = false}) async {
  final tr = ref.read(trProvider);
  try {
    final bytes = await ref.read(apiProvider).getBytes('/sheq/incident-reports/${ir.str('id')}/file', query: {'format': format});
    final name = incidentFileName(ir, format);
    if (format == 'pdf' && !share) {
      await Printing.layoutPdf(name: name, onLayout: (_) async => bytes);
      return;
    }
    final mime = format == 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/pdf';
    await SharePlus.instance.share(ShareParams(
      files: [XFile.fromData(bytes, mimeType: mime, name: name)],
      fileNameOverrides: [name],
      title: ir.str('title'),
      subject: '${tr('Incident report')} ${ir.str('number') ?? ''}',
    ));
  } catch (e) {
    if (context.mounted) showMessage(context, '${tr('Could not make the report')}: $e', error: true);
  }
}

/// The buttons under an issued report: read the PDF, send PDF / Word, share with people.
class IncidentFileButtons extends ConsumerWidget {
  const IncidentFileButtons({super.key, required this.ir, required this.reportId, this.canShare = true, this.onShared});
  final Json ir;
  final String reportId;
  final bool canShare;
  final VoidCallback? onShared;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return Wrap(spacing: 8, runSpacing: 8, children: [
      ActionChip(avatar: const Icon(Iconsax.document_text, size: 18), label: Text(tr('Open PDF')), onPressed: () => openIncidentFile(context, ref, ir)),
      ActionChip(avatar: const Icon(Iconsax.send_2, size: 18), label: Text(tr('Send PDF')), onPressed: () => openIncidentFile(context, ref, ir, share: true)),
      ActionChip(avatar: const Icon(Iconsax.document_1, size: 18), label: Text(tr('Send Word')), onPressed: () => openIncidentFile(context, ref, ir, format: 'docx', share: true)),
      if (canShare)
        ActionChip(
          avatar: const Icon(Iconsax.people, size: 18),
          label: Text(tr('Share with people')),
          onPressed: () async {
            final done = await showActionSheet<bool>(context, title: tr('Share the report'), builder: (_) => _ShareSheet(ir: ir, reportId: reportId));
            if (done == true) onShared?.call();
          },
        ),
    ]);
  }
}

/// Pick people in the company and send them the report (notification + email with a link).
class _ShareSheet extends ConsumerStatefulWidget {
  const _ShareSheet({required this.ir, required this.reportId});
  final Json ir;
  final String reportId;

  @override
  ConsumerState<_ShareSheet> createState() => _ShareSheetState();
}

class _ShareSheetState extends ConsumerState<_ShareSheet> {
  List<Json>? _people;
  final _chosen = <String>{};
  final _note = TextEditingController();
  String _query = '';
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    ref.read(apiProvider).get('/sheq/incident-reports/people', query: {'reportId': widget.reportId}, cache: false).then((v) {
      if (mounted) setState(() => _people = asJsonList(v));
    }).catchError((_) {
      if (mounted) setState(() => _people = const []);
    });
  }

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _share() async {
    final tr = ref.read(trProvider);
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).post('/sheq/incident-reports/${widget.ir.str('id')}/share', {'userIds': _chosen.toList(), 'note': _note.text.trim()});
      if (mounted) {
        showMessage(context, '${tr('Shared with')} ${_chosen.length}');
        Navigator.of(context).pop(true);
      }
    } on ApiException catch (e) {
      if (mounted) showMessage(context, e.message, error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final people = _people;
    final q = _query.toLowerCase();
    final shown = (people ?? const <Json>[]).where((p) => q.isEmpty || '${p.str('name')} ${p.str('jobTitle')} ${p.str('role')}'.toLowerCase().contains(q)).take(60).toList();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      TextField(decoration: InputDecoration(prefixIcon: const Icon(Iconsax.search_normal), hintText: tr('Search people')), onChanged: (v) => setState(() => _query = v)),
      const SizedBox(height: 8),
      if (people == null)
        const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()))
      else
        ConstrainedBox(
          constraints: const BoxConstraints(maxHeight: 320),
          child: ListView(shrinkWrap: true, children: [
            for (final p in shown)
              CheckboxListTile(
                dense: true,
                value: _chosen.contains(p.str('id')),
                onChanged: (v) => setState(() => v == true ? _chosen.add(p.str('id')!) : _chosen.remove(p.str('id'))),
                title: Text(p.str('name') ?? ''),
                subtitle: Text([p.str('jobTitle'), tr.code(p.str('role')), if (p['hasEmail'] != true) tr('no email: in the app only')].whereType<String>().join(' · ')),
              ),
          ]),
        ),
      const SizedBox(height: 8),
      TextField(controller: _note, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: tr('Message (optional)'))),
      const SizedBox(height: 12),
      FilledButton.icon(
        onPressed: _chosen.isEmpty || _busy ? null : _share,
        icon: const Icon(Iconsax.send_1),
        label: Text(_busy ? tr('Sharing…') : '${tr('Share with')} ${_chosen.length}'),
      ),
      const SizedBox(height: 6),
      Text(tr('They get a notification and an email with a link to the report.'), style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
    ]);
  }
}

/// On a SHEQ case: the reports issued for it, and the button to make one.
class IncidentReportsCard extends ConsumerWidget {
  const IncidentReportsCard({super.key, required this.reportId});
  final String reportId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(incidentPrepProvider(reportId));
    final issued = value.value?.list('issued') ?? const <Json>[];
    return SectionCard(
      title: tr('Incident report'),
      icon: Iconsax.document_text,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(tr('A finished report of what happened, the next steps and the photos, as PDF or Word, to share.'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
        const SizedBox(height: 10),
        FilledButton.icon(
          key: const Key('make-incident-report'),
          icon: const Icon(Iconsax.document_text),
          label: Text(issued.isEmpty ? tr('Make the incident report') : tr('Make a new incident report')),
          onPressed: () async {
            await Navigator.of(context).push(MaterialPageRoute(builder: (_) => IncidentReportScreen(reportId: reportId)));
            ref.invalidate(incidentPrepProvider(reportId));
          },
        ),
        for (final ir in issued) ...[
          const Divider(height: 24),
          Text('${ir.str('number')} · ${ir.str('title')}', style: const TextStyle(fontWeight: FontWeight.w800)),
          Text(
            [fmtDateTime(ir.date('createdAt'), lang: tr.lang), if (ir.str('generatedBy') != null) ir.str('generatedBy'), '${ir.number('photoCount')?.round() ?? 0} ${tr('photos')}',
              if (ir.list('sharedWith').isNotEmpty) '${tr('shared with')} ${ir.list('sharedWith').length}'].whereType<String>().join(' · '),
            style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant),
          ),
          const SizedBox(height: 8),
          IncidentFileButtons(ir: ir, reportId: reportId, onShared: () => ref.invalidate(incidentPrepProvider(reportId))),
        ],
      ]),
    );
  }
}

/// Make an incident report: missing facts, then the report, then open / send / share it.
class IncidentReportScreen extends ConsumerStatefulWidget {
  const IncidentReportScreen({super.key, required this.reportId});
  final String reportId;

  @override
  ConsumerState<IncidentReportScreen> createState() => _IncidentReportScreenState();
}

class _IncidentReportScreenState extends ConsumerState<IncidentReportScreen> {
  int _step = 0;
  final _answers = <String, Object?>{};
  final _text = <String, TextEditingController>{};
  final _title = TextEditingController();
  final _summary = TextEditingController();
  final _nextSteps = TextEditingController();
  final _extra = TextEditingController();
  Set<String>? _photoIds;
  bool _busy = false;
  bool _uploading = false;
  Json? _issued;
  bool _titleSet = false;
  // The incident report form: ticks and choices here, text boxes in [_form].
  Map<String, Object?> _details = {};
  final _form = <String, TextEditingController>{};

  @override
  void dispose() {
    for (final c in [..._text.values, ..._form.values, _title, _summary, _nextSteps, _extra]) {
      c.dispose();
    }
    super.dispose();
  }

  TextEditingController _controller(String key) => _text.putIfAbsent(key, () => TextEditingController());

  Map<String, Object?> get _allAnswers => {
        for (final e in _answers.entries)
          if (e.value != null) e.key: e.value is DateTime ? (e.value! as DateTime).toIso8601String() : e.value,
        for (final e in _text.entries)
          if (e.value.text.trim().isNotEmpty) e.key: e.value.text.trim(),
      };

  Future<void> _addPhoto(ImageSource source) async {
    final tr = ref.read(trProvider);
    final file = await ImagePicker().pickImage(source: source, imageQuality: 80, maxWidth: 2000);
    if (file == null) return;
    setState(() => _uploading = true);
    try {
      await ref.read(apiProvider).upload(file, path: '/sheq/reports/${widget.reportId}/attachments');
      final prep = await ref.refresh(incidentPrepProvider(widget.reportId).future);
      setState(() => _photoIds = {...?_photoIds, ...prep.list('photos').map((p) => p.str('id')!)});
      if (mounted) showMessage(context, tr('Photo added to the case'));
    } catch (e) {
      if (mounted) showMessage(context, '$e', error: true);
    } finally {
      if (mounted) setState(() => _uploading = false);
    }
  }

  Future<void> _photoSource() async {
    final tr = ref.read(trProvider);
    final source = await showActionSheet<ImageSource>(context, title: tr('Add a photo'), builder: (ctx) => Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(leading: const Icon(Iconsax.camera), title: Text(tr('Take a photo')), onTap: () => Navigator.pop(ctx, ImageSource.camera)),
          ListTile(leading: const Icon(Iconsax.gallery), title: Text(tr('Choose a photo')), onTap: () => Navigator.pop(ctx, ImageSource.gallery)),
        ]));
    if (source != null) await _addPhoto(source);
  }

  Future<void> _aiDraft() async {
    final tr = ref.read(trProvider);
    setState(() => _busy = true);
    try {
      final d = asJson(await ref.read(apiProvider).postSlow('/sheq/reports/${widget.reportId}/incident-report/draft', {'answers': _allAnswers}, timeout: const Duration(minutes: 2)));
      setState(() {
        if ((d.str('title') ?? '').isNotEmpty) _title.text = d.str('title')!;
        _summary.text = d.str('summary') ?? '';
        _nextSteps.text = d.str('nextSteps') ?? '';
        // AI fills the narrative boxes; what was already typed there stays.
        for (final e in (d.obj('details') ?? const {}).entries) {
          final c = _formBox(e.key);
          if (c.text.trim().isEmpty && '${e.value ?? ''}'.isNotEmpty) c.text = '${e.value}';
        }
      });
      if (mounted) showMessage(context, tr('Draft written: read it and change anything before issuing'));
    } on ApiException catch (e) {
      if (mounted) showMessage(context, e.message, error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _issue(List<Json> photos) async {
    final tr = ref.read(trProvider);
    setState(() => _busy = true);
    try {
      final ir = asJson(await ref.read(apiProvider).post('/sheq/reports/${widget.reportId}/incident-reports', {
        'title': _title.text.trim(),
        'summary': _summary.text.trim(),
        'nextSteps': _nextSteps.text.trim(),
        'additionalInfo': _extra.text.trim(),
        'answers': _allAnswers,
        'photoIds': [for (final p in photos) if ((_photoIds ?? {}).contains(p.str('id'))) p.str('id')],
        'details': {
          ..._details,
          for (final e in _form.entries) e.key: e.value.text.trim(),
        },
      }));
      setState(() {
        _issued = ir;
        _step = 2;
      });
      if (mounted) showMessage(context, '${tr('Incident report')} ${ir.str('number')} ${tr('issued')}');
    } on ApiException catch (e) {
      if (mounted) showMessage(context, e.message, error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  TextEditingController _formBox(String key) => _form.putIfAbsent(key, () => TextEditingController(text: '${_details[key] ?? ''}'));

  /// Fill the form from the case (once) and then from the answers given.
  void _startForm(Json prep) {
    if (_form.isEmpty && _details.isEmpty) _details = Map<String, Object?>.from(prep.obj('defaults') ?? const {});
    final filled = applyIncidentAnswers({..._details, for (final e in _form.entries) e.key: e.value.text}, _allAnswers);
    for (final (key, _, _) in incidentFormText) {
      final c = _formBox(key);
      if (c.text.trim().isEmpty && '${filled[key] ?? ''}'.isNotEmpty) c.text = '${filled[key]}';
    }
  }

  Widget _formFields(Json prep) {
    final tr = ref.read(trProvider);
    final cats = (_details['categories'] as List?)?.cast<String>() ?? const <String>[];
    Widget box((String, String, int) f) => Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: TextField(key: Key('ir-${f.$1}'), controller: _formBox(f.$1), minLines: f.$3, maxLines: f.$3 == 1 ? 1 : 8, decoration: InputDecoration(labelText: tr(f.$2))),
        );
    Widget heading(String t) => Padding(padding: const EdgeInsets.only(top: 8, bottom: 8), child: Text(tr(t).toUpperCase(), style: TextStyle(fontSize: 12, fontWeight: FontWeight.w900, color: Theme.of(context).colorScheme.onSurfaceVariant)));
    Widget level(String key, String label) => Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: DropdownButtonFormField<String>(
            initialValue: _details[key] as String?,
            decoration: InputDecoration(labelText: tr(label)),
            items: [for (final l in prep.list('consequenceLevels')) DropdownMenuItem(value: l.str('value'), child: Text(tr(l.str('label') ?? '')))],
            onChanged: (v) => setState(() => _details[key] = v),
          ),
        );
    final byKey = {for (final f in incidentFormText) f.$1: f};
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      heading('Incident category'),
      Wrap(spacing: 6, runSpacing: 6, children: [
        for (final c in prep.list('categories'))
          FilterChip(
            label: Text(tr(c.str('label') ?? '')),
            selected: cats.contains(c.str('value')),
            onSelected: (on) => setState(() => _details['categories'] = on ? [...cats, c.str('value')!] : cats.where((x) => x != c.str('value')).toList()),
          ),
      ]),
      heading('Details'),
      for (final k in ['routeSite', 'customer', 'truck', 'location', 'driver', 'status', 'eventType', 'costEstimation']) box(byKey[k]!),
      level('consequenceActual', 'Consequence: actual'),
      level('consequencePotential', 'Consequence: potential'),
      heading('What happened'),
      Padding(padding: const EdgeInsets.only(bottom: 10), child: TextField(key: const Key('ir-summary'), controller: _summary, minLines: 5, maxLines: 12, decoration: InputDecoration(labelText: tr('Brief description of the incident'), helperText: tr('Start a line with "- " for a bullet point.')))),
      box(byKey['injuries']!),
      box(byKey['damages']!),
      heading('Causes and actions'),
      for (final k in ['preliminaryCauses', 'underlyingCauses', 'thirdParty', 'immediateActions', 'measures']) box(byKey[k]!),
      Padding(padding: const EdgeInsets.only(bottom: 10), child: TextField(controller: _nextSteps, minLines: 3, maxLines: 8, decoration: InputDecoration(labelText: tr('Recommendations')))),
      Text(tr('Does the incident require further investigation?'), style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 6),
      SegmentedButton<bool>(
        emptySelectionAllowed: true,
        segments: [ButtonSegment(value: true, label: Text(tr('Yes'))), ButtonSegment(value: false, label: Text(tr('No')))],
        selected: {if (_details['furtherInvestigation'] is bool) _details['furtherInvestigation']! as bool},
        onSelectionChanged: (s) => setState(() => _details['furtherInvestigation'] = s.isEmpty ? null : s.first),
      ),
      if (_details['furtherInvestigation'] == false)
        Padding(padding: const EdgeInsets.only(top: 10), child: TextField(controller: _formBox('noInvestigationReason'), minLines: 2, maxLines: 5, decoration: InputDecoration(labelText: tr('Why further investigation is not required')))),
      heading('Contact and sign-off'),
      for (final k in ['contactName', 'contactEmail', 'preparedBy']) box(byKey[k]!),
      // Always the company's SHEQ Manager (set by the server); blank when there is none.
      InputDecorator(
        decoration: InputDecoration(enabled: false, labelText: tr('Reviewed by'), helperText: '${_details['reviewedBy'] ?? ''}'.isEmpty ? tr('The company has no SHEQ Manager: left blank') : tr("Always the company's SHEQ Manager")),
        child: Text('${_details['reviewedBy'] ?? ''}'),
      ),
    ]);
  }

  Widget _question(Json q) {
    final tr = ref.read(trProvider);
    final key = q.str('key')!;
    final label = tr(q.str('question') ?? '');
    switch (q.str('type')) {
      case 'yesno':
        return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: const TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 6),
          SegmentedButton<bool>(
            key: Key('q-$key'),
            emptySelectionAllowed: true,
            segments: [ButtonSegment(value: true, label: Text(tr('Yes'))), ButtonSegment(value: false, label: Text(tr('No')))],
            selected: {if (_answers[key] is bool) _answers[key]! as bool},
            onSelectionChanged: (s) => setState(() => _answers[key] = s.isEmpty ? null : s.first),
          ),
        ]);
      case 'photos':
        return Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(color: Accents.amber.withValues(alpha: .12), borderRadius: BorderRadius.circular(14)),
          child: Row(children: [
            Expanded(child: Text(label)),
            TextButton.icon(onPressed: _uploading ? null : _photoSource, icon: const Icon(Iconsax.camera), label: Text(tr('Add'))),
          ]),
        );
      case 'datetime':
        final at = _answers[key] is DateTime ? _answers[key]! as DateTime : null;
        return ListTile(
          contentPadding: EdgeInsets.zero,
          leading: const Icon(Iconsax.calendar_1),
          title: Text(label),
          subtitle: Text(at == null ? tr('Tap to choose') : fmtDateTime(at, lang: tr.lang)),
          onTap: () async {
            final now = DateTime.now();
            final day = await showDatePicker(context: context, initialDate: at ?? now, firstDate: DateTime(now.year - 2), lastDate: now);
            if (day == null || !mounted) return;
            final time = await showTimePicker(context: context, initialTime: TimeOfDay.fromDateTime(at ?? now));
            setState(() => _answers[key] = DateTime(day.year, day.month, day.day, time?.hour ?? 0, time?.minute ?? 0));
          },
        );
      default:
        return TextField(
          key: Key('q-$key'),
          controller: _controller(key),
          keyboardType: q.str('type') == 'number' ? TextInputType.number : TextInputType.multiline,
          minLines: q.str('type') == 'longtext' ? 2 : 1,
          maxLines: q.str('type') == 'longtext' ? 5 : 1,
          decoration: InputDecoration(labelText: label),
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(incidentPrepProvider(widget.reportId));
    return Scaffold(
      appBar: AppBar(title: Text(tr('Incident report'))),
      body: value.when(
        loading: () => const SkeletonList(),
        error: (e, _) => ErrorView(message: '$e', onRetry: () => ref.invalidate(incidentPrepProvider(widget.reportId))),
        data: (prep) {
          final photos = prep.list('photos');
          _photoIds ??= {for (final p in photos) p.str('id')!};
          if (!_titleSet) {
            _title.text = prep.str('suggestedTitle') ?? '';
            _titleSet = true;
          }
          final api = ref.read(apiProvider);
          final questions = visibleQuestions(prep.list('questions'), _allAnswers);
          final steps = [tr('Missing information'), tr('Write the report'), tr('Issue and share')];
          return Column(children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
              child: Row(children: [
                for (var s = 0; s < steps.length; s++)
                  Expanded(
                    child: Column(children: [
                      Container(height: 4, margin: const EdgeInsets.symmetric(horizontal: 2), decoration: BoxDecoration(color: s <= _step ? Theme.of(context).colorScheme.primary : Theme.of(context).colorScheme.outlineVariant, borderRadius: BorderRadius.circular(2))),
                      const SizedBox(height: 4),
                      Text(steps[s], style: TextStyle(fontSize: 11, fontWeight: s == _step ? FontWeight.w800 : FontWeight.w500), textAlign: TextAlign.center),
                    ]),
                  ),
              ]),
            ),
            Expanded(
              child: ListView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 120), children: [
                if (_step == 0) ...[
                  if (questions.isEmpty)
                    Text(tr('The case has every important fact. Go on to write the report.'))
                  else ...[
                    Text(tr('The case is missing some important facts. Answer what you know: answers are saved on the case.'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
                    const SizedBox(height: 12),
                    for (final q in questions) Padding(padding: const EdgeInsets.only(bottom: 14), child: _question(q)),
                  ],
                ] else if (_step == 1) ...[
                  if (prep['aiAvailable'] == true)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: OutlinedButton.icon(
                        key: const Key('ai-draft'),
                        onPressed: _busy ? null : _aiDraft,
                        icon: const Icon(Iconsax.magic_star),
                        label: Text(_busy ? tr('Writing…') : _summary.text.isEmpty ? tr('Draft with AI') : tr('Draft again with AI')),
                      ),
                    ),
                  TextField(controller: _title, decoration: InputDecoration(labelText: tr('Title'))),
                  const SizedBox(height: 10),
                  const SizedBox(height: 6),
                  _formFields(prep),
                  const SizedBox(height: 10),
                  TextField(controller: _extra, minLines: 2, maxLines: 6, decoration: InputDecoration(labelText: tr('Additional information (optional)'))),
                  const SizedBox(height: 16),
                  Row(children: [
                    Expanded(child: Text('${tr('Photos in the report')} (${_photoIds!.length}/${photos.length})', style: const TextStyle(fontWeight: FontWeight.w800))),
                    TextButton.icon(onPressed: _uploading ? null : _photoSource, icon: const Icon(Iconsax.camera), label: Text(tr('Add'))),
                  ]),
                  if (photos.isEmpty)
                    Text(tr('No photos on the case yet.'))
                  else
                    GridView.count(
                      crossAxisCount: 3, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(), mainAxisSpacing: 6, crossAxisSpacing: 6,
                      children: [
                        for (final p in photos)
                          GestureDetector(
                            onTap: () => setState(() => _photoIds!.contains(p.str('id')) ? _photoIds!.remove(p.str('id')) : _photoIds!.add(p.str('id')!)),
                            child: Opacity(
                              opacity: _photoIds!.contains(p.str('id')) ? 1 : .4,
                              child: Stack(fit: StackFit.expand, children: [
                                ClipRRect(borderRadius: BorderRadius.circular(10), child: Image.network(api.absoluteUrl(p.str('url')) ?? '', fit: BoxFit.cover, errorBuilder: (_, _, _) => const Icon(Iconsax.gallery))),
                                Positioned(top: 4, right: 4, child: Icon(_photoIds!.contains(p.str('id')) ? Icons.check_circle : Icons.radio_button_unchecked, color: Colors.white)),
                              ]),
                            ),
                          ),
                      ],
                    ),
                ] else if (_issued != null) ...[
                  Text('${_issued!.str('number')} · ${_issued!.str('title')}', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w900)),
                  const SizedBox(height: 12),
                  IncidentFileButtons(ir: _issued!, reportId: widget.reportId),
                ],
              ]),
            ),
          ]);
        },
      ),
      bottomNavigationBar: value.hasValue
          ? SafeArea(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                child: Row(children: [
                  if (_step == 1) Expanded(child: OutlinedButton(onPressed: _busy ? null : () => setState(() => _step = 0), child: Text(tr('Back')))),
                  if (_step == 1) const SizedBox(width: 10),
                  Expanded(
                    child: FilledButton(
                      key: const Key('ir-next'),
                      onPressed: _busy
                          ? null
                          : switch (_step) {
                              0 => () => setState(() {
                                    _startForm(value.value!);
                                    _step = 1;
                                  }),
                              1 => _title.text.trim().isEmpty ? null : () => _issue(value.value!.list('photos')),
                              _ => () => Navigator.of(context).pop(),
                            },
                      child: Text(switch (_step) { 0 => tr('Next'), 1 => _busy ? tr('Issuing…') : tr('Issue report'), _ => tr('Done') }),
                    ),
                  ),
                ]),
              ),
            )
          : null,
    );
  }
}

/// An issued report opened from a notification: what happened, next steps, the files.
class IncidentReportViewScreen extends ConsumerWidget {
  const IncidentReportViewScreen({super.key, required this.id});
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(incidentReportProvider(id));
    return Scaffold(
      appBar: AppBar(title: Text(tr('Incident report'))),
      body: value.when(
        loading: () => const SkeletonList(),
        error: (e, _) => ErrorView(message: '$e', onRetry: () => ref.invalidate(incidentReportProvider(id))),
        data: (ir) => ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
          Text('${ir.str('number')} · ${tr('case')} ${ir.str('caseNumber') ?? ''}', style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant, fontWeight: FontWeight.w700)),
          const SizedBox(height: 4),
          Text(ir.str('title') ?? '', style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900)),
          const SizedBox(height: 8),
          Wrap(spacing: 6, runSpacing: 6, children: [
            if (ir.str('severity') != null) Tag(tr.code(ir.str('severity')), color: statusColor(context, ir.str('severity'))),
            if (ir.date('eventAt') != null) Tag(fmtDateTime(ir.date('eventAt'), lang: tr.lang), color: Accents.slate, icon: Iconsax.calendar_1),
            if (ir.str('location') != null) Tag(ir.str('location')!, color: Accents.slate, icon: Iconsax.location),
          ]),
          const SizedBox(height: 14),
          IncidentFileButtons(ir: ir, reportId: ir.str('reportId') ?? '', canShare: ir['canShare'] == true, onShared: () => ref.invalidate(incidentReportProvider(id))),
          const SizedBox(height: 16),
          SectionCard(title: tr('What happened'), child: Text(ir.str('summary') ?? tr('No summary written.'))),
          const SizedBox(height: 10),
          SectionCard(title: tr('Next steps'), child: Text(ir.str('nextSteps') ?? tr('Not set.'))),
          if (ir.str('additionalInfo') != null) ...[const SizedBox(height: 10), SectionCard(title: tr('Additional information'), child: Text(ir.str('additionalInfo')!))],
        ]),
      ),
    );
  }
}
