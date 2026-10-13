import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:intl/intl.dart';

import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/contact_actions.dart';
import '../../widgets/ui.dart';
import 'chat_data.dart';

/// Opens a conversation; [initial] (from the list or a shortcut) fills the
/// header while the messages load.
Future<void> openChat(BuildContext context, String threadId, {Json? initial}) =>
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChatScreen(threadId: threadId, initial: initial)));

/// Runs a "get or create thread" call with a spinner, then opens the chat.
Future<void> openChatVia(BuildContext context, WidgetRef ref, Future<Json> Function() create) async {
  final navigator = Navigator.of(context);
  showDialog<void>(context: context, barrierDismissible: false, builder: (_) => const Center(child: CircularProgressIndicator()));
  try {
    final thread = await create();
    navigator.pop();
    final id = thread.str('id');
    if (id == null || !context.mounted) return;
    ref.read(chatThreadsProvider.notifier).upsert(thread);
    await openChat(context, id, initial: thread);
  } catch (e) {
    navigator.pop();
    if (context.mounted) showMessage(context, e.toString(), error: true);
  }
}

// A steady pastel per person, so the same name always gets the same avatar.
const _avatarHues = <double>[228, 262, 292, 330, 12, 32, 152, 178, 198];

/// Avatar colours for [name]: a soft background and a deep text colour.
(Color, Color) chatAvatarColors(String name, {bool dark = false}) {
  final hash = name.codeUnits.fold<int>(7, (h, c) => (h * 31 + c) & 0x7fffffff);
  final hue = _avatarHues[hash % _avatarHues.length];
  return dark
      ? (HSLColor.fromAHSL(1, hue, .35, .26).toColor(), HSLColor.fromAHSL(1, hue, .75, .82).toColor())
      : (HSLColor.fromAHSL(1, hue, .70, .91).toColor(), HSLColor.fromAHSL(1, hue, .55, .32).toColor());
}

/// Round avatar: the person's photo, or their initials on their own colour.
class ChatAvatar extends ConsumerWidget {
  const ChatAvatar({super.key, required this.name, this.imageUrl, this.size = 48});
  final String name;
  final String? imageUrl;
  final double size;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final (bg, fg) = chatAvatarColors(name, dark: Theme.of(context).brightness == Brightness.dark);
    final url = ref.watch(apiProvider).absoluteUrl(imageUrl);
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(color: bg, shape: BoxShape.circle, image: url == null ? null : DecorationImage(image: NetworkImage(url), fit: BoxFit.cover)),
      alignment: Alignment.center,
      child: url == null ? Text(chatInitials(name), style: TextStyle(color: fg, fontWeight: FontWeight.w800, fontSize: size * .34)) : null,
    );
  }
}

class ChatScreen extends ConsumerStatefulWidget {
  const ChatScreen({super.key, required this.threadId, this.initial});
  final String threadId;
  final Json? initial;

