import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/ui.dart';
import 'ai_data.dart';

/// "Ask AI" next to the bell on every home: shown only when the assistant is
/// on for this person's module (the server checks the key, the Super Admin's
/// settings and the reports they may read).
class AskAiButton extends ConsumerWidget {
  const AskAiButton({super.key, this.onHero = false});
  final bool onHero;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final module = aiModuleFor(ref.watch(sessionProvider));
    final on = ref.watch(aiStatusProvider(module)).value?['enabled'] == true;
    if (!on) return const SizedBox.shrink();
    return IconButton(
      key: const Key('ask-ai'),
      style: onHero ? heroIconButtonStyle(context) : null,
      tooltip: tr('Ask AI'),
      onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => AiAssistantScreen(module: module))),
      icon: const Icon(Iconsax.magic_star),
    );
  }
}

class AiAssistantScreen extends ConsumerStatefulWidget {
  const AiAssistantScreen({super.key, required this.module});
  final String module;

  @override
  ConsumerState<AiAssistantScreen> createState() => _AiAssistantScreenState();
}

class _AiAssistantScreenState extends ConsumerState<AiAssistantScreen> {
  // Each module keeps its conversation while the app is open, as on the web.
  static final _conversations = <String, List<AiMessage>>{};
  // The saved conversation each module's chat continues (server ids).
  static final _conversationIds = <String, String?>{};

  late String _module = widget.module;
  final _question = TextEditingController();
  final _scroll = ScrollController();
  final _files = <AiFile>[];
  bool _busy = false;
  String? _error;

  List<AiMessage> get _messages => _conversations.putIfAbsent(_module, () => []);

