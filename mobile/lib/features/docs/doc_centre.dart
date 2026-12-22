import 'dart:convert';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:printing/printing.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import 'e_office.dart';

/// E-Office on the phone: documents waiting for my signature or
/// stamp, sign / stamp / return / reject with my PIN or app password, open
/// the PDF, and draw my signature. Tasks, appointments and sending a document
/// for signing (boxes laid out by the server) are in e_office.dart; placing
/// boxes exactly is done on the web.

const docBoxes = ['awaiting', 'circulated', 'submitted', 'completed'];
const docBoxLabels = {'awaiting': 'Needs me', 'circulated': 'Circulated to me', 'submitted': 'Sent by me', 'completed': 'Completed'};
const docActionLabels = {'SIGN': 'Sign', 'STAMP': 'Stamp', 'SIGN_AND_STAMP': 'Sign and stamp'};
const docNeeded = {'SIGN': 'Your signature is needed', 'STAMP': 'Your stamp is needed', 'SIGN_AND_STAMP': 'Your signature and stamp are needed'};

bool docSigns(String? a) => a == 'SIGN' || a == 'SIGN_AND_STAMP';
bool docStamps(String? a) => a == 'STAMP' || a == 'SIGN_AND_STAMP';

extension DocCentreAccess on Session {
  /// E-Office module is switched on for the company (Settings).
  bool get documentsOn => moduleOn('documents');
}

/// What is waiting for me in E-Office: to sign or stamp, and circulated to me.
final docCountsProvider = FutureProvider.autoDispose<({int sign, int stamp, int circulated})>((ref) async {
  ref.watch(actingCompanyProvider);
  final api = ref.watch(apiProvider);
  final dash = asJson(await api.get('/doc-centre/dashboard', cache: false)).obj('counts') ?? const <String, dynamic>{};
  var circulated = 0;
  try {
    circulated = (asJson(await api.get('/doc-centre/correspondence/options', cache: false)).obj('counts')?.number('routed') ?? 0).toInt();
  } catch (_) {}
  return (sign: (dash.number('awaiting') ?? 0).toInt(), stamp: (dash.number('stamping') ?? 0).toInt(), circulated: circulated);
});

/// The way into E-Office from a home or Me tab; nothing when the module is off.
/// hideWhenEmpty: only when something is waiting (for busy home screens).
class DocCentreCard extends ConsumerWidget {
  const DocCentreCard({super.key, this.hideWhenEmpty = false});
  final bool hideWhenEmpty;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    ref.watch(sessionRevisionProvider);
    if (!ref.watch(sessionProvider).documentsOn) return const SizedBox.shrink();
    final tr = ref.watch(trProvider);
    final counts = ref.watch(docCountsProvider).value;
    final waiting = (counts?.sign ?? 0) + (counts?.circulated ?? 0);
    if (hideWhenEmpty && waiting == 0) return const SizedBox.shrink();
    final parts = [
      if ((counts?.sign ?? 0) > 0) '${counts!.sign} ${tr('to sign')}',
      if ((counts?.circulated ?? 0) > 0) '${counts!.circulated} ${tr('circulated to you')}',
    ];
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: TileCard(
        icon: Iconsax.edit_2,
        iconColor: Accents.blue,
        title: tr('E-Office'),
        subtitle: parts.isEmpty ? tr('Nothing waiting for you') : parts.join(' · '),
        trailing: waiting > 0 ? Tag('$waiting', color: Accents.amber) : const Icon(Iconsax.arrow_right_3, size: 18),
        onTap: () async {
          await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const DocCentreScreen()));
          ref.invalidate(docCountsProvider);
        },
      ),
    );
  }
}

