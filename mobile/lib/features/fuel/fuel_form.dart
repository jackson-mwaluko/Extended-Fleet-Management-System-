import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/i18n.dart';
import '../../widgets/common.dart';
import '../driver/forms/form_scaffold.dart';

enum FuelFieldKind { text, number, multiline, choice }

/// One input of a fuel action sheet.
class FuelField {
  const FuelField(this.name, this.label, {this.kind = FuelFieldKind.text, this.options = const [], this.required = false, this.initial, this.suffix, this.help});
  final String name;
  final String label;
  final FuelFieldKind kind;

  /// (value, label) pairs for [FuelFieldKind.choice].
  final List<(String, String)> options;
  final bool required;
  final Object? initial;
  final String? suffix;
  final String? help;
}

/// Opens a bottom sheet with [fields]; on submit, [onSubmit] gets the values
/// (numbers parsed, empty fields left out). Returns true when it was saved.
Future<bool> openFuelForm(
  BuildContext context,
  WidgetRef ref, {
  required String title,
  String? intro,
  required List<FuelField> fields,
  required String submitLabel,
  required String successMessage,
  required Future<Object?> Function(Map<String, dynamic> values) onSubmit,
  bool danger = false,
}) async {
  final saved = await showActionSheet<bool>(
    context,
    title: ref.read(trProvider)(title),
    builder: (_) => _FuelFormSheet(intro: intro, fields: fields, submitLabel: submitLabel, successMessage: successMessage, onSubmit: onSubmit, danger: danger),
  );
  return saved == true;
}

class _FuelFormSheet extends ConsumerStatefulWidget {
  const _FuelFormSheet({required this.intro, required this.fields, required this.submitLabel, required this.successMessage, required this.onSubmit, required this.danger});
  final String? intro;
  final List<FuelField> fields;
  final String submitLabel;
  final String successMessage;
  final Future<Object?> Function(Map<String, dynamic>) onSubmit;
  final bool danger;

  @override
  ConsumerState<_FuelFormSheet> createState() => _FuelFormSheetState();
}

class _FuelFormSheetState extends ConsumerState<_FuelFormSheet> with SheetSubmit {
  final _text = <String, TextEditingController>{};
  final _choice = <String, String?>{};

  @override
  void initState() {
    super.initState();
    for (final f in widget.fields) {
      if (f.kind == FuelFieldKind.choice) {
        _choice[f.name] = f.initial as String?;
      } else {
        _text[f.name] = TextEditingController(text: f.initial == null ? '' : _show(f.initial!));
      }
    }
  }

  String _show(Object v) => v is double && v == v.roundToDouble() ? v.round().toString() : '$v';

  @override
  void dispose() {
    for (final c in _text.values) {
      c.dispose();
    }
    super.dispose();
  }

  void _submit() {
    final tr = ref.read(trProvider);
    final values = <String, dynamic>{};
    for (final f in widget.fields) {
      if (f.kind == FuelFieldKind.choice) {
        final v = _choice[f.name];
        if (v == null || v.isEmpty) {
          if (f.required) return fail('${tr('Choose')}: ${tr(f.label)}');
          continue;
        }
        values[f.name] = v;
        continue;
      }
      final raw = _text[f.name]!.text.trim();
      if (raw.isEmpty) {
        if (f.required) return fail('${tr('Fill in')}: ${tr(f.label)}');
        continue;
      }
      if (f.kind == FuelFieldKind.number) {
        final n = double.tryParse(raw.replaceAll(',', ''));
        if (n == null) return fail('${tr('Enter a number')}: ${tr(f.label)}');
        values[f.name] = n;
      } else {
        values[f.name] = raw;
      }
    }
    submitWith(() => widget.onSubmit(values), successMessage: tr(widget.successMessage));
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (widget.intro != null) ...[
        Text(widget.intro!, style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
        const SizedBox(height: 14),
      ],
      for (final f in widget.fields) ...[
        if (f.kind == FuelFieldKind.choice) ...[
          Text('${tr(f.label)}${f.required ? ' *' : ''}', style: const TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          if (f.options.isEmpty)
            Text(tr('Nothing to choose from'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant))
          else
            ChoicePills<String>(
              options: f.options.map((o) => o.$1).toList(),
              value: _choice[f.name],
              label: (v) => tr(f.options.firstWhere((o) => o.$1 == v).$2),
              onChanged: (v) => setState(() => _choice[f.name] = v),
            ),
          if (f.help != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text(tr(f.help!), style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant))),
        ] else
          TextField(
            controller: _text[f.name],
            keyboardType: f.kind == FuelFieldKind.number ? const TextInputType.numberWithOptions(decimal: true) : null,
            minLines: f.kind == FuelFieldKind.multiline ? 2 : 1,
            maxLines: f.kind == FuelFieldKind.multiline ? 5 : 1,
            decoration: InputDecoration(labelText: '${tr(f.label)}${f.required ? ' *' : ''}', suffixText: f.suffix, helperText: f.help == null ? null : tr(f.help!), helperMaxLines: 3),
          ),
        const SizedBox(height: 14),
      ],
      submitArea(tr(widget.submitLabel), _submit, danger: widget.danger),
    ]);
  }
}