  @override
  void dispose() {
    _question.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _toEnd() => WidgetsBinding.instance.addPostFrameCallback((_) {
        if (_scroll.hasClients) _scroll.animateTo(_scroll.position.maxScrollExtent, duration: const Duration(milliseconds: 250), curve: Curves.easeOut);
      });

  Future<void> _ask([String? text, bool forceAi = false, String? quickId]) async {
    final tr = ref.read(trProvider);
    final attached = List<AiFile>.of(_files);
    var q = (text ?? _question.text).trim();
    if (q.isEmpty && attached.isNotEmpty) q = tr('What does this show, and how does it compare with our records?');
    if (q.isEmpty || _busy) return;
    final history = [for (final m in _messages) m.toHistory()];
    setState(() {
      _messages.add(AiMessage.user(q, files: attached));
      _question.clear();
      _files.clear();
      _busy = true;
      _error = null;
    });
    _toEnd();
    try {
      final res = asJson(await ref.read(sessionProvider).api.postSlow('/ai/assistant/ask', {
        'question': q,
        'history': history,
        'module': _module,
        'conversationId': ?_conversationIds[_module],
        // Simple questions get an instant answer from the reports; forceAi sends them to the AI.
        if (forceAi) 'forceAi': true,
        // A suggested question: answered instantly by FleetOps, without the AI.
        if (quickId != null && !forceAi) 'quickId': quickId,
        if (attached.isNotEmpty) 'attachments': [for (final f in attached) f.toBody()],
      }));
      setState(() => _messages.add(AiMessage.assistant(
            res.str('answer') ?? '',
            sources: res.list('sources'),
            caveats: [for (final c in (res['caveats'] as List? ?? const [])) '$c'],
            quick: res['quick'] == true,
            cached: res['cached'] == true,
            question: q,
          )));
      if (res.str('conversationId') != null) _conversationIds[_module] = res.str('conversationId');
      ref.invalidate(aiStatusProvider(_module));
    } on ApiException catch (e) {
      setState(() {
        _messages.removeLast();
        _files.addAll(attached);
        _question.text = q;
        _error = e.message;
      });
    } catch (e) {
      setState(() {
        _messages.removeLast();
        _files.addAll(attached);
        _question.text = q;
        _error = tr('Could not get an answer. Check your connection and try again.');
      });
    } finally {
      if (mounted) setState(() => _busy = false);
      _toEnd();
    }
  }

  Future<void> _attach() async {
    final tr = ref.read(trProvider);
    final choice = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (_) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(leading: const Icon(Iconsax.camera), title: Text(tr('Take a photo')), onTap: () => Navigator.pop(context, 'camera')),
          ListTile(leading: const Icon(Iconsax.gallery), title: Text(tr('Choose a photo')), onTap: () => Navigator.pop(context, 'gallery')),
          ListTile(leading: const Icon(Iconsax.document), title: Text(tr('Choose a PDF, CSV or text file')), onTap: () => Navigator.pop(context, 'file')),
        ]),
      ),
    );
    if (choice == null) return;
    AiFile? file;
    if (choice == 'file') {
      final picked = await FilePicker.pickFile(type: FileType.custom, allowedExtensions: aiFileExtensions);
      if (picked == null) return;
      final type = aiFileType(picked.name);
      if (type == null) return setState(() => _error = tr('Attach a photo, a PDF, or a text or CSV file.'));
      file = AiFile(picked.name, type, await picked.xFile.readAsBytes());
    } else {
      final picked = await ImagePicker().pickImage(source: choice == 'camera' ? ImageSource.camera : ImageSource.gallery, imageQuality: 80, maxWidth: 2000);
      if (picked == null) return;
      file = AiFile(picked.name, aiFileType(picked.name) ?? 'image/jpeg', await picked.readAsBytes());
    }
    final problem = aiFileProblem(file, _files);
    setState(() {
      if (problem != null) {
        _error = tr(problem);
      } else {
        _files.add(file!);
        _error = null;
      }
    });
  }

  /// The person's saved conversations in this module: open one to continue it, or delete it.
  Future<void> _openHistory() async {
    final tr = ref.read(trProvider);
    final api = ref.read(apiProvider);
    final picked = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (_) => _HistorySheet(module: _module, api: api, tr: tr, currentId: _conversationIds[_module]),
    );
    if (picked == null || !mounted) return;
    try {
      final c = asJson(await api.get('/ai/assistant/conversations/$picked', cache: false));
      final ms = c.list('messages');
      setState(() {
        _messages
          ..clear()
          ..addAll([
            for (var i = 0; i < ms.length; i++)
              ms[i].str('role') == 'user'
                  ? AiMessage.user(ms[i].str('content') ?? '')
                  : AiMessage.assistant(
                      ms[i].str('content') ?? '',
                      sources: ms[i].list('sources'),
                      caveats: [for (final x in (ms[i]['caveats'] as List? ?? const [])) '$x'],
                      quick: ms[i].str('source') == 'QUICK',
                      cached: ms[i].str('source') == 'CACHED',
                      question: i > 0 ? ms[i - 1].str('content') : null,
                    ),
          ]);
        _conversationIds[_module] = picked;
        _error = null;
      });
      _toEnd();
    } catch (_) {
      if (mounted) setState(() => _error = tr('Could not open that conversation'));
    }
  }

  Future<void> _pickModule() async {
    final tr = ref.read(trProvider);
    final picked = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (_) => SafeArea(
        child: ListView(shrinkWrap: true, children: [
          Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 8), child: Text(tr('Ask about'), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w900))),
          for (final e in aiModules.entries)
            ListTile(
              title: Text(tr(e.value)),
              trailing: e.key == _module ? const Icon(Iconsax.tick_circle) : null,
              onTap: () => Navigator.pop(context, e.key),
            ),
        ]),
      ),
    );
    if (picked != null && picked != _module) {
      setState(() {
        _module = picked;
        _error = null;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final status = ref.watch(aiStatusProvider(_module));
    final s = status.value;
    final on = s?['enabled'] == true;
    final limit = s?.number('dailyLimit');
    final used = s?.number('usedToday') ?? 0;
    return Scaffold(
      appBar: AppBar(
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(tr('Ask AI')),
          Text(tr(aiModules[_module] ?? _module), style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
        ]),
        actions: [
          IconButton(tooltip: tr('Ask about'), icon: const Icon(Iconsax.category), onPressed: _busy ? null : _pickModule),
          IconButton(key: const Key('ai-history'), tooltip: tr('Chat history'), icon: const Icon(Iconsax.clock), onPressed: _busy ? null : _openHistory),
          if (_messages.isNotEmpty)
            IconButton(
              tooltip: tr('New conversation'),
              icon: const Icon(Iconsax.refresh),
              onPressed: _busy
                  ? null
                  : () => setState(() {
                        _messages.clear();
                        _conversationIds[_module] = null;
                      }),
            ),
        ],
      ),
      body: SafeArea(
        child: Column(children: [
          Expanded(
            child: status.isLoading && s == null
                ? const Center(child: CircularProgressIndicator())
                : !on
                    ? _Off(reason: s?.str('offReason') ?? (status.hasError ? '${status.error}' : null))
                    : ListView(controller: _scroll, padding: const EdgeInsets.fromLTRB(16, 12, 16, 12), children: [
                        if (_messages.isEmpty) _Intro(status: s!, onAsk: (q, id) => _ask(q, false, id)),
                        for (final m in _messages)
                          m.role == 'user'
                              ? _UserBubble(m)
                              : _AnswerBubble(m, onDeeper: s?['quickOnly'] == true || _busy || m.question == null ? null : () => _ask(m.question, true)),
                        if (_busy)
                          Padding(
                            padding: const EdgeInsets.symmetric(vertical: 12),
                            child: Row(children: [
                              const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)),
                              const SizedBox(width: 10),
                              Text(tr('Reading the reports…'), style: TextStyle(color: scheme.onSurfaceVariant)),
                            ]),
                          ),
                      ]),
          ),
          if (on) ...[
            if (_error != null)
              Container(
                width: double.infinity,
                margin: const EdgeInsets.fromLTRB(12, 0, 12, 6),
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(color: scheme.errorContainer, borderRadius: BorderRadius.circular(12)),
                child: Text(_error!, style: TextStyle(color: scheme.onErrorContainer)),
              ),
            // Quick questions stay one tap away during a conversation: answered by FleetOps, free.
            if (_messages.isNotEmpty && (s?['quickQuestions'] as List? ?? const []).isNotEmpty)
              SizedBox(
                height: 40,
                child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 12), children: [
                  const Padding(padding: EdgeInsets.only(right: 6), child: Icon(Iconsax.flash_1, size: 16, color: Accents.green)),
                  for (final q in (s!['quickQuestions'] as List).whereType<Map>())
                    Padding(
                      padding: const EdgeInsets.only(right: 6),
                      child: ActionChip(
                        key: Key('quick-${q['id']}'),
                        label: Text('${q['question']}', style: const TextStyle(fontSize: 12)),
                        onPressed: _busy ? null : () => _ask('${q['question']}', false, '${q['id']}'),
                      ),
                    ),
                ]),
              ),
            if (_files.isNotEmpty)
              SizedBox(
                height: 44,
                child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 12), children: [
                  for (final f in List.of(_files))
                    Padding(
                      padding: const EdgeInsets.only(right: 6),
                      child: InputChip(
                        avatar: Icon(f.isImage ? Iconsax.gallery : Iconsax.document, size: 16),
                        label: Text(f.name, overflow: TextOverflow.ellipsis),
                        onDeleted: _busy ? null : () => setState(() => _files.remove(f)),
                      ),
                    ),
                ]),
              ),
            Padding(
              padding: const EdgeInsets.fromLTRB(8, 4, 8, 8),
              child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                IconButton(tooltip: tr('Attach'), onPressed: _busy || _files.length >= aiMaxFiles ? null : _attach, icon: const Icon(Iconsax.paperclip_2)),
                Expanded(
                  child: TextField(
                    key: const Key('ai-question'),
                    controller: _question,
                    minLines: 1,
                    maxLines: 5,
                    maxLength: 1500,
                    textInputAction: TextInputAction.newline,
                    decoration: InputDecoration(
                      hintText: tr('Ask about your data'),
                      counterText: '',
                      helperText: limit == null ? null : '${used.toInt()} ${tr('of')} ${limit.toInt()} ${tr('questions today')}',
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                IconButton.filled(key: const Key('ai-send'), tooltip: tr('Send'), onPressed: _busy ? null : () => _ask(), icon: const Icon(Iconsax.send_1)),
              ]),
            ),
          ],
        ]),
      ),
    );
  }
}