  @override
  ConsumerState<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends ConsumerState<ChatScreen> {
  final _input = TextEditingController();
  final _scroll = ScrollController();
  bool _awayFromLatest = false;

  @override
  void initState() {
    super.initState();
    openChatThread.value = widget.threadId;
    _scroll.addListener(() {
      // The list is reversed: the top of the conversation is maxScrollExtent.
      if (_scroll.position.pixels > _scroll.position.maxScrollExtent - 300) {
        ref.read(chatRoomProvider(widget.threadId).notifier).loadOlder();
      }
      final away = _scroll.position.pixels > 400;
      if (away != _awayFromLatest) setState(() => _awayFromLatest = away);
    });
  }

  @override
  void dispose() {
    if (openChatThread.value == widget.threadId) openChatThread.value = null;
    _input.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _toLatest() {
    if (_scroll.hasClients) _scroll.animateTo(0, duration: const Duration(milliseconds: 320), curve: Curves.easeOutCubic);
  }

  void _send([String? quick]) {
    final text = quick ?? _input.text;
    if (text.trim().isEmpty) return;
    HapticFeedback.lightImpact();
    if (quick == null) _input.clear();
    ref.read(chatRoomProvider(widget.threadId).notifier).send(text);
    _toLatest();
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final me = ref.watch(sessionProvider).api.userId;
    final room = ref.watch(chatRoomProvider(widget.threadId));
    final thread = room.value?.thread ?? widget.initial ?? const {};
    final other = chatOther(thread, me);
    final phone = other?.str('phone');
    final title = chatTitle(thread, me);
    final scheme = Theme.of(context).colorScheme;
    final brand = BrandColors.of(context);
    final dark = scheme.brightness == Brightness.dark;
    final round = IconButton.styleFrom(backgroundColor: scheme.onSurface.withValues(alpha: .06), foregroundColor: scheme.onSurface, fixedSize: const Size(44, 44));

    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: dark ? SystemUiOverlayStyle.light : SystemUiOverlayStyle.dark,
      child: Scaffold(
        body: Column(children: [
          // ---- header
          Container(
            color: scheme.surface,
            padding: EdgeInsets.fromLTRB(8, MediaQuery.paddingOf(context).top + 6, 10, 10),
            child: Row(children: [
              IconButton(style: round, tooltip: MaterialLocalizations.of(context).backButtonTooltip, onPressed: () => Navigator.of(context).maybePop(), icon: const Icon(Iconsax.arrow_left_2, size: 20)),
              const SizedBox(width: 8),
              Expanded(
                child: InkWell(
                  borderRadius: BorderRadius.circular(16),
                  onTap: other == null || phone == null ? null : () => showContactSheet(context, ref, name: other.str('name') ?? '', phone: phone, role: tr.code(other.str('role'))),
                  child: Row(children: [
                    Hero(tag: 'chat-avatar-${widget.threadId}', child: ChatAvatar(name: title, imageUrl: other?.str('avatarUrl'), size: 44)),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                        Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: scheme.onSurface)),
                        Text(
                          [if (other?.str('role') != null) tr.code(other!.str('role')), if (other == null) thread.str('subject')].whereType<String>().join(' · '),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontSize: 12.5, color: scheme.onSurfaceVariant),
                        ),
                      ]),
                    ),
                  ]),
                ),
              ),
              if (phone != null) ...[
                IconButton(
                  style: IconButton.styleFrom(backgroundColor: brand.accent, foregroundColor: AppTheme.ink, fixedSize: const Size(44, 44)),
                  tooltip: tr('Call'),
                  onPressed: () => callNumber(phone),
                  icon: const Icon(Iconsax.call, size: 20),
                ),
                const SizedBox(width: 6),
                IconButton(
                  style: round,
                  tooltip: tr('Save to contacts'),
                  onPressed: () => saveToContacts(context, tr, name: other!.str('name') ?? '', phone: phone, role: tr.code(other.str('role'))),
                  icon: const Icon(Iconsax.user_add, size: 20),
                ),
              ],
            ]),
          ),

          // ---- messages
          Expanded(
            child: Stack(children: [
              Positioned.fill(
                child: room.when(
                  skipLoadingOnRefresh: true,
                  loading: () => const Center(child: CircularProgressIndicator()),
                  error: (e, _) => ErrorView(message: e.toString(), onRetry: () async => ref.invalidate(chatRoomProvider(widget.threadId))),
                  data: (state) => state.messages.isEmpty
                      ? _EmptyChat(name: title, imageUrl: other?.str('avatarUrl'), onQuick: _send)
                      : _Messages(state: state, me: me, controller: _scroll, threadId: widget.threadId, group: chatPeople(thread).length > 2, people: chatPeople(thread)),
                ),
              ),
              Positioned(
                right: 14,
                bottom: 10,
                child: AnimatedScale(
                  scale: _awayFromLatest ? 1 : 0,
                  duration: const Duration(milliseconds: 240),
                  curve: Curves.easeOutBack,
                  child: IconButton(
                    style: IconButton.styleFrom(backgroundColor: scheme.surface, foregroundColor: scheme.onSurface, fixedSize: const Size(44, 44), elevation: 3, shadowColor: Colors.black26),
                    tooltip: tr('Latest messages'),
                    onPressed: _toLatest,
                    icon: const Icon(Iconsax.arrow_down_1, size: 20),
                  ),
                ),
              ),
            ]),
          ),
          _Composer(controller: _input, onSend: _send, enabled: room.hasValue),
        ]),
      ),
    );
  }
}