/// A E-Office status as people say it (pure).
String docStatusLabel(String? s) => const {
      'DRAFT': 'Draft',
      'AWAITING_SIGNATURE': 'Awaiting signature',
      'PARTIALLY_SIGNED': 'Partially signed',
      'AWAITING_STAMP': 'Awaiting stamp',
      'RETURNED': 'Returned',
      'REJECTED': 'Rejected',
      'COMPLETED': 'Completed',
      'CANCELLED': 'Cancelled',
    }[s] ??
    prettyCode(s ?? '');

Color docStatusColor(String? s) => switch (s) {
      'COMPLETED' => Accents.green,
      'RETURNED' || 'REJECTED' => Accents.red,
      'AWAITING_SIGNATURE' || 'AWAITING_STAMP' => Accents.amber,
      'PARTIALLY_SIGNED' => Accents.blue,
      _ => Colors.grey,
    };

final docListProvider = FutureProvider.autoDispose.family<Json, String>((ref, box) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/doc-centre/documents', query: {'box': box, 'pageSize': 50}, cache: false));
});
final docDetailProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  return asJson(await ref.watch(apiProvider).get('/doc-centre/documents/$id', cache: false));
});
final docOptionsProvider = FutureProvider.autoDispose<Json>((ref) async {
  return asJson(await ref.watch(apiProvider).get('/doc-centre/options', cache: false));
});

class DocCentreScreen extends ConsumerStatefulWidget {
  const DocCentreScreen({super.key});
  @override
  ConsumerState<DocCentreScreen> createState() => _DocCentreScreenState();
}

class _DocCentreScreenState extends ConsumerState<DocCentreScreen> {
  String box = 'awaiting';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(docListProvider(box == 'circulated' ? 'awaiting' : box));
    final options = ref.watch(docOptionsProvider).value;
    return Scaffold(
      appBar: AppBar(title: Text(tr('E-Office')), actions: [
        IconButton(
          tooltip: tr('My signature'),
          icon: const Icon(Iconsax.edit_2),
          onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const MySignatureScreen())),
        ),
      ]),
      body: Column(children: [
        const OfficeShortcuts(),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
          child: ChoicePills<String>(options: docBoxes, value: box, label: (b) => tr(docBoxLabels[b]!), onChanged: (b) => setState(() => box = b)),
        ),
        if (options != null && options['hasSignature'] != true)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
            child: AlertStrip(
              icon: Iconsax.edit_2,
              message: tr('Set up your signature once, so you can sign documents sent to you.'),
              action: TextButton(
                onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const MySignatureScreen())),
                child: Text(tr('Set up')),
              ),
            ),
          ),
        if (box == 'circulated') const Expanded(child: CirculatedList()) else Expanded(
          child: AsyncBody<Json>(
            value: value,
            onRefresh: () async => ref.invalidate(docListProvider(box)),
            builder: (data) {
              final rows = data.list('rows');
              if (rows.isEmpty) return ListView(children: [EmptyView(title: tr('Nothing here.'), icon: Iconsax.document)]);
              return ListView.separated(
                padding: const EdgeInsets.all(16),
                itemCount: rows.length,
                separatorBuilder: (_, _) => const SizedBox(height: 10),
                itemBuilder: (_, i) => DocRow(row: rows[i]),
              );
            },
          ),
        ),
      ]),
    );
  }
}

class DocRow extends ConsumerWidget {
  const DocRow({super.key, required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final status = row.str('status');
    final waiting = [for (final e in (row['waitingOn'] as List? ?? const [])) '$e'].join(', ');
    return TileCard(
      title: row.str('title') ?? '',
      subtitle: [
        row.str('number'),
        '${tr('From')} ${row.str('requester') ?? ''}',
        '${row.number('signed') ?? 0}/${row.number('signers') ?? 0} ${tr('done')}',
        if (waiting.isNotEmpty) '${tr('Waiting on')} $waiting',
      ].whereType<String>().join(' · '),
      icon: Iconsax.document_text,
      iconColor: docStatusColor(status),
      trailing: row['myTurn'] == true
          ? Tag('${tr(docActionLabels[row.str('myAction')] ?? 'Sign')}${row.str('myTurnFor') != null ? ' · ${tr('for')} ${row.str('myTurnFor')}' : ''}', color: Accents.amber)
          : Tag(tr(docStatusLabel(status)), color: docStatusColor(status)),
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => DocumentScreen(id: row.str('id')!))),
    );
  }
}

