// Documents on the phone, the same as on the web:
//   • AssetCardSection — a truck's or trailer's registration card
//     (GET / PUT /fleet/{vehicles|trailers}/:id/card)
//   • DriverDocsSection — a driver's licence and passport
//     (GET /fleet/drivers/:id/documents, PUT …/documents/:type)
// Each shows the file (open it), Compliance's check, and — for whoever may —
// Upload / Replace with the camera, the gallery or a PDF from Files. Everything
// saved here is in the Compliance register, so Compliance and other TCs see it.
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../widgets/common.dart';
import '../../widgets/document_field.dart';

final _cardProvider = FutureProvider.autoDispose.family<Json, String>((ref, key) async {
  final parts = key.split(':');
  final r = await ref.watch(apiProvider).get('/fleet/${parts[0]}/${parts[1]}/card', cache: false);
  return r is Map ? Map<String, dynamic>.from(r) : <String, dynamic>{};
});
final _driverDocsProvider = FutureProvider.autoDispose.family<Json, String>((ref, driverId) async {
  final r = await ref.watch(apiProvider).get('/fleet/drivers/$driverId/documents', cache: false);
  return r is Map ? Map<String, dynamic>.from(r) : <String, dynamic>{};
});

const _verify = {'VERIFIED': ('Verified by Compliance', Colors.green), 'PENDING': ('Waiting for Compliance', Colors.orange), 'REJECTED': ('Rejected by Compliance', Colors.red)};

/// A truck's or trailer's registration card.
class AssetCardSection extends ConsumerWidget {
  const AssetCardSection({super.key, required this.trailer, required this.id, required this.registration});
  final bool trailer;
  final String id;
  final String registration;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final key = '${trailer ? 'trailers' : 'vehicles'}:$id';
    final value = ref.watch(_cardProvider(key));
    final colour = trailer ? const Color(0xFF7C3AED) : const Color(0xFF0891B2);
    return _Box(
      colour: colour,
      icon: trailer ? Iconsax.truck_fast : Iconsax.truck,
      title: tr(trailer ? 'Trailer registration card' : 'Truck registration card'),
      tag: registration,
      child: value.when(
        loading: () => const Padding(padding: EdgeInsets.all(12), child: LinearProgressIndicator()),
        error: (e, _) => Text(tr('You can see the cards of your own trucks and trailers only.'), style: const TextStyle(fontSize: 13)),
        data: (data) {
          final card = data.obj('card');
          final canEdit = data['canEdit'] == true;
          Future<void> upload() async {
            final saved = await showActionSheet<bool>(context, title: tr(trailer ? 'Trailer registration card' : 'Truck registration card'),
                builder: (_) => _UploadForm(path: '/fleet/${trailer ? 'trailers' : 'vehicles'}/$id/card', numberLabel: tr('Card / registration number'), initialNumber: card?.str('number') ?? registration, hadFile: card?.str('fileUrl') != null, sendFileName: true));
            if (saved == true) ref.invalidate(_cardProvider(key));
          }
          return _DocRow(
            doc: card,
            empty: canEdit ? tr('No card yet. Upload a photo or PDF of it.') : tr('No card yet. Ask its TC or the person who added it.'),
            onUpload: canEdit ? upload : null,
            uploadedBy: card?.str('uploadedBy'),
            when: card?.date('uploadedAt'),
          );
        },
      ),
    );
  }
}