class _Off extends ConsumerWidget {
  const _Off({this.reason});
  final String? reason;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Icon(Iconsax.magic_star, size: 40, color: Theme.of(context).colorScheme.onSurfaceVariant),
          const SizedBox(height: 12),
          Text(tr('The assistant is not available here'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16), textAlign: TextAlign.center),
          const SizedBox(height: 6),
          Text(reason ?? tr('It is off for this module, or you have no reports here it can read. Try another module.'), textAlign: TextAlign.center),
        ]),
      ),
    );
  }
}

class _Intro extends ConsumerWidget {
  const _Intro({required this.status, required this.onAsk});
  final Json status;
  final void Function(String question, String? quickId) onAsk;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    // The suggested questions are answered instantly by FleetOps; typed questions go to the AI.
    final quick = [for (final q in (status['quickQuestions'] as List? ?? const [])) if (q is Map) (id: '${q['id']}', question: '${q['question']}')];
    final suggestions = quick.isNotEmpty ? quick : [for (final q in (status['suggestions'] as List? ?? const [])) (id: null, question: '$q')];
    final reports = [for (final r in (status['reports'] as List? ?? const [])) '$r'];
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(tr('Ask a question about your data'), style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900)),
      const SizedBox(height: 6),
      Text(
        tr('Answers come only from the reports you can already open, with the source of each figure. Check important numbers before acting on them.'),
        style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant),
      ),
      if (reports.isNotEmpty) ...[
        const SizedBox(height: 8),
        Text('${tr('Reads')}: ${reports.join(', ')}', style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
      ],
      const SizedBox(height: 14),
      if (quick.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Row(children: [
            const Icon(Iconsax.flash_1, size: 14, color: Accents.green),
            const SizedBox(width: 4),
            Flexible(child: Text(tr('Instant answers · no AI used'), style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: Accents.green))),
          ]),
        ),
      for (final q in suggestions)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: ActionChip(avatar: Icon(q.id != null ? Iconsax.flash_1 : Iconsax.magic_star, size: 16), label: Text(q.question), onPressed: () => onAsk(q.question, q.id)),
        ),
    ]);
  }
}