class DocumentScreen extends ConsumerWidget {
  const DocumentScreen({super.key, required this.id});
  final String id;

  Future<void> _open(BuildContext context, WidgetRef ref, Json doc) async {
    final tr = ref.read(trProvider);
    final completed = doc.str('status') == 'COMPLETED';
    try {
      final bytes = await ref.read(apiProvider).getBytes('/doc-centre/documents/$id/file', query: {'version': completed ? 'final' : 'working'});
      await Printing.layoutPdf(name: '${doc.str('number') ?? 'document'}${completed ? '-signed' : ''}.pdf', onLayout: (_) async => bytes);
    } catch (e) {
      if (context.mounted) showMessage(context, e is ApiException ? e.message : tr('The document could not be opened.'), error: true);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(docDetailProvider(id));
    return Scaffold(
      appBar: AppBar(title: Text(value.value?.str('number') ?? tr('Document'))),
      body: AsyncBody<Json>(
        value: value,
        onRefresh: () async => ref.invalidate(docDetailProvider(id)),
        builder: (doc) {
          final me = doc.obj('me') ?? const <String, dynamic>{};
          final step = me.obj('step');
          final status = doc.str('status');
          return ListView(padding: const EdgeInsets.all(16), children: [
            Text(doc.str('title') ?? '', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900)),
            const SizedBox(height: 6),
            Wrap(spacing: 6, runSpacing: 6, children: [
              Tag(tr(docStatusLabel(status)), color: docStatusColor(status)),
              Tag(tr(prettyCode(doc.str('category') ?? 'OTHER')), color: Accents.violet),
              if (doc['overdue'] == true) Tag(tr('Overdue'), color: Accents.red),
              if (doc['confidential'] == true) Tag(tr('Confidential'), color: Colors.grey),
            ]),
            const SizedBox(height: 8),
            Text('${tr('From')} ${doc.str('requester') ?? ''}${doc.str('deadline') != null ? ' · ${tr('Due')} ${fmtDateTime(doc.date('deadline'))}' : ''}',
                style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
            if (step != null) ...[
              const SizedBox(height: 14),
              SectionCard(
                color: Accents.amber.withValues(alpha: .12),
                title: '${tr(docNeeded[step.str('action')] ?? 'Your signature is needed')}${step.str('onBehalfOf') != null ? ' (${tr('for')} ${step.str('onBehalfOf')})' : ''}',
                icon: Iconsax.edit_2,
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  if (doc.str('instructions') != null) ...[Text(doc.str('instructions')!), const SizedBox(height: 10)],
                  FilledButton.icon(
                    icon: const Icon(Iconsax.edit_2),
                    label: Text(tr(docActionLabels[step.str('action')] ?? 'Sign')),
                    onPressed: () => showSignSheet(context, ref, doc),
                  ),
                  const SizedBox(height: 8),
                  Row(children: [
                    Expanded(child: OutlinedButton(onPressed: () => showDecisionSheet(context, ref, doc, 'RETURN'), child: Text(tr('Return')))),
                    const SizedBox(width: 8),
                    Expanded(child: OutlinedButton(onPressed: () => showDecisionSheet(context, ref, doc, 'REJECT'), child: Text(tr('Reject')))),
                  ]),
                ]),
              ),
            ],
            const SizedBox(height: 14),
            OutlinedButton.icon(
              icon: const Icon(Iconsax.document_text),
              label: Text(status == 'COMPLETED' ? tr('Open the signed PDF') : tr('Open the document')),
              onPressed: () => _open(context, ref, doc),
            ),
            if (status == 'COMPLETED' && doc.str('verifyCode') != null) ...[
              const SizedBox(height: 10),
              AlertStrip(icon: Iconsax.verify, tone: AlertTone.success, message: '${tr('Signed and sealed')}. ${tr('Verification code')}: ${doc.str('verifyCode')}'),
            ],
            const SizedBox(height: 14),
            SectionCard(
              title: tr('Signers'),
              icon: Iconsax.people,
              child: Column(children: [
                for (final s in doc.list('steps'))
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: CircleAvatar(radius: 14, child: Text('${s.number('order') ?? ''}', style: const TextStyle(fontSize: 12))),
                    title: Text(s.str('signer') ?? '', style: const TextStyle(fontWeight: FontWeight.w700)),
                    subtitle: Text([
                      tr(docActionLabels[s.str('action')] ?? ''),
                      if (s.str('designation') != null) s.str('designation'),
                      if (s.str('actedAt') != null) fmtDateTime(s.date('actedAt')),
                      if (s.str('comment') != null) '“${s.str('comment')}”',
                    ].whereType<String>().join(' · ')),
                    trailing: Tag(tr(_stepLabel(s.str('status'))), color: _stepColor(s.str('status'))),
                  ),
              ]),
            ),
          ]);
        },
      ),
    );
  }
}

