import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import 'sheq_data.dart';
import 'sheq_lists.dart';

class _Item {
  _Item(this.text, {this.requirePhoto = false});
  final String text;
  final bool requirePhoto;
  String? result;
  String severity = 'MODERATE';
  final comment = TextEditingController();
  XFile? photo;
}

/// Walk a checklist on site: pass / fail / N/A per item, with a photo and
/// severity for failures. Completes a scheduled [inspection], or records a new
/// one when it is null.
class InspectionRunScreen extends ConsumerStatefulWidget {
  const InspectionRunScreen({super.key, this.inspection});
  final Json? inspection;

  @override
  ConsumerState<InspectionRunScreen> createState() => _InspectionRunScreenState();
}

class _InspectionRunScreenState extends ConsumerState<InspectionRunScreen> {
  List<_Item>? _items;
  String? _templateId;
  late final _type = TextEditingController(text: widget.inspection?.str('inspectionType') ?? '');
  late final _location = TextEditingController(text: widget.inspection?.str('location') ?? '');
  final _notes = TextEditingController();
  bool _saving = false;
  String? _error;

  bool get _isNew => widget.inspection == null;

  @override
  void dispose() {
    for (final c in [_type, _location, _notes, ...?_items?.map((i) => i.comment)]) {
      c.dispose();
    }
    super.dispose();
  }

  void _useTemplate(Json? t) {
    setState(() {
      _templateId = t?.str('id');
      if (t != null && _isNew) _type.text = t.str('inspectionType') ?? t.str('name') ?? '';
      _items = [
        for (final it in t?.list('items') ?? const <Json>[])
          if ((it.str('text') ?? '').trim().isNotEmpty) _Item(it.str('text')!.trim(), requirePhoto: it.flag('requirePhoto')),
      ];
    });
  }

