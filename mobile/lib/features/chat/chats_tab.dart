import 'dart:async';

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
import '../common/sync_status.dart';
import 'chat_data.dart';
import 'chat_screen.dart';

/// Everyone's conversations. Updates live: a new message moves its chat to
/// the top with an unread count. [standalone] when opened from the chat
/// button in an app bar rather than as a bottom-bar tab.
class ChatsTab extends ConsumerStatefulWidget {
  const ChatsTab({super.key, this.standalone = false});
  final bool standalone;

  @override
  ConsumerState<ChatsTab> createState() => _ChatsTabState();
}

class _ChatsTabState extends ConsumerState<ChatsTab> {
  String _query = '';

  bool _matches(Json t, String? me) {
    if (_query.isEmpty) return true;
    final q = _query.toLowerCase();
    return [chatTitle(t, me), t.str('subject'), t.obj('lastMessage')?.str('body'), ...chatPeople(t).map((p) => p.str('name'))]
        .whereType<String>()
        .any((s) => s.toLowerCase().contains(q));
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final me = session.api.userId;
    final threads = ref.watch(chatThreadsProvider);
    final unread = ref.watch(chatUnreadProvider);
    final scheme = Theme.of(context).colorScheme;
    final brand = BrandColors.of(context);
    final top = MediaQuery.paddingOf(context).top;
    // Tabs sit above the floating nav bar; a pushed page does not.
    final navGap = widget.standalone ? 24.0 : 120.0;

    final header = Padding(
      padding: EdgeInsets.fromLTRB(16, top + 14, 16, 0),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          if (widget.standalone) ...[
            IconButton(style: heroIconButtonStyle(context), onPressed: () => Navigator.of(context).maybePop(), icon: const Icon(Iconsax.arrow_left_2, size: 20)),
            const SizedBox(width: 10),
          ],
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(unread > 0 ? '$unread ${tr('unread')}' : tr('Messages'), style: TextStyle(color: scheme.onSurfaceVariant, fontWeight: FontWeight.w700, fontSize: 13)),
              const SizedBox(height: 4),
              Text(tr('Chats'), style: headingStyle(28, color: scheme.onSurface, height: 1.1, letterSpacing: -1)),
            ]),
          ),
          Tooltip(
            message: tr('New chat'),
            child: Pressable(
              onTap: () => showNewChat(context, ref),
              child: Container(
                width: 48,
                height: 48,
                decoration: BoxDecoration(color: brand.accent, shape: BoxShape.circle),
                child: const Icon(Iconsax.message_add, size: 21, color: AppTheme.ink),
              ),
            ),
          ),
          if (!widget.standalone) ...[const SizedBox(width: 8), const AlertsBell(onHero: true)],
        ]).animateIn(0),
        const SizedBox(height: 16),
        SearchField(key: const ValueKey('chat-search'), hint: tr('Search chats'), onChanged: (v) => setState(() => _query = v.trim())).animateIn(1),
      ]),
    );

    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: scheme.brightness == Brightness.dark ? SystemUiOverlayStyle.light : SystemUiOverlayStyle.dark,
      child: Scaffold(
        body: threads.when(
          skipLoadingOnRefresh: true,
          loading: () => Column(children: [header, const Expanded(child: SkeletonList(header: false))]),
          error: (e, _) => Column(children: [header, Expanded(child: ErrorView(message: e.toString(), onRetry: () => ref.read(chatThreadsProvider.notifier).reload()))]),
          data: (rows) {
            final shown = rows.where((t) => _matches(t, me)).toList();
            final recent = rows.where((t) => chatOther(t, me) != null).take(10).toList();
            return RefreshIndicator(
              onRefresh: () => ref.read(chatThreadsProvider.notifier).reload(),
              child: ListView(padding: EdgeInsets.only(bottom: navGap), children: [
                header,
                if (_query.isEmpty && recent.length > 2) _RecentStrip(threads: recent, me: me).animateIn(2),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    if (session.isDriver && _query.isEmpty) ...[
                      _CoordinatorCard(onTap: () => openChatVia(context, ref, () => openCoordinatorThread(ref.read(apiProvider)))).animateIn(2),
                      const SizedBox(height: 10),
                    ],
                    if (rows.isEmpty)
                      _EmptyChats(onNew: () => showNewChat(context, ref))
                    else if (shown.isEmpty)
                      EmptyView(title: tr('No matches'), icon: Iconsax.search_status)
                    else ...[
                      SectionHeader(_query.isEmpty ? tr('All chats') : tr('Results'), count: shown.length),
                      for (var i = 0; i < shown.length; i++)
                        Padding(padding: const EdgeInsets.only(bottom: 8), child: _ThreadCard(thread: shown[i], me: me).animateIn(i + 3)),
                    ],
                  ]),
                ),
              ]),
            );
          },
        ),
      ),
    );
  }
}