class _UserBubble extends StatelessWidget {
  const _UserBubble(this.message);
  final AiMessage message;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Align(
      alignment: Alignment.centerRight,
      child: Container(
        margin: const EdgeInsets.only(bottom: 10, left: 48),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: BoxDecoration(color: scheme.primaryContainer, borderRadius: BorderRadius.circular(16)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Text(message.content, style: TextStyle(color: scheme.onPrimaryContainer)),
          for (final f in message.files)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Icon(f.isImage ? Iconsax.gallery : Iconsax.document, size: 14, color: scheme.onPrimaryContainer),
                const SizedBox(width: 4),
                Flexible(child: Text(f.name, style: TextStyle(fontSize: 12, color: scheme.onPrimaryContainer), overflow: TextOverflow.ellipsis)),
              ]),
            ),
        ]),
      ),
    );
  }
}

class _AnswerBubble extends ConsumerWidget {
  const _AnswerBubble(this.message, {this.onDeeper});
  final AiMessage message;
  final VoidCallback? onDeeper;

  InlineSpan _cited(String text, BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return TextSpan(children: [
      for (final part in aiCitations(text, message.sources))
        if (part is int)
          WidgetSpan(
            alignment: PlaceholderAlignment.top,
            child: Container(
              margin: const EdgeInsets.symmetric(horizontal: 2),
              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
              decoration: BoxDecoration(color: scheme.secondaryContainer, borderRadius: BorderRadius.circular(6)),
              child: Text('$part', style: TextStyle(fontSize: 10, fontWeight: FontWeight.w800, color: scheme.onSecondaryContainer)),
            ),
          )
        else
          TextSpan(text: '$part'),
    ]);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final style = TextStyle(color: scheme.onSurface, height: 1.4);
    return Container(
      margin: const EdgeInsets.only(bottom: 12, right: 24),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: scheme.surfaceContainerHigh, borderRadius: BorderRadius.circular(16)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        for (final block in aiBlocks(message.content))
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: block is List<String>
                ? Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    for (final item in block)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 4),
                        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text('•  ', style: style),
                          Expanded(child: Text.rich(_cited(item, context), style: style)),
                        ]),
                      ),
                  ])
                : Text.rich(_cited('$block', context), style: style),
          ),
        if (message.caveats.isNotEmpty)
          Container(
            margin: const EdgeInsets.only(top: 4, bottom: 8),
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(color: Accents.amber.withValues(alpha: .12), borderRadius: BorderRadius.circular(10)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              for (final c in message.caveats)
                Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Icon(Iconsax.info_circle, size: 14, color: Accents.amber),
                  const SizedBox(width: 6),
                  Expanded(child: Text(c, style: const TextStyle(fontSize: 12))),
                ]),
            ]),
          ),
        if (message.cached)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Wrap(spacing: 8, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(color: Accents.blue.withValues(alpha: .14), borderRadius: BorderRadius.circular(8)),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  const Icon(Iconsax.repeat, size: 13, color: Accents.blue),
                  const SizedBox(width: 4),
                  Flexible(child: Text(tr('Answered before · no AI used'), overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: Accents.blue))),
                ]),
              ),
              if (onDeeper != null) TextButton.icon(key: const Key('ai-again'), onPressed: onDeeper, icon: const Icon(Iconsax.magic_star, size: 16), label: Text(tr('Ask AI again'))),
            ]),
          ),
        if (message.quick)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Wrap(spacing: 8, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(color: Accents.green.withValues(alpha: .14), borderRadius: BorderRadius.circular(8)),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  const Icon(Iconsax.flash_1, size: 13, color: Accents.green),
                  const SizedBox(width: 4),
                  Flexible(child: Text(tr('Instant answer · no AI used'), overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: Accents.green))),
                ]),
              ),
              if (onDeeper != null)
                TextButton.icon(
                  key: const Key('ai-deeper'),
                  onPressed: onDeeper,
                  icon: const Icon(Iconsax.magic_star, size: 16),
                  label: Text(tr('Ask AI for more detail')),
                ),
            ]),
          ),
        if (message.sources.isNotEmpty) ...[
          Text(tr('Sources'), style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: scheme.onSurfaceVariant)),
          const SizedBox(height: 4),
          for (final src in message.sources)
            Text(
              '${src.number('n')?.toInt() ?? ''}. ${src.str('page') ?? src.str('tool') ?? ''}${src.str('period') == null ? '' : ' · ${src.str('period')}'}',
              style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
            ),
        ],
      ]),
    );
  }
}

