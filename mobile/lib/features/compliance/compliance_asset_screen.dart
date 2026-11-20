import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/contact_actions.dart';
import '../../widgets/ui.dart';
import '../../widgets/document_field.dart';
import '../ops/fleet_documents.dart';
import '../ops/edit_details.dart';
import 'compliance_data.dart';

Future<void> openComplianceAsset(BuildContext context, String ownerType, String id) =>
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => ComplianceAssetScreen(ownerType: ownerType, id: id)));

/// One truck, trailer or driver: every required document with its expiry,
/// verification and evidence, and (for Compliance) verify / renew / add.
class ComplianceAssetScreen extends ConsumerWidget {
  const ComplianceAssetScreen({super.key, required this.ownerType, required this.id});
  final String ownerType;
  final String id;

  String get _key => '$ownerType:$id';

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final manage = canManageCompliance(session);
    final value = ref.watch(complianceAssetProvider(_key));

    Future<void> changed() async {
      ref.invalidate(complianceAssetProvider(_key));
      ref.invalidate(complianceDashboardProvider);
      ref.invalidate(myComplianceProvider);
    }

    return Scaffold(
      appBar: AppBar(title: Text(tr(switch (ownerType) { 'TRAILER' => 'Trailer compliance', 'DRIVER' => 'Driver compliance', _ => 'Truck compliance' })), actions: [
        // Compliance corrects the details too (make, model, chassis, phone…).
        if (canEditDetails(session, ownerType))
          IconButton(
            tooltip: tr('Edit details'),
            icon: const Icon(Iconsax.edit_2),
            onPressed: () async {
              if (await openEditDetails(context, ref, ownerType: ownerType, id: id)) await changed();
            },
          ),
      ]),
      body: AsyncBody<Json>(
        value: value,
        skeletonHeader: false,
        onRefresh: () => ref.refresh(complianceAssetProvider(_key).future).then((_) {}),
        builder: (data) {
          final asset = data.obj('asset') ?? const {};
          final items = data.list('items');
          final history = data.list('history').where((d) => d['isCurrent'] != true).toList();
          final percent = data.number('compliancePercent') ?? 0;
          final status = assetDisplayStatus(data);
          final isDriver = ownerType == 'DRIVER';
          final phone = asset.str('phone') ?? data.str('phone');
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            HeroHeader(
              subtitle: isDriver
                  ? [data.str('registrationNumber'), data.str('coordinatorName') == null ? null : 'TC ${data.str('coordinatorName')}'].whereType<String>().join(' · ')
                  : [asset.str('make'), asset.str('model'), asset.str('companyName')].whereType<String>().where((s) => s.isNotEmpty).join(' · '),
              title: isDriver ? (data.str('name') ?? asset.str('name') ?? tr('Driver')) : PlateChip.format(asset.str('registrationNumber') ?? '—'),
              trailing: _Gauge(percent: percent, color: complianceColor(context, status)),
              bottom: Wrap(spacing: 8, runSpacing: 8, children: [
                HeroStat(icon: Iconsax.shield_tick, text: tr.code(status)),
                if (data.date('nextExpiryDate') != null)
                  HeroStat(icon: Iconsax.timer_1, text: '${tr('Next expiry')} ${fmtDateTime(data.date('nextExpiryDate'), lang: tr.lang).split(',').first}'),
                if (blockingCountOf(data) > 0) HeroStat(icon: Iconsax.lock, text: '${blockingCountOf(data)} ${tr('blocking dispatch')}'),
                if (!isDriver && asset.str('chassisNumber') != null) HeroStat(icon: Iconsax.barcode, text: asset.str('chassisNumber')!),
              ]),
            ),
            if (isDriver && phone != null) ...[
              const SizedBox(height: 10),
              TileCard(
                icon: Iconsax.call,
                title: phone,
                subtitle: tr('Driver phone'),
                trailing: ContactButtons(name: data.str('name') ?? '', phone: phone, role: tr('Driver')),
              ),
            ],
            if (!isDriver && asset.str('complianceRemarks') != null) ...[
              const SizedBox(height: 10),
              AlertStrip(message: asset.str('complianceRemarks')!, tone: AlertTone.info),
            ],
            if (isDriver) DriverDocsSection(driverId: id) else AssetCardSection(trailer: ownerType == 'TRAILER', id: id, registration: asset.str('registrationNumber') ?? ''),
            const SizedBox(height: 8),
            SectionHeader(tr('Documents'), count: items.length),
            if (items.isEmpty) EmptyView(title: tr('No requirements set for this asset'), icon: Iconsax.document_text),
            for (final item in items)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: _RequirementCard(item: item, manage: manage, ownerType: ownerType, ownerId: id, onChanged: changed).animateIn(i++),
              ),
            if (history.isNotEmpty) ...[
              SectionHeader(tr('Previous records'), count: history.length),
              SectionCard(
                child: Column(children: [
                  for (final d in history.take(30))
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Iconsax.archive_1, size: 20),
                      title: Text(tr.code(d.str('typeCode') ?? d.str('kind')), style: const TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: Text([
                        d.str('number'),
                        if (d.date('expiryDate') != null) '${tr('Expiry')} ${fmtDateTime(d.date('expiryDate'), lang: tr.lang).split(',').first}',
                        tr.code(d.str('verificationStatus')),
                      ].whereType<String>().join(' · ')),
                      trailing: _fileButton(ref, d),
                    ),
                ]),
              ),
            ],
          ]);
        },
      ),
    );
  }
}