/// Recent people as a horizontal row of avatars; a dot marks unread.
class _RecentStrip extends StatelessWidget {
  const _RecentStrip({required this.threads, required this.me});
  final List<Json> threads;
  final String? me;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final brand = BrandColors.of(context);
    return SizedBox(
      height: 98,
      child: ListView.separated(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
        itemCount: threads.length,
        separatorBuilder: (_, _) => const SizedBox(width: 14),
        itemBuilder: (context, i) {
          final t = threads[i];
          final other = chatOther(t, me)!;
          final name = other.str('name') ?? chatTitle(t, me);
          final unread = (t.number('unread') ?? 0) > 0;
          return Pressable(
            onTap: () => openChat(context, t.str('id')!, initial: t),
            child: SizedBox(
              width: 60,
              child: Column(children: [
                Stack(clipBehavior: Clip.none, children: [
                  Container(
                    padding: const EdgeInsets.all(2.5),
                    decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: unread ? brand.accent : Colors.transparent, width: 2.5)),
                    // No Hero here: the same chat's card below already carries the tag.
                    child: ChatAvatar(name: name, imageUrl: other.str('avatarUrl'), size: 48),
                  ),
                  if (unread)
                    Positioned(
                      right: 0,
                      top: 0,
                      child: Container(width: 14, height: 14, decoration: BoxDecoration(color: brand.accent, shape: BoxShape.circle, border: Border.all(color: scheme.surface, width: 2.5))),
                    ),
                ]),
                const SizedBox(height: 5),
                Text(name.split(' ').first, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, fontWeight: unread ? FontWeight.w800 : FontWeight.w600, color: scheme.onSurface)),
              ]),
            ),
          );
        },
      ),
    );
  }
}

/// Drivers: one tap to whoever runs their truck right now.
class _CoordinatorCard extends ConsumerWidget {
  const _CoordinatorCard({required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final brand = BrandColors.of(context);
    return Pressable(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(color: brand.card, borderRadius: BorderRadius.circular(24)),
        child: Row(children: [
          Container(
            width: 48,
            height: 48,
            decoration: BoxDecoration(color: brand.onCard.withValues(alpha: .1), shape: BoxShape.circle),
            child: Icon(Iconsax.headphone, color: brand.onCard, size: 22),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(tr('My coordinator'), style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5, color: brand.onCard)),
              Text(tr('Whoever runs your truck right now'), style: TextStyle(fontSize: 12.5, color: brand.onCard.withValues(alpha: .72))),
            ]),
          ),
          Icon(Iconsax.arrow_right_3, color: brand.onCard, size: 18),
        ]),
      ),
    );
  }
}

class _EmptyChats extends ConsumerWidget {
  const _EmptyChats({required this.onNew});
  final VoidCallback onNew;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final brand = BrandColors.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 40),
      child: Column(children: [
        Container(
          width: 88,
          height: 88,
          decoration: BoxDecoration(color: brand.card, shape: BoxShape.circle),
          child: Icon(Iconsax.messages_2, size: 38, color: brand.onCard),
        ).animate().scaleXY(begin: .6, end: 1, duration: 650.ms, curve: Curves.elasticOut),
        const SizedBox(height: 16),
        Text(tr('No chats yet'), style: headingStyle(18, color: scheme.onSurface)),
        const SizedBox(height: 4),
        Text(tr('Tap New chat to message a colleague.'), textAlign: TextAlign.center, style: TextStyle(color: scheme.onSurfaceVariant)),
        const SizedBox(height: 18),
        SizedBox(width: 200, child: GradientButton(label: tr('New chat'), icon: Iconsax.message_add, onPressed: onNew)),
      ]),
    ).animate().fadeIn(duration: 300.ms);
  }
}

/// One conversation on its own white card.
class _ThreadCard extends ConsumerWidget {
  const _ThreadCard({required this.thread, required this.me});
  final Json thread;
  final String? me;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final brand = BrandColors.of(context);
    final title = chatTitle(thread, me);
    final other = chatOther(thread, me);
    final last = thread.obj('lastMessage');
    final unread = (thread.number('unread') ?? 0).round();
    final mineLast = last?.str('senderId') == me;
    final preview = last == null ? (other?.str('role') != null ? tr.code(other!.str('role')) : thread.str('subject') ?? '') : last.str('body') ?? '';
    final phone = other?.str('phone');
    final at = thread.date('lastMessageAt')?.toLocal();
    final now = DateTime.now();
    final when = at == null
        ? ''
        : (at.year == now.year && at.month == now.month && at.day == now.day)
            ? DateFormat('HH:mm').format(at)
            : DateFormat('d MMM', tr.isSw ? 'sw' : 'en').format(at);

