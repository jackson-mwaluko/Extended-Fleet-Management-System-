import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import '../core/i18n.dart';

/// Camera-first photo capture (POD, gauge, odometer). Images are downscaled
/// on the phone so uploads stay small on roadside mobile data.
class PhotoField extends ConsumerWidget {
  const PhotoField({super.key, required this.label, required this.file, required this.onChanged, this.required = false, this.existingLabel});
  final String label;
  final XFile? file;
  final ValueChanged<XFile?> onChanged;
  final bool required;

  /// Shown instead of the empty state when a photo already exists on the server.
  final String? existingLabel;

  Future<void> _pick(ImageSource source) async {
    final picked = await ImagePicker().pickImage(source: source, imageQuality: 70, maxWidth: 1800);
    if (picked != null) onChanged(picked);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final current = file;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('${tr(label)}${required ? ' *' : ''}', style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 8),
      if (current != null)
        ClipRRect(
          borderRadius: BorderRadius.circular(14),
          child: Stack(children: [
            Image.file(File(current.path), height: 180, width: double.infinity, fit: BoxFit.cover),
            Positioned(
              right: 8,
              top: 8,
              child: IconButton.filledTonal(onPressed: () => onChanged(null), icon: const Icon(Icons.close)),
            ),
          ]),
        )
      else if (existingLabel != null)
        Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(color: Colors.green.withValues(alpha: .1), borderRadius: BorderRadius.circular(14)),
          child: Row(children: [
            Icon(Icons.check_circle, color: Colors.green.shade700),
            const SizedBox(width: 8),
            Expanded(child: Text(existingLabel!, style: const TextStyle(fontWeight: FontWeight.w600))),
          ]),
        ),
      const SizedBox(height: 8),
      Row(children: [
        Expanded(
          child: FilledButton.tonalIcon(
            onPressed: () => _pick(ImageSource.camera),
            icon: const Icon(Icons.photo_camera_outlined),
            label: Text(current == null ? tr('Take photo') : tr('Retake')),
          ),
        ),
        const SizedBox(width: 8),
        IconButton.outlined(
          onPressed: () => _pick(ImageSource.gallery),
          tooltip: tr('Choose from gallery'),
          icon: Icon(Icons.photo_library_outlined, color: scheme.primary),
        ),
      ]),
    ]);
  }
}