Widget? _fileButton(WidgetRef ref, Json? doc) {
  final url = ref.read(apiProvider).absoluteUrl(doc?.str('fileUrl'));
  if (url == null) return null;
  return IconButton(
    tooltip: ref.read(trProvider)('Open evidence'),
    onPressed: () => launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication),
    icon: const Icon(Iconsax.document_download, size: 20),
  );
}

class _Gauge extends StatelessWidget {
  const _Gauge({required this.percent, required this.color});
  final num percent;
  final Color color;

  @override
  Widget build(BuildContext context) => SizedBox(
        width: 58,
        height: 58,
        child: TweenAnimationBuilder<double>(
          tween: Tween(begin: 0, end: (percent / 100).clamp(0, 1).toDouble()),
          duration: const Duration(milliseconds: 900),
          curve: Curves.easeOutCubic,
          builder: (_, v, _) => Stack(alignment: Alignment.center, children: [
            SizedBox.expand(child: CircularProgressIndicator(value: v, strokeWidth: 6, color: color, backgroundColor: Colors.white.withValues(alpha: .18))),
            Text('${(v * 100).round()}%', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 14)),
          ]),
        ),
      );
}

class _RequirementCard extends ConsumerWidget {
  const _RequirementCard({required this.item, required this.manage, required this.ownerType, required this.ownerId, required this.onChanged});
  final Json item;
  final bool manage;
  final String ownerType;
  final String ownerId;
  final Future<void> Function() onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final doc = item.obj('document');
    final status = itemDisplayStatus(item);
    final color = complianceColor(context, status);
    final warning = expiryWarningText(item, tr.call);
    final expiry = doc?.date('expiryDate');
    final inRegister = isRegisterDocument(doc);
    final verification = item.str('verificationStatus');
    final api = ref.read(apiProvider);

    Future<void> run(Future<void> Function() action, String done) async {
      try {
        await action();
        if (context.mounted) showMessage(context, done);
        await onChanged();
      } catch (e) {
        if (context.mounted) showMessage(context, e.toString(), error: true);
      }
    }