String _stepLabel(String? s) => const {'WAITING': 'Waiting', 'PENDING': 'Their turn', 'DONE': 'Done', 'RETURNED': 'Returned', 'REJECTED': 'Rejected'}[s] ?? (s ?? '');
Color _stepColor(String? s) => switch (s) { 'DONE' => Accents.green, 'PENDING' => Accents.amber, 'RETURNED' || 'REJECTED' => Accents.red, _ => Colors.grey };

/// PIN or app password, written into [into] as {'pin': …} or {'password': …}.
class IdentityInput extends ConsumerStatefulWidget {
  const IdentityInput({super.key, required this.hasPin, required this.into});
  final bool hasPin;
  final Map<String, String> into;
  @override
  ConsumerState<IdentityInput> createState() => _IdentityInputState();
}

class _IdentityInputState extends ConsumerState<IdentityInput> {
  late bool pin = widget.hasPin;

  @override
  void didUpdateWidget(IdentityInput old) {
    super.didUpdateWidget(old);
    // Whether there is a PIN can arrive after the first build.
    if (old.hasPin != widget.hasPin) setState(() { pin = widget.hasPin; widget.into.clear(); });
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (widget.hasPin)
        ChoicePills<bool>(options: const [true, false], value: pin, label: (p) => p ? tr('PIN') : tr('App password'), onChanged: (p) => setState(() { pin = p; widget.into.clear(); })),
      const SizedBox(height: 8),
      TextField(
        key: ValueKey(pin),
        obscureText: true,
        keyboardType: pin ? TextInputType.number : TextInputType.visiblePassword,
        maxLength: pin ? 6 : null,
        decoration: InputDecoration(labelText: pin ? tr('Your PIN') : tr('Your app password'), counterText: ''),
        onChanged: (v) { widget.into..clear()..[pin ? 'pin' : 'password'] = v; },
      ),
    ]);
  }
}

