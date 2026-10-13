import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';

import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/live.dart';
import '../../core/session.dart';

/// The conversation on screen right now. New messages in it are not counted
/// as unread, and its push banners are not shown while the app is open.
final openChatThread = ValueNotifier<String?>(null);

/// Name, role and phone of each participant (from the server's `people`).
List<Json> chatPeople(Json thread) => thread.list('people');

/// The person on the other side of a one-to-one chat, if there is one.
Json? chatOther(Json thread, String? me) {
  final others = chatPeople(thread).where((p) => p.str('id') != me).toList();
  return others.length == 1 ? others.first : null;
}

String chatTitle(Json thread, String? me) => chatOther(thread, me)?.str('name') ?? thread.str('subject') ?? 'Chat';

String chatInitials(String name) {
  final parts = name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
  if (parts.isEmpty) return '?';
  return (parts.first[0] + (parts.length > 1 ? parts.last[0] : '')).toUpperCase();
}

/// My conversations, newest first, kept current by the live link.
class ChatThreadsNotifier extends AsyncNotifier<List<Json>> {
  @override
  Future<List<Json>> build() async {
    ref.watch(actingCompanyProvider);
    final live = ref.watch(liveProvider);
    final subs = [
      live.chat.listen(_onEvent),
      live.connected.listen((_) => reload()),
    ];
    ref.onDispose(() {
      for (final s in subs) {
        s.cancel();
      }
    });
    return _fetch();
  }

  Future<List<Json>> _fetch() async => asJsonList(await ref.read(apiProvider).get('/chat/threads'));

  Future<void> reload() async {
    try {
      state = AsyncData(await _fetch());
    } catch (_) {
      // Keep what is on screen; the next event or reconnect tries again.
    }
  }

  void _onEvent(Json e) {
    final list = state.value;
    if (list == null) return;
    final id = e.str('threadId');
    final i = list.indexWhere((t) => t.str('id') == id);
    if (i < 0) {
      // A conversation someone just started with me.
      if (e.str('type') == 'message') reload();
      return;
    }
    final thread = {...list[i]};
    final next = [...list]..removeAt(i);
    if (e.str('type') == 'read') {
      thread['unread'] = 0;
      next.insert(i, thread);
    } else if (e.str('type') == 'message') {
      final message = e.obj('message');
      if (message == null) return;
      thread['lastMessage'] = message;
      thread['lastMessageAt'] = message['createdAt'];
      final mine = message.str('senderId') == ref.read(apiProvider).userId;
      if (!mine && openChatThread.value != id) thread['unread'] = (thread.number('unread') ?? 0).round() + 1;
      next.insert(0, thread);
    }
    state = AsyncData(next);
  }

  void markReadLocally(String threadId) {
    final list = state.value;
    if (list == null) return;
    state = AsyncData([for (final t in list) t.str('id') == threadId ? {...t, 'unread': 0} : t]);
  }

  /// Puts a thread just opened from a shortcut at the top, if it is new.
  void upsert(Json thread) {
    final list = state.value ?? const <Json>[];
    if (list.any((t) => t.str('id') == thread.str('id'))) return;
    state = AsyncData([thread, ...list]);
  }
}

final chatThreadsProvider = AsyncNotifierProvider.autoDispose<ChatThreadsNotifier, List<Json>>(ChatThreadsNotifier.new);

/// Unread messages across all chats, for the Chats tab badge.
final chatUnreadProvider = Provider.autoDispose<int>((ref) {
  final list = ref.watch(chatThreadsProvider).value ?? const [];
  return list.fold<int>(0, (sum, t) => sum + (t.number('unread') ?? 0).round());
});

enum SendState { sending, failed }

class ChatRoomState {
  const ChatRoomState({required this.thread, required this.messages, required this.hasMore, this.pending = const {}, this.loadingOlder = false});

  final Json thread;

  /// Oldest first. Messages still on their way carry a `_clientId`.
  final List<Json> messages;
  final bool hasMore;

  /// clientId → state, for my messages not yet confirmed by the server.
  final Map<String, SendState> pending;
  final bool loadingOlder;

  ChatRoomState copyWith({Json? thread, List<Json>? messages, bool? hasMore, Map<String, SendState>? pending, bool? loadingOlder}) => ChatRoomState(
        thread: thread ?? this.thread,
        messages: messages ?? this.messages,
        hasMore: hasMore ?? this.hasMore,
        pending: pending ?? this.pending,
        loadingOlder: loadingOlder ?? this.loadingOlder,
      );
}

/// One open conversation: loads the latest page, appends messages as they
/// arrive on the live link, and sends with an optimistic "sending" bubble.
class ChatRoom extends AsyncNotifier<ChatRoomState> {
  ChatRoom(this.threadId);

  final String threadId;
  static const _uuid = Uuid();
  Timer? _readTimer;

  ApiClient get _api => ref.read(apiProvider);

  @override
  Future<ChatRoomState> build() async {
    final live = ref.watch(liveProvider);
    final subs = [
      live.chat.where((e) => e.str('threadId') == threadId).listen(_onEvent),
      live.connected.listen((_) => _catchUp()),
    ];
    ref.onDispose(() {
      _readTimer?.cancel();
      for (final s in subs) {
        s.cancel();
      }
    });
    final data = asJson(await _api.get('/chat/threads/$threadId/messages', cache: true));
    ref.read(chatThreadsProvider.notifier).markReadLocally(threadId);
    return ChatRoomState(thread: data.obj('thread') ?? {}, messages: data.list('messages'), hasMore: data.flag('hasMore'));
  }