/// The saved conversations in a module, newest first; tap to open, or delete.
class _HistorySheet extends StatefulWidget {
  const _HistorySheet({required this.module, required this.api, required this.tr, this.currentId});
  final String module;
  final ApiClient api;
  final Tr tr;
  final String? currentId;

  @override
  State<_HistorySheet> createState() => _HistorySheetState();
}

class _HistorySheetState extends State<_HistorySheet> {
  List<Json>? _rows;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    widget.api.get('/ai/assistant/conversations', query: {'module': widget.module}, cache: false).then((v) {
      if (mounted) setState(() => _rows = asJsonList(v));
    }).catchError((_) {
      if (mounted) setState(() => _failed = true);
    });
  }

  Future<void> _delete(Json c) async {
    try {
      await widget.api.delete('/ai/assistant/conversations/${c.str('id')}');
      setState(() => _rows!.remove(c));
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final tr = widget.tr;
    final rows = _rows;
    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * .7),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
          Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 8), child: Text(tr('Chat history'), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w900))),
          if (_failed)
            Padding(padding: const EdgeInsets.all(16), child: Text(tr('Could not load your conversations.')))
          else if (rows == null)
            const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()))
          else if (rows.isEmpty)
            Padding(padding: const EdgeInsets.all(16), child: Text(tr('No saved conversations yet.')))
          else
            Flexible(
              child: ListView(shrinkWrap: true, children: [
                for (final c in rows)
                  ListTile(
                    selected: c.str('id') == widget.currentId,
                    leading: const Icon(Iconsax.message_text),
                    title: Text(c.str('title') ?? '', maxLines: 2, overflow: TextOverflow.ellipsis),
                    subtitle: Text('${fmtDateTime(c.date('updatedAt'), lang: tr.lang)} · ${c.number('questions')?.round() ?? 0} ${tr('questions')}'),
                    trailing: IconButton(tooltip: tr('Delete'), icon: const Icon(Iconsax.trash), onPressed: () => _delete(c)),
                    onTap: () => Navigator.of(context).pop(c.str('id')),
                  ),
              ]),
            ),
        ]),
      ),
    );
  }
}