Future<void> showSignSheet(BuildContext context, WidgetRef ref, Json doc) async {
  final tr = ref.read(trProvider);
  final me = doc.obj('me') ?? const <String, dynamic>{};
  final step = me.obj('step') ?? const <String, dynamic>{};
  final action = step.str('action');
  final stamps = me.list('stamps');
  final options = await ref.read(docOptionsProvider.future).catchError((_) => <String, dynamic>{});
  if (!context.mounted) return;
  if (docSigns(action) && me['hasSignature'] != true) {
    showMessage(context, tr('Set up your signature first.'), error: true);
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const MySignatureScreen()));
    ref.invalidate(docDetailProvider(doc.str('id')!));
    return;
  }
  if (docStamps(action) && stamps.isEmpty) {
    showMessage(context, tr('You are not allowed to use any of this company\'s stamps.'), error: true);
    return;
  }
  final who = <String, String>{};
  final designation = TextEditingController(text: step.str('designation') ?? '');
  final comment = TextEditingController();
  String? stampId = step.str('stampId') ?? (stamps.isNotEmpty ? stamps.first.str('id') : null);
  var busy = false;
  await showActionSheet<void>(context, title: '${tr(docActionLabels[action] ?? 'Sign')}: ${doc.str('title') ?? ''}', builder: (ctx) => StatefulBuilder(builder: (ctx, setState) {
    Future<void> go() async {
      if ((who['pin'] ?? who['password'] ?? '').isEmpty) { showMessage(ctx, tr('Enter your PIN or app password.'), error: true); return; }
      setState(() => busy = true);
      try {
        await ref.read(apiProvider).postSlow('/doc-centre/documents/${doc.str('id')}/act', {
          'decision': 'COMPLETE', 'designation': designation.text, 'comment': comment.text,
          if (docStamps(action)) 'stampId': stampId,
          ...who,
        });
        if (ctx.mounted) Navigator.of(ctx).pop();
        if (context.mounted) showMessage(context, tr('Done. The next person has been told.'));
        ref.invalidate(docDetailProvider(doc.str('id')!));
        ref.invalidate(docListProvider);
      } catch (e) {
        if (ctx.mounted) showMessage(ctx, e is ApiException ? e.message : tr('That did not work.'), error: true);
      } finally {
        if (ctx.mounted) setState(() => busy = false);
      }
    }

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (docStamps(action) && stamps.length > 1 && step.str('stampId') == null) ...[
        Text(tr('Stamp'), style: const TextStyle(fontWeight: FontWeight.w700)),
        const SizedBox(height: 6),
        ChoicePills<String>(options: [for (final s in stamps) s.str('id')!], value: stampId, label: (id) => stamps.firstWhere((s) => s.str('id') == id).str('name') ?? '', onChanged: (id) => setState(() => stampId = id)),
        const SizedBox(height: 12),
      ],
      if (docSigns(action)) TextField(controller: designation, decoration: InputDecoration(labelText: tr('Designation (printed under your name)'))),
      TextField(controller: comment, decoration: InputDecoration(labelText: tr('Comment (optional)')), maxLines: 2),
      const SizedBox(height: 14),
      Text(tr('Confirm it is you.'), style: const TextStyle(fontWeight: FontWeight.w700)),
      IdentityInput(hasPin: options['hasPin'] == true, into: who),
      const SizedBox(height: 14),
      FilledButton(onPressed: busy ? null : go, child: busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : Text(tr(docActionLabels[action] ?? 'Sign'))),
    ]);
  }));
}