/// A driver's licence and passport.
class DriverDocsSection extends ConsumerWidget {
  const DriverDocsSection({super.key, required this.driverId});
  final String driverId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(_driverDocsProvider(driverId));
    return _Box(
      colour: const Color(0xFF2563EB),
      icon: Iconsax.personalcard,
      title: tr('Licence and passport'),
      child: value.when(
        loading: () => const Padding(padding: EdgeInsets.all(12), child: LinearProgressIndicator()),
        error: (e, _) => Text(tr('You can see the documents of your own drivers only.'), style: const TextStyle(fontSize: 13)),
        data: (data) {
          final canEdit = data['canEdit'] == true;
          final docs = data.list('documents');
          return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            for (final d in docs) ...[
              Text(tr(d.str('type') == 'PASSPORT' ? 'Passport' : 'Driving licence'), style: const TextStyle(fontWeight: FontWeight.w900)),
              const SizedBox(height: 4),
              _DocRow(
                doc: d,
                empty: tr('No scan yet.'),
                onUpload: canEdit
                    ? () async {
                        final type = d.str('type') ?? 'DRIVING_LICENCE';
                        final saved = await showActionSheet<bool>(context, title: tr(type == 'PASSPORT' ? 'Passport' : 'Driving licence'),
                            builder: (_) => _UploadForm(path: '/fleet/drivers/$driverId/documents/$type', numberLabel: tr(type == 'PASSPORT' ? 'Passport number' : 'Licence number'), initialNumber: d.str('number') ?? '', initialExpiry: d.date('expiryDate'), hadFile: d.str('fileUrl') != null, numberRequired: type == 'DRIVING_LICENCE'));
                        if (saved == true) ref.invalidate(_driverDocsProvider(driverId));
                      }
                    : null,
                when: d.date('updatedAt'),
              ),
              const SizedBox(height: 12),
            ],
          ]);
        },
      ),
    );
  }
}

class _Box extends StatelessWidget {
  const _Box({required this.colour, required this.icon, required this.title, required this.child, this.tag});
  final Color colour;
  final IconData icon;
  final String title;
  final String? tag;
  final Widget child;

  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.only(top: 12),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(color: Theme.of(context).colorScheme.surface, borderRadius: BorderRadius.circular(18), border: Border.all(color: Theme.of(context).colorScheme.outlineVariant)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Container(width: 38, height: 38, decoration: BoxDecoration(color: colour, borderRadius: BorderRadius.circular(11)), child: Icon(icon, color: Colors.white, size: 20)),
            const SizedBox(width: 10),
            Expanded(child: Text(title, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15.5))),
            if (tag != null) Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3), decoration: BoxDecoration(color: colour.withValues(alpha: .1), borderRadius: BorderRadius.circular(7)), child: Text(tag!, style: TextStyle(color: colour, fontWeight: FontWeight.w800, fontSize: 12))),
          ]),
          const SizedBox(height: 12),
          child,
        ]),
      );
}

class _DocRow extends ConsumerWidget {
  const _DocRow({required this.doc, required this.empty, required this.onUpload, this.uploadedBy, this.when});
  final Json? doc;
  final String empty;
  final VoidCallback? onUpload;
  final String? uploadedBy;
  final DateTime? when;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final api = ref.read(apiProvider);
    final url = api.absoluteUrl(doc?.str('fileUrl'));
    final v = _verify[doc?.str('verificationStatus')];
    final expiry = doc?.date('expiryDate');
    final expired = expiry != null && expiry.isBefore(DateTime.now());
    final pdf = '${doc?.str('fileName') ?? ''} ${doc?.str('mimeType') ?? ''} ${doc?.str('fileUrl') ?? ''}'.toLowerCase().contains('pdf');
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (url == null)
        InkWell(
          onTap: onUpload,
          borderRadius: BorderRadius.circular(12),
          child: Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(borderRadius: BorderRadius.circular(12), border: Border.all(color: Theme.of(context).colorScheme.primary.withValues(alpha: .35), width: 1.3)),
            child: Row(children: [
              Icon(Iconsax.document_upload, color: Theme.of(context).colorScheme.primary),
              const SizedBox(width: 10),
              Expanded(child: Text(empty, style: const TextStyle(fontWeight: FontWeight.w600))),
            ]),
          ),
        )
      else
        Row(children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(10),
            child: SizedBox(
              width: 70,
              height: 54,
              child: pdf ? Container(color: Colors.red.withValues(alpha: .08), child: const Icon(Icons.picture_as_pdf_outlined, color: Colors.red)) : Image.network(url, fit: BoxFit.cover, errorBuilder: (_, _, _) => const Icon(Iconsax.document)),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(doc?.str('number') ?? tr('No number'), style: const TextStyle(fontWeight: FontWeight.w800)),
              if (expiry != null) Text('${tr('Expiry')}: ${fmtDateTime(expiry, lang: tr.lang).split(',').first}', style: TextStyle(fontSize: 12, color: expired ? Colors.red : null, fontWeight: expired ? FontWeight.w800 : null)),
              if (v != null) Text(tr(v.$1), style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: v.$2)),
              if (uploadedBy != null || when != null) Text([if (when != null) fmtDateTime(when, lang: tr.lang).split(',').first, if (uploadedBy != null) uploadedBy].join(' · '), style: TextStyle(fontSize: 11.5, color: Theme.of(context).colorScheme.onSurfaceVariant)),
            ]),
          ),
        ]),
      const SizedBox(height: 8),
      Row(children: [
        if (url != null)
          Expanded(child: OutlinedButton.icon(onPressed: () => launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication), icon: const Icon(Iconsax.eye, size: 18), label: Text(tr('Open')))),
        if (url != null && onUpload != null) const SizedBox(width: 8),
        if (onUpload != null)
          Expanded(child: FilledButton.tonalIcon(onPressed: onUpload, icon: const Icon(Iconsax.document_upload, size: 18), label: Text(url == null ? tr('Upload') : tr('Replace')))),
      ]),
    ]);
  }
}