/// A fresh conversation: who it is with, and one-tap openers.
class _EmptyChat extends ConsumerWidget {
  const _EmptyChat({required this.name, required this.imageUrl, required this.onQuick});
  final String name;
  final String? imageUrl;
  final ValueChanged<String> onQuick;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final quick = [tr('Hello 👋'), tr('Are you free to talk?'), tr('Please call me'), tr('On my way')];
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ChatAvatar(name: name, imageUrl: imageUrl, size: 84).animate().scaleXY(begin: .6, end: 1, duration: 600.ms, curve: Curves.elasticOut),
          const SizedBox(height: 14),
          Text(name, textAlign: TextAlign.center, style: headingStyle(18, color: scheme.onSurface)).animate().fadeIn(delay: 120.ms),
          const SizedBox(height: 4),
          Text(tr('Say hello — messages arrive instantly.'), textAlign: TextAlign.center, style: TextStyle(color: scheme.onSurfaceVariant)).animate().fadeIn(delay: 200.ms),
          const SizedBox(height: 20),
          Wrap(alignment: WrapAlignment.center, spacing: 8, runSpacing: 8, children: [
            for (var i = 0; i < quick.length; i++)
              Pressable(
                onTap: () => onQuick(quick[i]),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  decoration: BoxDecoration(color: scheme.surface, borderRadius: BorderRadius.circular(999)),
                  child: Text(quick[i], style: TextStyle(fontWeight: FontWeight.w700, color: scheme.onSurface)),
                ),
              ).animateIn(i + 2),
          ]),
        ]),
      ),
    );
  }
}

class _Messages extends ConsumerWidget {
  const _Messages({required this.state, required this.me, required this.controller, required this.threadId, required this.group, required this.people});
  final ChatRoomState state;
  final String? me;
  final ScrollController controller;
  final String threadId;
  final bool group;
  final List<Json> people;

  // Messages from one person less than this far apart share one group.
  static const _groupGap = Duration(minutes: 5);

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final messages = state.messages;
    final lang = tr.isSw ? 'sw' : 'en';
    String? nameOf(String? id) => people.where((p) => p.str('id') == id).firstOrNull?.str('name');
    bool joins(Json a, Json b) {
      final da = a.date('createdAt');
      final db = b.date('createdAt');
      return a.str('senderId') == b.str('senderId') && da != null && db != null && _day(da) == _day(db) && db.difference(da).abs() < _groupGap;
    }