Future<void> showDecisionSheet(BuildContext context, WidgetRef ref, Json doc, String decision) async {
  final tr = ref.read(trProvider);
  final options = await ref.read(docOptionsProvider.future).catchError((_) => <String, dynamic>{});
  if (!context.mounted) return;
  final reject = decision == 'REJECT';
  final text = TextEditingController();
  final who = <String, String>{};
  var busy = false;
  await showActionSheet<void>(context, title: reject ? tr('Reject this document') : tr('Return to the sender'), builder: (ctx) => StatefulBuilder(builder: (ctx, setState) {
    Future<void> go() async {
      if (text.text.trim().isEmpty) { showMessage(ctx, reject ? tr('Give the reason for rejecting.') : tr('Say what needs to change.'), error: true); return; }
      setState(() => busy = true);
      try {
        await ref.read(apiProvider).post('/doc-centre/documents/${doc.str('id')}/act', {'decision': decision, 'comment': text.text.trim(), ...who});
        if (ctx.mounted) Navigator.of(ctx).pop();
        ref.invalidate(docDetailProvider(doc.str('id')!));
        ref.invalidate(docListProvider);
      } catch (e) {
        if (ctx.mounted) showMessage(ctx, e is ApiException ? e.message : tr('That did not work.'), error: true);
      } finally {
        if (ctx.mounted) setState(() => busy = false);
      }
    }

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      TextField(controller: text, autofocus: true, maxLines: 3, decoration: InputDecoration(labelText: reject ? tr('Why are you rejecting it?') : tr('What needs to change?'))),
      if (reject) ...[const SizedBox(height: 12), IdentityInput(hasPin: options['hasPin'] == true, into: who)],
      const SizedBox(height: 14),
      FilledButton(
        style: FilledButton.styleFrom(backgroundColor: reject ? Accents.red : null),
        onPressed: busy ? null : go,
        child: Text(reject ? tr('Reject') : tr('Return')),
      ),
    ]);
  }));
}

/* ── My signature ─────────────────────────────────────────────────────── */

class MySignatureScreen extends ConsumerStatefulWidget {
  const MySignatureScreen({super.key});
  @override
  ConsumerState<MySignatureScreen> createState() => _MySignatureScreenState();
}

class _MySignatureScreenState extends ConsumerState<MySignatureScreen> {
  final strokes = <List<Offset>>[];
  final who = <String, String>{};
  Size padSize = Size.zero;
  bool busy = false;

  /// The drawing as a PNG data URL, dark ink on a clear background.
  Future<String?> _png() async {
    if (strokes.every((s) => s.length < 2) || padSize == Size.zero) return null;
    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder);
    const scale = 2.0;
    canvas.scale(scale);
    SignaturePainter(strokes).paint(canvas, padSize);
    final image = await recorder.endRecording().toImage((padSize.width * scale).round(), (padSize.height * scale).round());
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    if (bytes == null) return null;
    return 'data:image/png;base64,${base64Encode(bytes.buffer.asUint8List())}';
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    final dataUrl = await _png();
    if (!mounted) return;
    if (dataUrl == null) { showMessage(context, tr('Sign inside the box.'), error: true); return; }
    if ((who['pin'] ?? who['password'] ?? '').isEmpty) { showMessage(context, tr('Enter your PIN or app password.'), error: true); return; }
    setState(() => busy = true);
    try {
      await ref.read(apiProvider).post('/doc-centre/signature', {'dataUrl': dataUrl, ...who});
      ref.invalidate(docOptionsProvider);
      if (mounted) {
        showMessage(context, tr('Your signature is saved.'));
        Navigator.of(context).pop();
      }
    } catch (e) {
      if (mounted) showMessage(context, e is ApiException ? e.message : tr('Could not save your signature.'), error: true);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final options = ref.watch(docOptionsProvider).value;
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(tr('My signature'))),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Text(tr('Your signature is kept encrypted and only ever placed on a document when you confirm it with your PIN or app password.'),
            style: TextStyle(color: scheme.onSurfaceVariant)),
        if (options?['hasSignature'] == true) ...[
          const SizedBox(height: 10),
          AlertStrip(icon: Iconsax.tick_circle, tone: AlertTone.success, message: tr('You already have a signature. Drawing a new one replaces it.')),
        ],
        const SizedBox(height: 14),
        LayoutBuilder(builder: (context, c) {
          padSize = Size(c.maxWidth, 200);
          return Container(
            key: const ValueKey('signature-pad'),
            height: 200,
            decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(16), border: Border.all(color: scheme.outlineVariant)),
            child: GestureDetector(
              onPanStart: (d) => setState(() => strokes.add([d.localPosition])),
              onPanUpdate: (d) => setState(() => strokes.last.add(d.localPosition)),
              child: CustomPaint(painter: SignaturePainter(strokes), size: Size.infinite),
            ),
          );
        }),
        Align(
          alignment: Alignment.centerRight,
          child: TextButton(onPressed: () => setState(strokes.clear), child: Text(tr('Clear'))),
        ),
        Text(tr('Confirm it is you.'), style: const TextStyle(fontWeight: FontWeight.w700)),
        IdentityInput(hasPin: options?['hasPin'] == true, into: who),
        const SizedBox(height: 16),
        FilledButton(onPressed: busy ? null : _save, child: Text(tr('Save signature'))),
      ]),
    );
  }
}