/// Number, expiry and a photo or PDF; saved with PUT [path].
class _UploadForm extends ConsumerStatefulWidget {
  const _UploadForm({required this.path, required this.numberLabel, this.initialNumber = '', this.initialExpiry, this.hadFile = false, this.numberRequired = false, this.sendFileName = false});
  final String path;
  final String numberLabel;
  final String initialNumber;
  final DateTime? initialExpiry;
  final bool hadFile;
  final bool numberRequired;
  final bool sendFileName;

  @override
  ConsumerState<_UploadForm> createState() => _UploadFormState();
}

class _UploadFormState extends ConsumerState<_UploadForm> {
  late final _number = TextEditingController(text: widget.initialNumber);
  late DateTime? _expiry = widget.initialExpiry;
  XFile? _file;
  bool _busy = false;

  @override
  void dispose() {
    _number.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    if (widget.numberRequired && _number.text.trim().isEmpty) {
      showMessage(context, tr('Type the number'), error: true);
      return;
    }
    if (_file == null && !widget.hadFile && _number.text.trim().isEmpty) {
      showMessage(context, tr('Add a photo or PDF'), error: true);
      return;
    }
    setState(() => _busy = true);
    try {
      final api = ref.read(apiProvider);
      Map<String, dynamic>? up;
      if (_file != null) up = await api.upload(_file!);
      await api.put(widget.path, {
        'number': _number.text.trim(),
        'expiryDate': _expiry?.toIso8601String().substring(0, 10),
        if (up != null) 'fileUrl': up['url'],
        if (up != null) 'fileKey': up['key'],
        if (up != null && widget.sendFileName) 'fileName': up['fileName'] ?? _file!.name,
      });
      if (!mounted) return;
      showMessage(context, tr('Saved. Compliance will check it.'));
      Navigator.pop(context, true);
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      DocumentField(label: 'Photo or PDF', file: _file, onChanged: (f) => setState(() => _file = f), existingLabel: widget.hadFile ? tr('No new file: the current one stays') : null),
      const SizedBox(height: 12),
      TextField(controller: _number, decoration: InputDecoration(labelText: widget.numberRequired ? '${widget.numberLabel} *' : widget.numberLabel)),
      const SizedBox(height: 10),
      OutlinedButton.icon(
        onPressed: () async {
          final d = await showDatePicker(context: context, firstDate: DateTime(2000), lastDate: DateTime(2100), initialDate: _expiry ?? DateTime.now().add(const Duration(days: 365)));
          if (d != null) setState(() => _expiry = d);
        },
        icon: const Icon(Iconsax.calendar_1),
        label: Text(_expiry == null ? tr('Expiry date (if any)') : '${tr('Expiry')}: ${fmtDateTime(_expiry, lang: tr.lang).split(',').first}'),
      ),
      const SizedBox(height: 14),
      FilledButton.icon(
        onPressed: _busy ? null : _save,
        icon: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.tick_circle),
        label: Text(_busy ? tr('Saving…') : tr('Save')),
      ),
    ]);
  }
}