  void _onEvent(Json e) {
    if (e.str('type') != 'message') return;
    final message = e.obj('message');
    final current = state.value;
    if (message == null || current == null) return;
    _merge(current, message, clientId: e.str('clientId'));
    if (message.str('senderId') != _api.userId) _scheduleRead();
  }

  /// Adds [message] unless it is already shown; replaces my "sending" bubble.
  void _merge(ChatRoomState current, Json message, {String? clientId}) {
    final id = message.str('id');
    if (current.messages.any((m) => m.str('id') == id)) return;
    final messages = [...current.messages];
    final pending = {...current.pending};
    final local = clientId == null ? -1 : messages.indexWhere((m) => m.str('_clientId') == clientId);
    if (local >= 0) {
      messages[local] = message;
      pending.remove(clientId);
    } else {
      messages.add(message);
    }
    state = AsyncData(current.copyWith(messages: messages, pending: pending));
  }

  /// After the live link drops and returns: fetch anything missed.
  Future<void> _catchUp() async {
    try {
      final data = asJson(await _api.get('/chat/threads/$threadId/messages', cache: false));
      final current = state.value;
      if (current == null) return;
      var next = current;
      for (final m in data.list('messages')) {
        if (!next.messages.any((x) => x.str('id') == m.str('id'))) {
          _merge(next, m);
          next = state.value!;
        }
      }
      ref.read(chatThreadsProvider.notifier).markReadLocally(threadId);
    } catch (_) {}
  }

  void _scheduleRead() {
    _readTimer?.cancel();
    _readTimer = Timer(const Duration(milliseconds: 800), () {
      _api.post('/chat/threads/$threadId/read').catchError((_) => null);
      ref.read(chatThreadsProvider.notifier).markReadLocally(threadId);
    });
  }

  Future<void> send(String text) async {
    final body = text.trim();
    final current = state.value;
    if (body.isEmpty || current == null) return;
    final clientId = _uuid.v4();
    final draft = <String, dynamic>{
      '_clientId': clientId,
      'body': body,
      'senderId': _api.userId,
      'createdAt': DateTime.now().toUtc().toIso8601String(),
    };
    state = AsyncData(current.copyWith(messages: [...current.messages, draft], pending: {...current.pending, clientId: SendState.sending}));
    await _post(clientId, body);
  }

  Future<void> retry(String clientId) async {
    final current = state.value;
    final draft = current?.messages.where((m) => m.str('_clientId') == clientId).firstOrNull;
    if (current == null || draft == null) return;
    state = AsyncData(current.copyWith(pending: {...current.pending, clientId: SendState.sending}));
    await _post(clientId, draft.str('body') ?? '');
  }

  void discard(String clientId) {
    final current = state.value;
    if (current == null) return;
    state = AsyncData(current.copyWith(
      messages: current.messages.where((m) => m.str('_clientId') != clientId).toList(),
      pending: {...current.pending}..remove(clientId),
    ));
  }

  Future<void> _post(String clientId, String body) async {
    try {
      final saved = asJson(await _api.post('/chat/threads/$threadId/messages', {'body': body, 'clientId': clientId}));
      final current = state.value;
      if (current != null) _merge(current, saved, clientId: clientId);
    } catch (_) {
      final current = state.value;
      // The live event may already have confirmed it.
      if (current == null || !current.pending.containsKey(clientId)) return;
      state = AsyncData(current.copyWith(pending: {...current.pending, clientId: SendState.failed}));
    }
  }

  Future<void> loadOlder() async {
    final current = state.value;
    if (current == null || !current.hasMore || current.loadingOlder) return;
    final oldest = current.messages.where((m) => m.str('id') != null).firstOrNull?.str('createdAt');
    if (oldest == null) return;
    state = AsyncData(current.copyWith(loadingOlder: true));
    try {
      final data = asJson(await _api.get('/chat/threads/$threadId/messages', query: {'before': oldest}, cache: false));
      final now = state.value!;
      state = AsyncData(now.copyWith(messages: [...data.list('messages'), ...now.messages], hasMore: data.flag('hasMore'), loadingOlder: false));
    } catch (_) {
      state = AsyncData(state.value!.copyWith(loadingOlder: false));
    }
  }
}

final chatRoomProvider = AsyncNotifierProvider.autoDispose.family<ChatRoom, ChatRoomState, String>(ChatRoom.new);

/// Anyone → anyone they may reach (the server applies the driver limits).
Future<Json> openDirectThread(ApiClient api, String userId) async => asJson(await api.post('/chat/direct', {'userId': userId}));

/// TC → driver: the server checks the driver is under this TC right now.
Future<Json> openDriverThread(ApiClient api, String driverId) async => asJson(await api.post('/fleet/my-fleet/drivers/$driverId/message-thread'));

/// Driver → the coordinator currently running their truck.
Future<Json> openCoordinatorThread(ApiClient api) async => asJson(await api.post('/fleet/me/coordinator-thread'));