class SignaturePainter extends CustomPainter {
  SignaturePainter(this.strokes);
  final List<List<Offset>> strokes;

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = const Color(0xFF0F1F4B)
      ..strokeWidth = 2.6
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..style = PaintingStyle.stroke;
    for (final s in strokes) {
      if (s.length < 2) continue;
      final path = Path()..moveTo(s.first.dx, s.first.dy);
      for (final p in s.skip(1)) {
        path.lineTo(p.dx, p.dy);
      }
      canvas.drawPath(path, paint);
    }
  }

  @override
  bool shouldRepaint(SignaturePainter old) => true;
}

/* ── Correspondence circulated to me ──────────────────────────────────── */

const corrPurposeLabels = {'ACTION': 'For action', 'INFORMATION': 'For information', 'ACKNOWLEDGE': 'To acknowledge'};
const corrDirectionLabels = {'INCOMING': 'Received', 'OUTGOING': 'Sent', 'INTERNAL': 'Memo'};

final circulatedProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/doc-centre/correspondence', query: {'box': 'routed'}, cache: false));
});
final correspondenceProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  return asJson(await ref.watch(apiProvider).get('/doc-centre/correspondence/$id', cache: false));
});

class CirculatedList extends ConsumerWidget {
  const CirculatedList({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return AsyncBody<Json>(
      value: ref.watch(circulatedProvider),
      onRefresh: () async => ref.invalidate(circulatedProvider),
      builder: (data) {
        final rows = data.list('rows');
        if (rows.isEmpty) return ListView(children: [EmptyView(title: tr('Nothing is waiting for you.'), icon: Iconsax.sms)]);
        return ListView.separated(
          padding: const EdgeInsets.all(16),
          itemCount: rows.length,
          separatorBuilder: (_, _) => const SizedBox(height: 10),
          itemBuilder: (_, i) {
            final c = rows[i];
            final purposes = [for (final p in (c['waitingFor'] as List? ?? const [])) '$p'];
            return TileCard(
              title: c.str('subject') ?? '',
              subtitle: [c.str('number'), tr(corrDirectionLabels[c.str('direction')] ?? ''), c.str('partyName')].whereType<String>().where((x) => x.isNotEmpty).join(' · '),
              icon: Iconsax.sms,
              iconColor: c['overdue'] == true ? Accents.red : Accents.blue,
              trailing: purposes.isEmpty ? null : Tag(tr(corrPurposeLabels[purposes.first] ?? ''), color: purposes.first == 'ACTION' ? Accents.amber : Accents.blue),
              onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => CorrespondenceScreen(id: c.str('id')!))),
            );
          },
        );
      },
    );
  }
}

class CorrespondenceScreen extends ConsumerWidget {
  const CorrespondenceScreen({super.key, required this.id});
  final String id;

