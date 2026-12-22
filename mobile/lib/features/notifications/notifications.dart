import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/live.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import 'notification_links.dart';

/// In-app notifications. New ones arrive instantly over the live link; the
/// slow poll is a fallback for when that link is down.
final notificationsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  final timer = Timer(const Duration(minutes: 5), ref.invalidateSelf);
  final live = ref.watch(liveProvider).alerts.listen((_) => ref.invalidateSelf());
  ref.onDispose(() {
    timer.cancel();
    live.cancel();
  });
  final data = await ref.watch(apiProvider).get('/notifications', query: {'limit': 100});
  return data is List ? data.whereType<Map>().map((e) => e.cast<String, dynamic>()).toList() : const [];
});

final unreadCountProvider = Provider.autoDispose<int>((ref) {
  final list = ref.watch(notificationsProvider).value ?? const [];
  return list.where((n) => !n.flag('isRead')).length;
});

/// The conversation a chat alert points to (`…?thread=<id>`).
String? _chatThreadOf(Json n) => Uri.tryParse(n.str('link') ?? '')?.queryParameters['thread'];

bool _isCritical(Json n) => const {'CRITICAL', 'HIGH'}.contains(n.str('severity'));
bool _needsAction(Json n) => _isCritical(n) || n.str('severity') == 'ACTION_REQUIRED' || n.flag('requiresAcknowledgement');

/// Icon and colour for a notification's module (NotificationType).
(IconData, Color) _lookOf(Json n, Color fallback) {
  if (_isCritical(n)) return (Iconsax.danger, Accents.red);
  if (_chatThreadOf(n) != null) return (Iconsax.messages_2, Accents.blue);
  return switch (n.str('type')) {
    'FLEET' => (Iconsax.truck, Accents.blue),
    'SHEQ' => (Iconsax.shield_tick, Accents.teal),
    'MAINTENANCE' => (Iconsax.setting_2, Accents.amber),
    'TREASURY' => (Iconsax.wallet_money, Accents.green),
    'LEAVE' => (Iconsax.calendar_1, Accents.violet),
    'REMINDER' => (Iconsax.clock, Accents.violet),
    'TICKET' => (Iconsax.message_question, Accents.blue),
    'SLA_BREACH' => (Iconsax.timer_1, Accents.red),
    'ASSET' || 'LOW_STOCK' || 'LOW_TONER' => (Iconsax.box, Accents.slate),
    'SUBSCRIPTION_RENEWAL' => (Iconsax.refresh, Accents.slate),
    _ => (Iconsax.notification, fallback),
  };
}

enum _Filter { all, unread, action }

class NotificationsTab extends ConsumerStatefulWidget {
  const NotificationsTab({super.key});

  @override
  ConsumerState<NotificationsTab> createState() => _NotificationsTabState();
}

class _NotificationsTabState extends ConsumerState<NotificationsTab> {
  _Filter _filter = _Filter.all;

  /// Marked read on this screen; shown as read straight away, before the server answers.
  final _readNow = <String>{};

  bool _unread(Json n) => !n.flag('isRead') && !_readNow.contains(n.str('id'));

  Future<void> _markRead(Json n) async {
    if (!_unread(n)) return;
    setState(() => _readNow.add(n.str('id')!));
    try {
      await ref.read(apiProvider).patch('/notifications/${n.str('id')}', {'isRead': true});
    } catch (_) {
      if (mounted) setState(() => _readNow.remove(n.str('id')));
    } finally {
      ref.invalidate(notificationsProvider);
    }
  }

  Future<void> _markAll(List<Json> list) async {
    HapticFeedback.mediumImpact();
    final unread = list.where(_unread).toList();
    setState(() => _readNow.addAll(unread.map((n) => n.str('id')!)));
    final api = ref.read(apiProvider);
    await Future.wait(unread.map((n) => api.patch('/notifications/${n.str('id')}', {'isRead': true}).catchError((_) => null)));
    ref.invalidate(notificationsProvider);
  }