  Future<void> _addItem() async {
    final tr = ref.read(trProvider);
    final controller = TextEditingController();
    final text = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('Add checklist item')),
        content: TextField(controller: controller, autofocus: true, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: tr('What to check'))),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: Text(tr('Cancel'))),
          FilledButton(onPressed: () => Navigator.pop(ctx, controller.text.trim()), child: Text(tr('Add'))),
        ],
      ),
    );
    controller.dispose();
    if (text != null && text.isNotEmpty) setState(() => (_items ??= []).add(_Item(text)));
  }

  Future<void> _pickPhoto(_Item item) async {
    final picked = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 70, maxWidth: 1800);
    if (picked != null) setState(() => item.photo = picked);
  }

  Future<void> _submit() async {
    final tr = ref.read(trProvider);
    final items = _items ?? const <_Item>[];
    String? problem;
    if (_isNew && _type.text.trim().isEmpty) problem = tr('Say what kind of inspection this is.');
    if (items.isEmpty) problem ??= tr('Add at least one checklist item.');
    if (items.any((i) => i.result == null)) problem ??= tr('Mark every item pass, fail or N/A.');
    if (items.any((i) => i.requirePhoto && i.result != 'NOT_APPLICABLE' && i.photo == null)) problem ??= tr('Some items need a photo.');
    if (problem != null) return setState(() => _error = problem);

    setState(() {
      _saving = true;
      _error = null;
    });
    final api = ref.read(apiProvider);
    try {
      final findings = <Map<String, dynamic>>[];
      for (final i in items) {
        final photo = i.photo == null ? null : await api.upload(i.photo!, path: '/sheq/uploads');
        findings.add({
          'itemText': i.text,
          'result': i.result,
          if (i.result == 'FAIL') 'severity': i.severity,
          if (i.comment.text.trim().isNotEmpty) 'comment': i.comment.text.trim(),
          if (photo != null) 'photoKey': photo['key'],
        });
      }
      final body = {
        'findings': findings,
        if (_location.text.trim().isNotEmpty) 'location': _location.text.trim(),
        if (_notes.text.trim().isNotEmpty) 'notes': _notes.text.trim(),
      };
      final saved = asJson(_isNew
          ? await api.post('/sheq/inspections', {...body, 'inspectionType': _type.text.trim(), 'templateId': ?_templateId})
          : await api.patch('/sheq/inspections/${widget.inspection!.str('id')}/complete', body));
      HapticFeedback.heavyImpact();
      ref.invalidate(sheqDeskProvider);
      ref.invalidate(sheqInspectionsProvider);
      if (!_isNew) ref.invalidate(sheqInspectionProvider(widget.inspection!.str('id')!));
      if (!mounted) return;
      showMessage(context, tr('Inspection recorded'));
      // A scheduled inspection was opened from its detail screen, which now
      // reloads; a new one gets its own detail screen in place of this form.
      if (_isNew) {
        Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => SheqInspectionDetailScreen(inspectionId: saved.str('id')!)));
      } else {
        Navigator.of(context).pop();
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final templates = ref.watch(inspectionTemplatesProvider);

    // A scheduled inspection carries its template; load its checklist once.
    if (_items == null && !_isNew && templates.hasValue) {
      final t = templates.value!.where((t) => t.str('id') == widget.inspection!.str('templateId')).firstOrNull;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && _items == null) t != null ? _useTemplate(t) : setState(() => _items = []);
      });
    }

    final items = _items ?? const <_Item>[];
    final done = items.where((i) => i.result != null).length;
    return Scaffold(
      appBar: AppBar(title: Text(_isNew ? tr('New inspection') : (widget.inspection!.str('inspectionNumber') ?? tr('Inspection')))),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
        if (_isNew || items.isEmpty)
          templates.when(
            loading: () => const LinearProgressIndicator(),
            error: (e, _) => AlertStrip(message: e.toString(), tone: AlertTone.error),
            data: (list) => list.isEmpty
                ? const SizedBox.shrink()
                : DropdownButtonFormField<String>(
                    initialValue: _templateId,
                    isExpanded: true,
                    decoration: InputDecoration(labelText: tr('Checklist template'), prefixIcon: const Icon(Iconsax.clipboard_text)),
                    items: [for (final t in list) DropdownMenuItem(value: t.str('id'), child: Text(t.str('name') ?? '', overflow: TextOverflow.ellipsis))],
                    onChanged: (id) => _useTemplate(list.firstWhere((t) => t.str('id') == id)),
                  ),
          ),
        if (_isNew) ...[
          const SizedBox(height: 12),
          TextField(controller: _type, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: '${tr('Inspection type')} *')),
        ],
        const SizedBox(height: 12),
        TextField(controller: _location, decoration: InputDecoration(labelText: tr('Location / landmark'), prefixIcon: const Icon(Iconsax.location))),
        const SizedBox(height: 16),
        if (items.isNotEmpty) ...[
          Text('${tr('Checklist')} · $done/${items.length}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
          const SizedBox(height: 8),
          ClipRRect(
            borderRadius: BorderRadius.circular(6),
            child: LinearProgressIndicator(value: done / items.length, minHeight: 6, color: Accents.teal, backgroundColor: Accents.teal.withValues(alpha: .12)),
          ),
          const SizedBox(height: 12),
        ],
        for (var n = 0; n < items.length; n++) Padding(padding: const EdgeInsets.only(bottom: 10), child: _itemCard(items[n], n, tr, scheme)),
        OutlinedButton.icon(onPressed: _addItem, icon: const Icon(Iconsax.add), label: Text(tr('Add checklist item'))),
        const SizedBox(height: 16),
        TextField(controller: _notes, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: tr('Notes'))),
        if (_error != null) ...[const SizedBox(height: 12), AlertStrip(message: _error!, tone: AlertTone.error)],
        const SizedBox(height: 16),
        FilledButton.icon(
          onPressed: _saving ? null : _submit,
          icon: _saving ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.tick_circle),
          label: Text(_saving ? tr('Sending…') : tr('Submit inspection')),
        ),
      ]),
    );
  }

  Widget _itemCard(_Item item, int n, Tr tr, ColorScheme scheme) {
    final failed = item.result == 'FAIL';
    final color = switch (item.result) { 'PASS' => Accents.green, 'FAIL' => Accents.red, 'NOT_APPLICABLE' => Accents.slate, _ => scheme.outlineVariant };
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: scheme.surface,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: item.result == null ? scheme.outlineVariant.withValues(alpha: .5) : color, width: item.result == null ? 1 : 1.5),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('${n + 1}. ${item.text}${item.requirePhoto ? '  📷' : ''}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
        const SizedBox(height: 10),
        SegmentedButton<String>(
          emptySelectionAllowed: true,
          showSelectedIcon: false,
          segments: [
            ButtonSegment(value: 'PASS', label: Text(tr('Pass')), icon: const Icon(Iconsax.tick_circle, size: 16)),
            ButtonSegment(value: 'FAIL', label: Text(tr('Fail')), icon: const Icon(Iconsax.close_circle, size: 16)),
            ButtonSegment(value: 'NOT_APPLICABLE', label: Text(tr('N/A'))),
          ],
          selected: {?item.result},
          onSelectionChanged: (s) {
            HapticFeedback.selectionClick();
            setState(() => item.result = s.firstOrNull);
          },
        ),
        if (failed) ...[
          const SizedBox(height: 12),
          FilterPills<String>(options: severities, value: item.severity, label: tr.code, onChanged: (v) => setState(() => item.severity = v)),
        ],
        if (failed || item.requirePhoto || item.comment.text.isNotEmpty) ...[
          const SizedBox(height: 10),
          TextField(controller: item.comment, minLines: 1, maxLines: 3, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: tr(failed ? 'What is wrong?' : 'Comment'), isDense: true)),
        ],
        if (failed || item.requirePhoto) ...[
          const SizedBox(height: 10),
          Row(children: [
            if (item.photo != null) ...[
              ClipRRect(borderRadius: BorderRadius.circular(10), child: Image.file(File(item.photo!.path), width: 56, height: 56, fit: BoxFit.cover)),
              const SizedBox(width: 10),
            ],
            Expanded(
              child: FilledButton.tonalIcon(
                onPressed: () => _pickPhoto(item),
                icon: const Icon(Iconsax.camera, size: 18),
                label: Text(item.photo == null ? tr('Take photo') : tr('Retake')),
              ),
            ),
          ]),
        ],
      ]),
    );
  }
}