    // Reversed so the newest message sits at the bottom and the keyboard
    // pushes the conversation up naturally.
    return ListView.builder(
      controller: controller,
      reverse: true,
      padding: const EdgeInsets.fromLTRB(12, 12, 12, 8),
      itemCount: messages.length + 1,
      itemBuilder: (context, i) {
        if (i == messages.length) {
          return state.loadingOlder
              ? const Padding(padding: EdgeInsets.all(12), child: Center(child: SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))))
              : const SizedBox(height: 4);
        }
        final index = messages.length - 1 - i;
        final m = messages[index];
        final previous = index > 0 ? messages[index - 1] : null;
        final newDay = previous == null || _day(previous.date('createdAt')) != _day(m.date('createdAt'));
        final first = previous == null || newDay || !joins(previous, m);
        final clientId = m.str('_clientId');
        final mine = m.str('senderId') == me;
        // Only messages that just arrived pop in; scrolling back is calm.
        final fresh = clientId != null || (m.date('createdAt') != null && DateTime.now().difference(m.date('createdAt')!) < const Duration(seconds: 8));
        Widget bubble = _Bubble(
          message: m,
          mine: mine,
          first: first,
          sender: group && !mine && first ? nameOf(m.str('senderId')) : null,
          sendState: clientId == null ? null : state.pending[clientId],
          onRetry: clientId == null ? null : () => _retrySheet(context, ref, clientId),
        );
        if (fresh) {
          bubble = bubble
              .animate(key: ValueKey('pop-${m.str('id') ?? clientId}'))
              .fadeIn(duration: 200.ms)
              .slideY(begin: .3, end: 0, duration: 380.ms, curve: Curves.easeOutBack)
              .scaleXY(begin: .92, end: 1, alignment: mine ? Alignment.bottomRight : Alignment.bottomLeft, duration: 380.ms, curve: Curves.easeOutBack);
        }
        return Column(children: [
          if (newDay) _DayChip(date: m.date('createdAt'), lang: lang),
          Padding(padding: EdgeInsets.only(top: first ? 8 : 2), child: bubble),
        ]);
      },
    );
  }

  Future<void> _retrySheet(BuildContext context, WidgetRef ref, String clientId) async {
    final tr = ref.read(trProvider);
    final room = ref.read(chatRoomProvider(threadId).notifier);
    await showActionSheet<void>(
      context,
      title: tr('Message not sent'),
      builder: (ctx) => Column(mainAxisSize: MainAxisSize.min, children: [
        ListTile(leading: const Icon(Iconsax.refresh), title: Text(tr('Try again')), onTap: () {
          Navigator.of(ctx).pop();
          room.retry(clientId);
        }),
        ListTile(leading: const Icon(Iconsax.trash), title: Text(tr('Delete')), onTap: () {
          Navigator.of(ctx).pop();
          room.discard(clientId);
        }),
      ]),
    );
  }

  static DateTime? _day(DateTime? d) => d == null ? null : DateTime(d.year, d.month, d.day);
}

class _DayChip extends ConsumerWidget {
  const _DayChip({required this.date, required this.lang});
  final DateTime? date;
  final String lang;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final d = date;
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final label = d == null
        ? ''
        : DateTime(d.year, d.month, d.day) == today
            ? tr('Today')
            : DateTime(d.year, d.month, d.day) == today.subtract(const Duration(days: 1))
                ? tr('Yesterday')
                : DateFormat('EEE d MMM yyyy', lang).format(d);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
        decoration: BoxDecoration(color: scheme.surface, borderRadius: BorderRadius.circular(999)),
        child: Text(label, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: scheme.onSurfaceVariant)),
      ),
    );
  }
}