  Future<void> _openFile(BuildContext context, WidgetRef ref, Json f) async {
    final tr = ref.read(trProvider);
    try {
      final bytes = await ref.read(apiProvider).getBytes('/doc-centre/correspondence/$id/files/${f.number('index')?.toInt() ?? 0}');
      if (!context.mounted) return;
      if (f.str('type') == 'application/pdf') {
        await Printing.layoutPdf(name: f.str('name') ?? 'scan.pdf', onLayout: (_) async => bytes);
      } else {
        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => Scaffold(
          appBar: AppBar(title: Text(f.str('name') ?? '')),
          body: InteractiveViewer(child: Center(child: Image.memory(bytes))),
        )));
      }
    } catch (e) {
      if (context.mounted) showMessage(context, e is ApiException ? e.message : tr('The document could not be opened.'), error: true);
    }
  }

  Future<void> _post(BuildContext context, WidgetRef ref, String action, [Map<String, dynamic>? body]) async {
    final tr = ref.read(trProvider);
    try {
      await ref.read(apiProvider).post('/doc-centre/correspondence/$id/$action', body ?? {});
      ref.invalidate(correspondenceProvider(id));
      ref.invalidate(circulatedProvider);
      if (context.mounted) showMessage(context, action == 'acknowledge' ? tr('Acknowledged.') : tr('Marked done.'));
    } catch (e) {
      if (context.mounted) showMessage(context, e is ApiException ? e.message : tr('That did not work.'), error: true);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(correspondenceProvider(id));
    return Scaffold(
      appBar: AppBar(title: Text(value.value?.str('number') ?? tr('Correspondence'))),
      body: AsyncBody<Json>(
        value: value,
        onRefresh: () async => ref.invalidate(correspondenceProvider(id)),
        builder: (c) {
          final me = c.obj('me') ?? const <String, dynamic>{};
          final waiting = me.list('waitingFor');
          final scheme = Theme.of(context).colorScheme;
          return ListView(padding: const EdgeInsets.all(16), children: [
            Text(c.str('subject') ?? '', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900)),
            const SizedBox(height: 6),
            Text([
              tr(corrDirectionLabels[c.str('direction')] ?? ''),
              c.str('partyName'),
              fmtDate(c.date('registeredAt')),
            ].whereType<String>().where((x) => x.isNotEmpty).join(' · '), style: TextStyle(color: scheme.onSurfaceVariant)),
            if (waiting.isNotEmpty) ...[
              const SizedBox(height: 14),
              SectionCard(
                color: Accents.amber.withValues(alpha: .12),
                title: tr('Waiting for you'),
                icon: Iconsax.timer_1,
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  for (final w in waiting)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 6),
                      child: Text('${tr(corrPurposeLabels[w.str('purpose')] ?? '')}${w.str('instructions') != null ? ': ${w.str('instructions')}' : ''}'),
                    ),
                  const SizedBox(height: 6),
                  if (me['canComplete'] == true)
                    FilledButton(
                      onPressed: () async {
                        final note = await askText(context, title: tr('What was done?'), confirm: tr('Mark done'));
                        if (note != null && note.trim().isNotEmpty && context.mounted) await _post(context, ref, 'complete', {'note': note.trim()});
                      },
                      child: Text(tr('Mark done')),
                    ),
                  if (me['canAcknowledge'] == true)
                    FilledButton(onPressed: () => _post(context, ref, 'acknowledge'), child: Text(tr('I have read it'))),
                ]),
              ),
            ],
            if (c.str('summary') != null) ...[const SizedBox(height: 14), Text(c.str('summary')!)],
            const SizedBox(height: 14),
            SectionCard(
              title: tr('Scans'),
              icon: Iconsax.document,
              child: Column(children: [
                if (c.list('files').isEmpty) Text(tr('No scans attached.'), style: TextStyle(color: scheme.onSurfaceVariant)),
                for (final f in c.list('files'))
                  Material(
                    type: MaterialType.transparency,
                    child: ListTile(
                      contentPadding: EdgeInsets.zero,
                      leading: Icon(f.str('type') == 'application/pdf' ? Iconsax.document_text : Iconsax.gallery),
                      title: Text(f.str('name') ?? ''),
                      enabled: f['disposed'] != true,
                      onTap: () => _openFile(context, ref, f),
                    ),
                  ),
              ]),
            ),
          ]);
        },
      ),
    );
  }
}
