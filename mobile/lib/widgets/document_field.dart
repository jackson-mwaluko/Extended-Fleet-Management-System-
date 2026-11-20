import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import '../core/i18n.dart';

/// A document (licence, passport, registration card): take a photo with the
/// camera, choose one from the gallery, or pick a PDF / image from Files.
/// Shows a preview (the photo, or a PDF tile with the file name).
class DocumentField extends ConsumerWidget {
  const DocumentField({super.key, required this.label, required this.file, required this.onChanged, this.required = false, this.existingLabel});
  final String label;
  final XFile? file;
  final ValueChanged<XFile?> onChanged;
  final bool required;

  /// Shown when there is no new file but one is already on the server.
  final String? existingLabel;

  static bool isPdf(XFile f) => f.name.toLowerCase().endsWith('.pdf');

  Future<void> _camera(bool gallery) async {
    final picked = await ImagePicker().pickImage(source: gallery ? ImageSource.gallery : ImageSource.camera, imageQuality: 75, maxWidth: 2200);
    if (picked != null) onChanged(picked);
  }

  Future<void> _files() async {
    final picked = await FilePicker.pickFile(type: FileType.custom, allowedExtensions: const ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'heic']);
    if (picked != null) onChanged(picked.xFile);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final current = file;
    Widget preview;
    if (current == null) {
      preview = existingLabel != null
          ? Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(color: Colors.green.withValues(alpha: .1), borderRadius: BorderRadius.circular(14)),
              child: Row(children: [
                Icon(Icons.check_circle, color: Colors.green.shade700),
                const SizedBox(width: 8),
                Expanded(child: Text(existingLabel!, style: const TextStyle(fontWeight: FontWeight.w600))),
              ]),
            )
          : Container(
              padding: const EdgeInsets.symmetric(vertical: 18, horizontal: 14),
              decoration: BoxDecoration(
                color: scheme.primary.withValues(alpha: .05),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: scheme.primary.withValues(alpha: .35), width: 1.4),
              ),
              child: Row(children: [
                Icon(Icons.description_outlined, color: scheme.primary),
                const SizedBox(width: 10),
                Expanded(child: Text(tr('Take a photo, or pick a PDF / image from your files'), style: TextStyle(color: scheme.onSurfaceVariant))),
              ]),
            );
    } else if (isPdf(current)) {
      preview = Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(color: Colors.red.withValues(alpha: .06), borderRadius: BorderRadius.circular(14)),
        child: Row(children: [
          const Icon(Icons.picture_as_pdf_outlined, color: Colors.red, size: 30),
          const SizedBox(width: 10),
          Expanded(child: Text(current.name, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700))),
          IconButton(onPressed: () => onChanged(null), icon: const Icon(Icons.close), tooltip: tr('Remove')),
        ]),
      );
    } else {
      preview = ClipRRect(
        borderRadius: BorderRadius.circular(14),
        child: Stack(children: [
          Image.file(File(current.path), height: 170, width: double.infinity, fit: BoxFit.cover, errorBuilder: (_, _, _) => Container(height: 70, alignment: Alignment.center, child: Text(current.name))),
          Positioned(right: 8, top: 8, child: IconButton.filledTonal(onPressed: () => onChanged(null), icon: const Icon(Icons.close))),
        ]),
      );
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('${tr(label)}${required ? ' *' : ''}', style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 8),
      preview,
      const SizedBox(height: 8),
      Row(children: [
        Expanded(
          child: FilledButton.tonalIcon(
            onPressed: () => _camera(false),
            icon: const Icon(Icons.photo_camera_outlined),
            label: Text(current == null ? tr('Camera') : tr('Retake')),
          ),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: OutlinedButton.icon(
            onPressed: _files,
            icon: const Icon(Icons.attach_file),
            label: Text(tr('Files / PDF')),
          ),
        ),
        const SizedBox(width: 8),
        IconButton.outlined(onPressed: () => _camera(true), tooltip: tr('Choose from gallery'), icon: Icon(Icons.photo_library_outlined, color: scheme.primary)),
      ]),
    ]);
  }
}