    final actions = <Widget>[
      if (manage && inRegister && verification != 'VERIFIED')
        FilledButton.tonalIcon(
          onPressed: () async {
            final ok = await _verifySheet(context, ref, approve: true);
            if (ok != null) await run(() => verifyComplianceDocument(api, doc!.str('id')!, approve: true, comment: ok), tr('Document verified'));
          },
          icon: const Icon(Iconsax.tick_circle, size: 18),
          label: Text(tr('Verify')),
        ),
      if (manage && inRegister && verification != 'REJECTED')
        OutlinedButton.icon(
          onPressed: () async {
            final reason = await _verifySheet(context, ref, approve: false);
            if (reason != null) await run(() => verifyComplianceDocument(api, doc!.str('id')!, approve: false, comment: reason), tr('Document rejected'));
          },
          icon: const Icon(Iconsax.close_circle, size: 18),
          label: Text(tr('Reject')),
        ),
      if (manage)
        FilledButton.icon(
          onPressed: () async {
            final saved = await showComplianceDocumentSheet(context, ref,
                ownerType: ownerType, ownerId: ownerId, typeCode: item.str('typeCode') ?? item.str('kind') ?? '', label: item.str('label') ?? '', renew: inRegister ? doc : null);
            if (saved == true) await onChanged();
          },
          icon: Icon(doc == null ? Iconsax.add : Iconsax.refresh, size: 18),
          label: Text(doc == null ? tr('Add record') : inRegister ? tr('Renew') : tr('Add record')),
        ),
      if (manage && inRegister)
        IconButton(
          tooltip: tr('Remove from register'),
          onPressed: () async {
            final reason = await askText(context, title: tr('Why remove this record?'), confirm: tr('Remove'));
            if (reason != null && reason.trim().isNotEmpty) await run(() => archiveComplianceDocument(api, doc!.str('id')!, reason.trim()), tr('Record removed'));
          },
          icon: const Icon(Iconsax.trash, size: 20),
        ),
    ];

    return Container(
      padding: const EdgeInsets.all(14),
      decoration: cardDecoration(context, tint: color, borderColor: color.withValues(alpha: .25)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(item.str('label') ?? tr.code(item.str('typeCode')), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
              const SizedBox(height: 2),
              Text(
                [
                  doc?.str('number'),
                  if (expiry != null) '${tr('Expiry')} ${fmtDateTime(expiry, lang: tr.lang).split(',').first}',
                  if (doc == null) tr(item.flag('required') ? 'No record yet' : 'Optional'),
                ].whereType<String>().join(' · '),
                style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant, fontSize: 13),
              ),
            ]),
          ),
          ?_fileButton(ref, doc),
          StatusChip(status),
        ]),
        const SizedBox(height: 8),
        Wrap(spacing: 6, runSpacing: 6, children: [
          if (daysLeftText(item.number('daysLeft'), tr.call) case final days?) Tag(days, color: color, icon: Iconsax.timer_1),
          if (verification != null) Tag(tr.code(verification), color: complianceColor(context, verification), icon: Iconsax.verify),
          if (blocksDispatch(item)) Tag(tr('Blocks dispatch'), color: Accents.slate, icon: Iconsax.lock),
          if (warning != null) Tag(warning, color: Accents.amber, icon: Iconsax.info_circle),
          if (!inRegister && doc != null) Tag(tr('From HR profile'), color: Accents.slate, icon: Iconsax.personalcard),
        ]),
        if (doc?.str('verificationComment') != null) ...[
          const SizedBox(height: 8),
          Text('“${doc!.str('verificationComment')}”', style: TextStyle(fontStyle: FontStyle.italic, color: Theme.of(context).colorScheme.onSurfaceVariant)),
        ],
        if (actions.isNotEmpty) ...[
          const SizedBox(height: 10),
          Wrap(spacing: 8, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: actions),
        ],
      ]),
    );
  }
}

/// Verify (optional comment) or reject (reason required). Returns the
/// comment, or null when cancelled.
Future<String?> _verifySheet(BuildContext context, WidgetRef ref, {required bool approve}) async {
  final tr = ref.read(trProvider);
  final controller = TextEditingController();
  final result = await showActionSheet<String>(
    context,
    title: approve ? tr('Verify document') : tr('Reject document'),
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setState) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(approve ? tr('Confirm you have checked the original document.') : tr('Say what is wrong so it can be fixed.')),
        const SizedBox(height: 12),
        TextField(
          controller: controller,
          maxLines: 3,
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(labelText: approve ? tr('Comment (optional)') : tr('Reason *')),
        ),
        const SizedBox(height: 16),
        GradientButton(
          label: approve ? tr('Verify') : tr('Reject'),
          colors: approve ? const [Accents.green] : const [Accents.red],
          onPressed: !approve && controller.text.trim().isEmpty ? null : () => Navigator.of(ctx).pop(controller.text.trim()),
        ),
      ]),
    ),
  );
  controller.dispose();
  return result;
}