  /// Today / Yesterday / This week / Earlier, keeping the server's order.
  List<(String, List<Json>)> _groups(Tr tr, List<Json> rows) {
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    String bucket(DateTime? d) {
      if (d == null) return tr('Earlier');
      final local = d.toLocal();
      final day = DateTime(local.year, local.month, local.day);
      if (!day.isBefore(today)) return tr('Today');
      if (!day.isBefore(today.subtract(const Duration(days: 1)))) return tr('Yesterday');
      if (!day.isBefore(today.subtract(const Duration(days: 7)))) return tr('This week');
      return tr('Earlier');
    }

    final out = <(String, List<Json>)>[];
    for (final n in rows) {
      final b = bucket(n.date('lastOccurredAt') ?? n.date('createdAt'));
      if (out.isEmpty || out.last.$1 != b) out.add((b, []));
      out.last.$2.add(n);
    }
    return out;
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final async = ref.watch(notificationsProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Alerts'))),
      body: async.when(
        skipLoadingOnRefresh: true,
        loading: () => const SkeletonList(),
        error: (e, _) => ErrorView(message: e.toString(), onRetry: () => ref.invalidate(notificationsProvider)),
        data: (rows) {
          final unread = rows.where(_unread).length;
          final action = rows.where((n) => _needsAction(n) && _unread(n)).length;
          final visible = rows
              .where((n) => switch (_filter) {
                    _Filter.all => true,
                    _Filter.unread => _unread(n),
                    _Filter.action => _needsAction(n),
                  })
              .toList();
          var i = 0;
          return RefreshIndicator(
            onRefresh: () => ref.refresh(notificationsProvider.future),
            child: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
              HeroHeader(
                subtitle: tr('Alerts'),
                title: unread == 0 ? tr('All caught up') : '$unread ${tr('unread')}',
                trailing: Container(
                  width: 46,
                  height: 46,
                  decoration: BoxDecoration(color: Colors.white.withValues(alpha: .18), borderRadius: BorderRadius.circular(16)),
                  child: unread == 0
                      ? const Icon(Iconsax.tick_circle, color: Colors.white)
                      : const Icon(Iconsax.notification_bing, color: Colors.white)
                          .animate(onPlay: (c) => c.repeat(reverse: true))
                          .rotate(begin: -.03, end: .03, duration: 900.ms, curve: Curves.easeInOut),
                ),
                bottom: Row(children: [
                  Expanded(
                    child: Wrap(spacing: 8, runSpacing: 8, children: [
                      HeroStat(icon: Iconsax.notification, text: '${rows.length} ${tr('total')}'),
                      if (action > 0) HeroStat(icon: Iconsax.danger, text: '$action ${tr('need action')}'),
                    ]),
                  ),
                  if (unread > 0)
                    Pressable(
                      onTap: () => _markAll(rows),
                      borderRadius: 14,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                        decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(14)),
                        child: Row(mainAxisSize: MainAxisSize.min, children: [
                          Icon(Iconsax.tick_square, size: 16, color: BrandColors.of(context).primary),
                          const SizedBox(width: 6),
                          Text(tr('Mark all read'), style: TextStyle(color: BrandColors.of(context).primary, fontWeight: FontWeight.w800, fontSize: 12.5)),
                        ]),
                      ),
                    ),
                ]),
              ),
              const SizedBox(height: 16),
              FilterPills<_Filter>(
                options: _Filter.values,
                value: _filter,
                counts: {_Filter.all: rows.length, _Filter.unread: unread, _Filter.action: rows.where(_needsAction).length},
                label: (f) => tr(switch (f) {
                  _Filter.all => 'All',
                  _Filter.unread => 'Unread',
                  _Filter.action => 'Action needed',
                }),
                onChanged: (f) => setState(() => _filter = f),
              ),
              if (visible.isEmpty)
                EmptyView(
                  title: _filter == _Filter.all ? tr('No notifications') : tr('All caught up'),
                  subtitle: tr('Nothing new'),
                  icon: Iconsax.notification,
                ).animateIn(0),
              for (final (label, items) in _groups(tr, visible)) ...[
                SectionHeader(label, count: items.length),
                for (final n in items)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: _NotificationCard(
                      key: ValueKey(n.str('id')),
                      n: n,
                      unread: _unread(n),
                      onRead: () => _markRead(n),
                    ).animateIn(i++),
                  ),
              ],
            ]),
          );
        },
      ),
    );
  }
}

/// One alert: module icon, title, time, message (tap to expand) and tags.
/// Swipe right to mark it read.
class _NotificationCard extends ConsumerStatefulWidget {
  const _NotificationCard({super.key, required this.n, required this.unread, required this.onRead});
  final Json n;
  final bool unread;
  final VoidCallback onRead;

  @override
  ConsumerState<_NotificationCard> createState() => _NotificationCardState();
}

class _NotificationCardState extends ConsumerState<_NotificationCard> {
  bool _expanded = false;

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final brand = BrandColors.of(context);
    final dark = scheme.brightness == Brightness.dark;
    final n = widget.n;
    final unread = widget.unread;
    final (icon, color) = _lookOf(n, brand.primary);
    final message = n.str('message');
    final repeats = (n.number('occurrenceCount') ?? 1).round();
    final severity = n.str('severity');

