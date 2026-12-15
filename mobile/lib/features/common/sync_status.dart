import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/local_db.dart';
import '../../core/session.dart';
import '../../core/sync.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../ai/ai_screen.dart';
import '../chat/chat_data.dart';
import '../chat/chats_tab.dart';
import '../notifications/notifications.dart';
import '../shell/role_shell.dart';

/// Pill above the nav bar: offline mode, changes waiting to send, syncing,
/// or changes the server rejected. Hidden when everything is up to date.
class SyncStatusPill extends ConsumerWidget {
  const SyncStatusPill({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final sync = ref.watch(syncProvider);
    final network = ref.watch(apiProvider).network;
    return ListenableBuilder(
      listenable: Listenable.merge([sync, network]),
      builder: (context, _) {
        final pending = sync.pending.length;
        final failed = sync.failed.length;
        final (IconData icon, Color color, String text)? state = switch (true) {
          _ when sync.syncing => (Iconsax.refresh, Accents.blue, '${tr('Sending')} $pending…'),
          _ when failed > 0 => (Iconsax.danger, Accents.red, '$failed ${tr('not accepted — tap to review')}'),
          _ when network.offline && pending > 0 => (Iconsax.cloud_cross, Accents.amber, '${tr('Offline')} · $pending ${tr('waiting to send')}'),
          _ when network.offline => (
              Iconsax.cloud_cross,
              Accents.slate,
              network.showingCacheFrom == null ? tr('Offline') : '${tr('Offline · saved data from')} ${fmtAgo(network.showingCacheFrom)}',
            ),
          _ when pending > 0 => (Iconsax.cloud_change, Accents.amber, '$pending ${tr('waiting to send')}'),
          _ => null,
        };
        return AnimatedSize(
          duration: const Duration(milliseconds: 250),
          curve: Curves.easeOutCubic,
          child: state == null
              ? const SizedBox(width: double.infinity)
              : Padding(
                  padding: const EdgeInsets.fromLTRB(14, 0, 14, 8),
                  child: Pressable(
                    onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const OutboxScreen())),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                      decoration: BoxDecoration(
                        color: state.$2,
                        borderRadius: BorderRadius.circular(16),
                        boxShadow: [BoxShadow(color: state.$2.withValues(alpha: .3), blurRadius: 14, offset: const Offset(0, 6))],
                      ),
                      child: Row(children: [
                        sync.syncing
                            ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                            : Icon(state.$1, color: Colors.white, size: 18),
                        const SizedBox(width: 10),
                        Expanded(child: Text(state.$3, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700))),
                        const Icon(Iconsax.arrow_right_3, color: Colors.white, size: 16),
                      ]),
                    ),
                  ).animate().fadeIn(duration: 250.ms).slideY(begin: .4, end: 0),
                ),
        );
      },
    );
  }
}

/// Everything saved on the phone that has not reached the server yet.
class OutboxScreen extends ConsumerWidget {
  const OutboxScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final sync = ref.watch(syncProvider);
    final network = ref.watch(apiProvider).network;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Waiting to send'))),
      body: ListenableBuilder(
        listenable: Listenable.merge([sync, network]),
        builder: (context, _) {
          final entries = sync.entries;
          return RefreshIndicator(
            onRefresh: sync.sync,
            child: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
              AlertStrip(
                tone: network.offline ? AlertTone.warning : AlertTone.success,
                icon: network.offline ? Iconsax.cloud_cross : Iconsax.cloud_change,
                message: network.offline
                    ? tr('No connection. Your changes are saved on this phone and will be sent automatically when signal returns.')
                    : tr('Connected. Changes are sent automatically.'),
              ),
              const SizedBox(height: 12),
              FilledButton.icon(
                onPressed: sync.syncing || sync.pending.isEmpty ? null : sync.sync,
                icon: sync.syncing ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.refresh),
                label: Text(sync.syncing ? tr('Sending…') : tr('Send now')),
              ),
              if (sync.lastSyncedAt != null) ...[
                const SizedBox(height: 6),
                Text('${tr('Last sent')} ${fmtAgo(sync.lastSyncedAt)}', textAlign: TextAlign.center, style: const TextStyle(fontSize: 12)),
              ],
              if (entries.isEmpty) EmptyView(title: tr('Everything is sent'), icon: Iconsax.cloud_change),
              for (var i = 0; i < entries.length; i++) Padding(padding: const EdgeInsets.only(top: 10), child: _EntryCard(entry: entries[i]).animateIn(i)),
            ]),
          );
        },
      ),
    );
  }
}