/// Mine: the accent with ink text. Theirs: white. Bubbles in one group stack
/// with tight corners on the sender's side; the group's top corner stays round.
class _Bubble extends StatelessWidget {
  const _Bubble({required this.message, required this.mine, required this.first, this.sender, this.sendState, this.onRetry});
  final Json message;
  final bool mine;
  final bool first;
  final String? sender;
  final SendState? sendState;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final brand = BrandColors.of(context);
    final failed = sendState == SendState.failed;
    final bg = failed ? scheme.errorContainer : (mine ? brand.accent : scheme.surface);
    final fg = failed ? scheme.onErrorContainer : (mine ? AppTheme.ink : scheme.onSurface);
    final time = message.date('createdAt');
    const r = Radius.circular(20);
    const tight = Radius.circular(6);
    final statusIcon = switch (sendState) {
      SendState.sending => Iconsax.clock,
      SendState.failed => Iconsax.danger,
      null => Iconsax.tick_circle,
    };
    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: GestureDetector(
        onTap: failed ? onRetry : null,
        onLongPress: () {
          Clipboard.setData(ClipboardData(text: message.str('body') ?? ''));
          HapticFeedback.selectionClick();
          showMessage(context, MaterialLocalizations.of(context).copyButtonLabel);
        },
        child: AnimatedOpacity(
          duration: const Duration(milliseconds: 200),
          opacity: sendState == SendState.sending ? .7 : 1,
          child: Container(
            padding: const EdgeInsets.fromLTRB(14, 9, 12, 7),
            constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * .78),
            decoration: BoxDecoration(
              color: bg,
              borderRadius: BorderRadius.only(
                topLeft: mine || first ? r : tight,
                topRight: !mine || first ? r : tight,
                bottomLeft: mine ? r : tight,
                bottomRight: mine ? tight : r,
              ),
            ),
            child: Column(crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
              if (sender != null)
                Align(
                  alignment: Alignment.centerLeft,
                  widthFactor: 1,
                  child: Padding(
                    padding: const EdgeInsets.only(bottom: 2),
                    child: Text(sender!, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: chatAvatarColors(sender!).$2)),
                  ),
                ),
              Align(
                alignment: Alignment.centerLeft,
                widthFactor: 1,
                child: Text(message.str('body') ?? '', style: TextStyle(color: fg, fontSize: 15, height: 1.35, fontWeight: FontWeight.w500)),
              ),
              const SizedBox(height: 3),
              Row(mainAxisSize: MainAxisSize.min, children: [
                Text(time == null ? '' : DateFormat('HH:mm').format(time.toLocal()), style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: fg.withValues(alpha: .6))),
                if (mine) ...[
                  const SizedBox(width: 4),
                  Icon(statusIcon, size: 13, color: failed ? scheme.error : fg.withValues(alpha: .75)),
                ],
              ]),
            ]),
          ),
        ),
      ),
    );
  }
}

/// Floating pill input; the send button springs up once there is text.
class _Composer extends ConsumerWidget {
  const _Composer({required this.controller, required this.onSend, required this.enabled});
  final TextEditingController controller;
  final VoidCallback onSend;
  final bool enabled;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final brand = BrandColors.of(context);
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(10, 6, 10, 10),
        child: Container(
          padding: const EdgeInsets.fromLTRB(6, 6, 6, 6),
          decoration: BoxDecoration(
            color: scheme.surface,
            borderRadius: BorderRadius.circular(28),
            boxShadow: [BoxShadow(color: Colors.black.withValues(alpha: .08), blurRadius: 20, offset: const Offset(0, 6), spreadRadius: -6)],
          ),
          child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
            Expanded(
              child: TextField(
                controller: controller,
                enabled: enabled,
                minLines: 1,
                maxLines: 5,
                maxLength: 4000,
                textCapitalization: TextCapitalization.sentences,
                decoration: InputDecoration(
                  hintText: tr('Type a message'),
                  counterText: '',
                  filled: false,
                  isDense: true,
                  contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                  border: InputBorder.none,
                  enabledBorder: InputBorder.none,
                  focusedBorder: InputBorder.none,
                  disabledBorder: InputBorder.none,
                ),
              ),
            ),
            ValueListenableBuilder<TextEditingValue>(
              valueListenable: controller,
              builder: (context, value, _) {
                final ready = enabled && value.text.trim().isNotEmpty;
                return AnimatedScale(
                  scale: ready ? 1 : .86,
                  duration: const Duration(milliseconds: 220),
                  curve: Curves.easeOutBack,
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 220),
                    width: 46,
                    height: 46,
                    decoration: BoxDecoration(color: ready ? brand.accent : scheme.onSurface.withValues(alpha: .07), shape: BoxShape.circle),
                    child: IconButton(
                      tooltip: tr('Send'),
                      onPressed: ready ? onSend : null,
                      icon: Icon(Iconsax.send_1, size: 20, color: ready ? AppTheme.ink : scheme.onSurfaceVariant),
                    ),
                  ),
                );
              },
            ),
          ]),
        ),
      ),
    );
  }
}