    return Pressable(
      onTap: () => openChat(context, thread.str('id')!, initial: thread),
      child: GestureDetector(
        onLongPress: other == null || phone == null
            ? null
            : () {
                HapticFeedback.mediumImpact();
                showContactSheet(context, ref, name: other.str('name') ?? title, phone: phone, role: tr.code(other.str('role')));
              },
        child: Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(color: scheme.surface, borderRadius: BorderRadius.circular(22)),
          child: Row(children: [
            Hero(tag: 'chat-avatar-${thread.str('id')}', child: ChatAvatar(name: title, imageUrl: other?.str('avatarUrl'), size: 50)),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Expanded(child: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 15.5, fontWeight: unread > 0 ? FontWeight.w900 : FontWeight.w800, color: scheme.onSurface))),
                  const SizedBox(width: 8),
                  Text(when, style: TextStyle(fontSize: 12, fontWeight: unread > 0 ? FontWeight.w800 : FontWeight.w600, color: unread > 0 ? scheme.onSurface : scheme.onSurfaceVariant)),
                ]),
                const SizedBox(height: 3),
                Row(children: [
                  if (mineLast) ...[Icon(Iconsax.tick_circle, size: 14, color: scheme.onSurfaceVariant), const SizedBox(width: 4)],
                  Expanded(
                    child: Text(
                      preview,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 13.5, color: unread > 0 ? scheme.onSurface : scheme.onSurfaceVariant, fontWeight: unread > 0 ? FontWeight.w700 : FontWeight.w500),
                    ),
                  ),
                  if (unread > 0) ...[
                    const SizedBox(width: 8),
                    Container(
                      constraints: const BoxConstraints(minWidth: 24),
                      height: 24,
                      padding: const EdgeInsets.symmetric(horizontal: 7),
                      alignment: Alignment.center,
                      decoration: BoxDecoration(color: brand.accent, borderRadius: BorderRadius.circular(999)),
                      child: Text(unread > 99 ? '99+' : '$unread', style: const TextStyle(color: AppTheme.ink, fontWeight: FontWeight.w800, fontSize: 12)),
                    ).animate(key: ValueKey(unread)).scaleXY(begin: .5, end: 1, duration: 320.ms, curve: Curves.easeOutBack),
                  ],
                ]),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}

/// People the signed-in user may start a chat with, filtered by [query].
final chatPeopleProvider = FutureProvider.autoDispose.family<List<Json>, String>((ref, query) async {
  final api = ref.watch(apiProvider);
  return asJsonList(await api.get('/chat/people', query: {if (query.isNotEmpty) 'q': query}, cache: query.isEmpty));
});

Future<void> showNewChat(BuildContext context, WidgetRef ref) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    showDragHandle: true,
    backgroundColor: Theme.of(context).scaffoldBackgroundColor,
    builder: (_) => FractionallySizedBox(heightFactor: .88, child: _NewChatSheet(parent: context)),
  );
}

class _NewChatSheet extends ConsumerStatefulWidget {
  const _NewChatSheet({required this.parent});

  /// The screen underneath, which opens the chat once the sheet closes.
  final BuildContext parent;

  @override
  ConsumerState<_NewChatSheet> createState() => _NewChatSheetState();
}

class _NewChatSheetState extends ConsumerState<_NewChatSheet> {
  String _query = '';
  Timer? _debounce;

  @override
  void dispose() {
    _debounce?.cancel();
    super.dispose();
  }

  void _open(Future<Json> Function() create) {
    Navigator.of(context).pop();
    openChatVia(widget.parent, ref, create);
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final api = ref.read(apiProvider);
    final people = ref.watch(chatPeopleProvider(_query));
    final scheme = Theme.of(context).colorScheme;

    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
          child: Text(tr('New chat'), style: headingStyle(22, color: scheme.onSurface)),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: SearchField(
            hint: tr('Search by name or job title'),
            onChanged: (v) {
              _debounce?.cancel();
              _debounce = Timer(const Duration(milliseconds: 300), () => setState(() => _query = v.trim()));
            },
          ),
        ),
        if (session.isDriver)
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 0),
            child: Text(
              tr('You can chat with your assigned Transport Coordinator and your company Transport/Operations Managers.'),
              style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
            ),
          ),
        const SizedBox(height: 12),
        if (session.isDriver && _query.isEmpty)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
            child: _CoordinatorCard(onTap: () => _open(() => openCoordinatorThread(api))),
          ),
        Expanded(
          child: people.when(
            skipLoadingOnRefresh: false,
            loading: () => const Center(child: CircularProgressIndicator()),
            error: (e, _) => ErrorView(message: e.toString(), onRetry: () async => ref.invalidate(chatPeopleProvider(_query))),
            data: (rows) {
              if (rows.isEmpty) return EmptyView(title: tr('No one found'), icon: Iconsax.user_search);
              return ListView.builder(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
                itemCount: rows.length,
                itemBuilder: (_, i) {
                  final p = rows[i];
                  final id = p.str('id');
                  final name = p.str('name') ?? '—';
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Pressable(
                      onTap: id == null ? null : () => _open(() => openDirectThread(api, id)),
                      child: Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(color: scheme.surface, borderRadius: BorderRadius.circular(20)),
                        child: Row(children: [
                          ChatAvatar(name: name, imageUrl: p.str('avatarUrl'), size: 44),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: scheme.onSurface)),
                              Text(
                                [p.str('jobTitle') ?? tr.code(p.str('role')), p.str('companyName')].whereType<String>().join(' · '),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(fontSize: 12.5, color: scheme.onSurfaceVariant),
                              ),
                            ]),
                          ),
                          Icon(Iconsax.message_add, size: 19, color: scheme.onSurfaceVariant),
                        ]),
                      ),
                    ).animateIn(i),
                  );
                },
              );
            },
          ),
        ),
      ]),
    );
  }
}