    final card = Pressable(
      onTap: () {
        widget.onRead();
        // Chats, trips (cancelled / allocated) and SHEQ items open their screen.
        if (openNotificationLink(context, n.str('link'), role: ref.read(sessionProvider).role, can: ref.read(sessionProvider).can, session: ref.read(sessionProvider))) return;
        setState(() => _expanded = !_expanded);
      },
      child: AnimatedContainer(
        duration: 300.ms,
        curve: Curves.easeOut,
        decoration: cardDecoration(context, tint: unread ? color : null, borderColor: unread ? color.withValues(alpha: .28) : null).copyWith(
          color: unread ? Color.alphaBlend(color.withValues(alpha: dark ? .10 : .045), dark ? scheme.surfaceContainer : scheme.surface) : null,
        ),
        clipBehavior: Clip.antiAlias,
        child: Stack(children: [
          if (unread)
            Positioned(
              left: 0,
              top: 0,
              bottom: 0,
              width: 4,
              child: DecoratedBox(decoration: BoxDecoration(gradient: LinearGradient(colors: [color, color.withValues(alpha: .3)], begin: Alignment.topCenter, end: Alignment.bottomCenter))),
            ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 14, 14),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Stack(clipBehavior: Clip.none, children: [
                AnimatedContainer(
                  duration: 300.ms,
                  width: 44,
                  height: 44,
                  decoration: BoxDecoration(
                    gradient: unread
                        ? LinearGradient(colors: [color, deepen(color)], begin: Alignment.topLeft, end: Alignment.bottomRight)
                        : LinearGradient(colors: [color.withValues(alpha: .14), color.withValues(alpha: .06)]),
                    borderRadius: BorderRadius.circular(15),
                    boxShadow: unread && !dark ? [BoxShadow(color: color.withValues(alpha: .35), blurRadius: 12, offset: const Offset(0, 5))] : null,
                  ),
                  child: Icon(icon, size: 21, color: unread ? Colors.white : color),
                ),
                if (unread)
                  Positioned(
                    right: -3,
                    top: -3,
                    child: Container(
                      width: 12,
                      height: 12,
                      decoration: BoxDecoration(color: scheme.error, shape: BoxShape.circle, border: Border.all(color: dark ? scheme.surfaceContainer : scheme.surface, width: 2)),
                    ).animate(onPlay: (c) => c.repeat(reverse: true)).scaleXY(begin: .85, end: 1.1, duration: 900.ms),
                  ),
              ]),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Expanded(
                      child: Text(
                        tr(n.str('title') ?? ''),
                        maxLines: _expanded ? null : 2,
                        overflow: _expanded ? null : TextOverflow.ellipsis,
                        style: TextStyle(fontWeight: unread ? FontWeight.w800 : FontWeight.w600, fontSize: 14.5, height: 1.25, color: unread ? scheme.onSurface : scheme.onSurface.withValues(alpha: .8)),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Text(fmtAgo(n.date('lastOccurredAt') ?? n.date('createdAt')),
                        style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: unread ? color : scheme.onSurfaceVariant)),
                  ]),
                  if (message != null && message.isNotEmpty) ...[
                    const SizedBox(height: 4),
                    AnimatedSize(
                      duration: 260.ms,
                      curve: Curves.easeOutCubic,
                      alignment: Alignment.topCenter,
                      child: Text(
                        tr(message),
                        maxLines: _expanded ? null : 2,
                        overflow: _expanded ? null : TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 13, height: 1.35, color: scheme.onSurfaceVariant),
                      ),
                    ),
                  ],
                  if (severity == 'CRITICAL' || severity == 'HIGH' || severity == 'ACTION_REQUIRED' || repeats > 1 || n.str('type') != null) ...[
                    const SizedBox(height: 10),
                    Wrap(spacing: 6, runSpacing: 6, children: [
                      if (_isCritical(n)) Tag(tr('Critical'), color: Accents.red, icon: Iconsax.danger),
                      if (severity == 'ACTION_REQUIRED') Tag(tr('Action needed'), color: Accents.amber, icon: Iconsax.flash_1),
                      if (n.str('type') != null) Tag(tr.code(n.str('type')), color: _isCritical(n) ? Accents.slate : color),
                      if (repeats > 1) Tag('×$repeats', color: Accents.slate, icon: Iconsax.repeat),
                    ]),
                  ],
                ]),
              ),
            ]),
          ),
        ]),
      ),
    );

    if (!unread) return card;
    return Dismissible(
      key: ValueKey('swipe-${n.str('id')}'),
      direction: DismissDirection.startToEnd,
      // Swiping marks it read; the card stays in the list.
      confirmDismiss: (_) async {
        HapticFeedback.selectionClick();
        widget.onRead();
        return false;
      },
      background: Container(
        alignment: Alignment.centerLeft,
        padding: const EdgeInsets.only(left: 22),
        decoration: BoxDecoration(
          gradient: LinearGradient(colors: [Accents.green, Accents.green.withValues(alpha: .4)]),
          borderRadius: BorderRadius.circular(22),
        ),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          const Icon(Iconsax.tick_circle, color: Colors.white),
          const SizedBox(width: 8),
          Text(tr('Mark as read'), style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800)),
        ]),
      ),
      child: card,
    );
  }
}