class _EntryCard extends ConsumerWidget {
  const _EntryCard({required this.entry});
  final OutboxEntry entry;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final sync = ref.read(syncProvider);
    final failed = entry.status == OutboxStatus.failed;
    // Someone else changed the record first: resending won't help, so the
    // change can be dropped in one tap (no confirmation — it is already obsolete).
    if (failed && entry.isConflict) {
      return TileCard(
        icon: Iconsax.info_circle,
        iconColor: Accents.amber,
        title: entry.label,
        subtitle: '${tr('Someone else already changed this.')} ${entry.errorText ?? ''}'.trim(),
        footer: Row(children: [
          Expanded(child: OutlinedButton.icon(onPressed: () => sync.retry(entry), icon: const Icon(Iconsax.refresh, size: 18), label: Text(tr('Retry')))),
          const SizedBox(width: 10),
          Expanded(child: FilledButton.icon(onPressed: () => sync.discard(entry), icon: const Icon(Iconsax.trash, size: 18), label: Text(tr('Discard')))),
        ]),
      );
    }
    return TileCard(
      icon: failed ? Iconsax.danger : (entry.photoPath != null ? Iconsax.gallery : Iconsax.cloud_change),
      iconColor: failed ? Accents.red : Accents.amber,
      title: entry.label,
      subtitle: failed ? entry.errorText : '${tr('Saved')} ${fmtDateTime(entry.createdAt, lang: tr.lang)}${entry.photoPath != null ? ' · ${tr('with photo')}' : ''}',
      footer: failed
          ? Row(children: [
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: () async {
                    final ok = await showDialog<bool>(
                      context: context,
                      builder: (ctx) => AlertDialog(
                        title: Text(tr('Discard this change?')),
                        content: Text(tr('It will not be sent to the server.')),
                        actions: [
                          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
                          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(tr('Discard'))),
                        ],
                      ),
                    );
                    if (ok == true) await sync.discard(entry);
                  },
                  icon: const Icon(Iconsax.trash, size: 18),
                  label: Text(tr('Discard')),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(child: FilledButton.icon(onPressed: () => sync.retry(entry), icon: const Icon(Iconsax.refresh, size: 18), label: Text(tr('Retry')))),
            ])
          : null,
    );
  }
}

/// Bell with unread count, used in every home tab's app bar. Roles whose
/// bottom bar has no Chats tab also get a chat button here, so everyone can
/// reach their conversations.
class AlertsBell extends ConsumerWidget {
  const AlertsBell({super.key, this.onHero = false});

  /// Frosted-glass white buttons for an Aurora header.
  final bool onHero;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final count = ref.watch(unreadCountProvider);
    final bell = IconButton(
      style: onHero ? heroIconButtonStyle(context) : null,
      onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const NotificationsTab())),
      icon: Badge(
        isLabelVisible: count > 0,
        backgroundColor: onHero ? BrandColors.of(context).accent : null,
        textColor: onHero ? AppTheme.ink : null,
        label: Text(count > 99 ? '99+' : '$count'),
        child: const Icon(Iconsax.notification),
      ),
    );
    final gap = onHero ? const SizedBox(width: 8) : const SizedBox.shrink();
    // Ask AI sits beside the bell on every home; it hides itself where the assistant is off.
    final ai = AskAiButton(onHero: onHero);
    if (RoleShell.hasTab(context, (t) => t.badge == chatUnreadProvider)) return Row(mainAxisSize: MainAxisSize.min, children: [ai, gap, bell]);
    return Row(mainAxisSize: MainAxisSize.min, children: [ai, gap, ChatsButton(onHero: onHero), gap, bell]);
  }
}


class ChatsButton extends ConsumerWidget {
  const ChatsButton({super.key, this.onHero = false});
  final bool onHero;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final count = ref.watch(chatUnreadProvider);
    return IconButton(
      style: onHero ? heroIconButtonStyle(context) : null,
      tooltip: tr('Chats'),
      onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ChatsTab(standalone: true))),
      icon: Badge(isLabelVisible: count > 0, label: Text(count > 99 ? '99+' : '$count'), child: const Icon(Iconsax.messages_2)),
    );
  }
}

/// Signs out, warning first when changes are still waiting on this phone
/// (they stay saved and send next time the same user signs in).
Future<void> confirmSignOut(BuildContext context, WidgetRef ref) async {
  final tr = ref.read(trProvider);
  final waiting = ref.read(syncProvider).entries.length;
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      icon: Icon(Iconsax.logout, size: 32, color: waiting > 0 ? Accents.amber : Theme.of(ctx).colorScheme.error),
      title: Text(waiting > 0 ? tr('Changes not sent yet') : tr('Sign out?')),
      content: Text(waiting > 0
          ? '$waiting ${tr('changes are still saved on this phone. They will be sent the next time you sign in here with a connection.')}'
          : tr('You will need your password to sign in again. Saved screens are cleared from this phone.')),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
        FilledButton(
          style: FilledButton.styleFrom(backgroundColor: Theme.of(ctx).colorScheme.error),
          onPressed: () => Navigator.pop(ctx, true),
          child: Text(tr('Sign out')),
        ),
      ],
    ),
  );
  if (ok != true) return;
  await ref.read(sessionProvider).logout();
}