/// Add a new record or renew [renew]. Returns true when saved.
Future<bool?> showComplianceDocumentSheet(
  BuildContext context,
  WidgetRef ref, {
  required String ownerType,
  required String ownerId,
  required String typeCode,
  required String label,
  Json? renew,
}) {
  final tr = ref.read(trProvider);
  return showActionSheet<bool>(
    context,
    title: '${renew == null ? tr('Add record') : tr('Renew')} · $label',
    builder: (_) => _DocumentForm(ownerType: ownerType, ownerId: ownerId, typeCode: typeCode, renew: renew),
  );
}

class _DocumentForm extends ConsumerStatefulWidget {
  const _DocumentForm({required this.ownerType, required this.ownerId, required this.typeCode, this.renew});
  final String ownerType;
  final String ownerId;
  final String typeCode;
  final Json? renew;

  @override
  ConsumerState<_DocumentForm> createState() => _DocumentFormState();
}

class _DocumentFormState extends ConsumerState<_DocumentForm> {
  late final _number = TextEditingController(text: widget.renew?.str('number'));
  final _remarks = TextEditingController();
  DateTime? _issue = DateTime.now();
  DateTime? _expiry;
  bool _verified = true;
  XFile? _photo;
  bool _busy = false;

  @override
  void dispose() {
    _number.dispose();
    _remarks.dispose();
    super.dispose();
  }

  Future<void> _pickDate(bool expiry) async {
    final now = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: (expiry ? _expiry : _issue) ?? (expiry ? now.add(const Duration(days: 365)) : now),
      firstDate: DateTime(now.year - 20),
      lastDate: DateTime(now.year + 20),
    );
    if (picked != null) setState(() => expiry ? _expiry = picked : _issue = picked);
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    if (_expiry == null) {
      showMessage(context, tr('Choose the expiry date'), error: true);
      return;
    }
    setState(() => _busy = true);
    try {
      await saveComplianceDocument(
        ref.read(apiProvider),
        ownerType: widget.ownerType,
        ownerId: widget.ownerId,
        typeCode: widget.typeCode,
        renewId: widget.renew?.str('id'),
        number: _number.text,
        issueDate: _issue,
        expiryDate: _expiry,
        remarks: _remarks.text.trim().isEmpty ? null : _remarks.text.trim(),
        verified: _verified,
        evidence: _photo,
      );
      if (!mounted) return;
      showMessage(context, tr('Compliance record saved'));
      Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    String show(DateTime? d) => d == null ? tr('Choose date') : fmtDateTime(d, lang: tr.lang).split(',').first;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      TextField(controller: _number, decoration: InputDecoration(labelText: tr('Document / policy number'))),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(child: _DateBox(label: tr('Issue date'), value: show(_issue), onTap: () => _pickDate(false))),
        const SizedBox(width: 10),
        Expanded(child: _DateBox(label: '${tr('Expiry date')} *', value: show(_expiry), onTap: () => _pickDate(true), highlight: _expiry == null)),
      ]),
      const SizedBox(height: 12),
      DocumentField(label: 'Evidence (photo or PDF of the document)', file: _photo, onChanged: (f) => setState(() => _photo = f)),
      const SizedBox(height: 12),
      TextField(controller: _remarks, maxLines: 2, decoration: InputDecoration(labelText: tr('Remarks (optional)'))),
      SwitchListTile(
        contentPadding: EdgeInsets.zero,
        value: _verified,
        onChanged: (v) => setState(() => _verified = v),
        title: Text(tr('I checked the original — mark verified')),
      ),
      const SizedBox(height: 8),
      GradientButton(label: _busy ? tr('Saving…') : tr('Save'), onPressed: _busy ? null : _save),
    ]);
  }
}

class _DateBox extends StatelessWidget {
  const _DateBox({required this.label, required this.value, required this.onTap, this.highlight = false});
  final String label;
  final String value;
  final VoidCallback onTap;
  final bool highlight;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(14),
      child: InputDecorator(
        decoration: InputDecoration(
          labelText: label,
          suffixIcon: const Icon(Iconsax.calendar_1, size: 18),
          enabledBorder: highlight ? OutlineInputBorder(borderSide: BorderSide(color: scheme.error)) : null,
        ),
        child: Text(value, style: const TextStyle(fontWeight: FontWeight.w700)),
      ),
    );
  }
}
