import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../core/i18n.dart';

/// One choice in a [SearchPickerField].
class PickerOption<T> {
  const PickerOption(this.value, this.label, {this.subtitle, this.keywords = ''});
  final T value;
  final String label;
  final String? subtitle;

  /// Extra text matched by the search (driver name, trailer…).
  final String keywords;
}

/// A form field that looks like a dropdown but opens a sheet with a search
/// box on top and the matching options underneath, filtered as you type.
class SearchPickerField<T> extends ConsumerWidget {
  const SearchPickerField({
    super.key,
    required this.label,
    required this.options,
    required this.value,
    required this.onChanged,
    this.icon,
    this.noneLabel,
    this.searchHint,
  });
  final String label;
  final List<PickerOption<T>> options;
  final T? value;
  final ValueChanged<T?> onChanged;
  final IconData? icon;

  /// When set, the list starts with a "none" choice that clears the value.
  final String? noneLabel;
  final String? searchHint;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final selected = options.where((o) => o.value == value).firstOrNull;
    return InkWell(
      borderRadius: BorderRadius.circular(16),
      onTap: () async {
        final picked = await showModalBottomSheet<_Picked<T>>(
          context: context,
          isScrollControlled: true,
          useSafeArea: true,
          showDragHandle: true,
          builder: (_) => FractionallySizedBox(
            heightFactor: .85,
            child: _PickerSheet<T>(title: label, options: options, value: value, noneLabel: noneLabel, searchHint: searchHint),
          ),
        );
        if (picked != null) onChanged(picked.value);
      },
      child: InputDecorator(
        decoration: InputDecoration(
          labelText: label,
          prefixIcon: icon == null ? null : Icon(icon),
          suffixIcon: const Icon(Iconsax.arrow_down_1, size: 18),
        ),
        isEmpty: selected == null && noneLabel == null,
        child: Text(
          selected?.label ?? noneLabel ?? '',
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(fontWeight: selected == null ? FontWeight.w400 : FontWeight.w700),
        ),
      ),
    );
  }
}

/// Wraps the choice so "picked none" (null) differs from "dismissed".
class _Picked<T> {
  const _Picked(this.value);
  final T? value;
}

class _PickerSheet<T> extends ConsumerStatefulWidget {
  const _PickerSheet({required this.title, required this.options, required this.value, this.noneLabel, this.searchHint});
  final String title;
  final List<PickerOption<T>> options;
  final T? value;
  final String? noneLabel;
  final String? searchHint;

  @override
  ConsumerState<_PickerSheet<T>> createState() => _PickerSheetState<T>();
}

class _PickerSheetState<T> extends ConsumerState<_PickerSheet<T>> {
  String _query = '';

  /// Plates are typed with or without spaces ("T123ABC" vs "T 123 ABC").
  static String _norm(String s) => s.toLowerCase().replaceAll(RegExp(r'\s+'), '');

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final q = _norm(_query);
    final matches = q.isEmpty
        ? widget.options
        : widget.options.where((o) => _norm('${o.label} ${o.subtitle ?? ''} ${o.keywords}').contains(q)).toList();
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 10),
          child: Text(widget.title, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: TextField(
            autofocus: true,
            textInputAction: TextInputAction.search,
            onChanged: (v) => setState(() => _query = v.trim()),
            decoration: InputDecoration(
              hintText: widget.searchHint ?? tr('Search'),
              prefixIcon: const Icon(Iconsax.search_normal_1, size: 20),
              filled: true,
              isDense: true,
              border: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: BorderSide.none),
            ),
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 4),
          child: Text('${matches.length} ${tr('found')}', style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
        ),
        Expanded(
          child: ListView(children: [
            if (widget.noneLabel != null && q.isEmpty)
              ListTile(
                leading: const Icon(Iconsax.close_circle),
                title: Text(widget.noneLabel!),
                trailing: widget.value == null ? Icon(Iconsax.tick_circle, color: scheme.primary) : null,
                onTap: () => Navigator.of(context).pop(_Picked<T>(null)),
              ),
            if (matches.isEmpty)
              Padding(
                padding: const EdgeInsets.all(32),
                child: Center(child: Text(tr('Nothing matches'), style: TextStyle(color: scheme.onSurfaceVariant))),
              ),
            for (final o in matches)
              ListTile(
                title: Text(o.label, style: const TextStyle(fontWeight: FontWeight.w700)),
                subtitle: o.subtitle == null ? null : Text(o.subtitle!, maxLines: 1, overflow: TextOverflow.ellipsis),
                trailing: o.value == widget.value ? Icon(Iconsax.tick_circle, color: scheme.primary) : null,
                onTap: () => Navigator.of(context).pop(_Picked<T>(o.value)),
              ),
          ]),
        ),
      ]),
    );
  }
}
