import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/date_symbol_data_local.dart';

import 'app.dart';
import 'firebase_options.dart';
import 'core/api_client.dart';
import 'core/appearance.dart';
import 'core/i18n.dart';
import 'core/live.dart';
import 'core/local_db.dart';
import 'core/push.dart';
import 'core/session.dart';
import 'core/sync.dart';
import 'features/chat/chat_data.dart';
import 'features/chat/chat_screen.dart';
import 'features/notifications/notification_links.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Firebase.initializeApp(options: DefaultFirebaseOptions.currentPlatform);
  FirebaseMessaging.onBackgroundMessage(firebaseBackgroundHandler);
  await initializeDateFormatting();
  final strings = await Strings.load();
  final db = await openLocalDb();
  final api = ApiClient(TokenStore())..db = db;
  final push = PushService(api);
  await push.init();
  final session = Session(api)..onSigningOut = push.unregister;
  final sync = SyncService(api, db)..start();
  final live = LiveEvents(api);

  // The live link (instant chat and alerts) runs while someone is signed in
  // and the app is on screen; in the background FCM pushes take over.
  var foreground = true;
  void updateLive() => session.status == SessionStatus.signedIn && foreground ? live.start() : live.stop();
  session.addListener(updateLive);
  AppLifecycleListener(
    onResume: () {
      foreground = true;
      updateLive();
    },
    onHide: () {
      foreground = false;
      updateLive();
    },
  );

  // Tapping a chat push opens that conversation once the app is signed in.
  String? pendingChat;
  void openPendingChat() {
    final id = pendingChat;
    if (id == null || session.status != SessionStatus.signedIn) return;
    // Give the router a moment to land on the home screen first.
    Future<void>.delayed(const Duration(milliseconds: 600), () {
      final navigator = rootNavigatorKey.currentState;
      if (pendingChat != id || navigator == null) return;
      pendingChat = null;
      navigator.push(MaterialPageRoute(builder: (_) => ChatScreen(threadId: id)));
    });
  }

  String? chatIdFrom(Map<String, dynamic> data) => Uri.tryParse(data['link']?.toString() ?? '')?.queryParameters['thread'];

  // Any other push (trip cancelled/allocated, SHEQ invite…) opens its screen the same way.
  String? pendingLink;
  void openPendingLink() {
    final link = pendingLink;
    if (link == null || session.status != SessionStatus.signedIn) return;
    Future<void>.delayed(const Duration(milliseconds: 600), () {
      final context = rootNavigatorKey.currentContext;
      if (pendingLink != link || context == null || !context.mounted) return;
      pendingLink = null;
      openNotificationLink(context, link, role: session.role, can: session.can);
    });
  }

  push.onOpen = (data) {
    pendingChat = chatIdFrom(data);
    if (pendingChat != null) {
      openPendingChat();
      return;
    }
    pendingLink = data['link']?.toString();
    openPendingLink();
  };
  push.suppressForeground = (data) {
    final id = chatIdFrom(data);
    return id != null && id == openChatThread.value;
  };
  session.addListener(openPendingChat);
  session.addListener(openPendingLink);

  // Whenever the signed-in user changes, show their queue and flush it.
  String? lastUser;
  late final ProviderContainer container;
  session.addListener(() {
    if (api.userId == lastUser) return;
    lastUser = api.userId;
    if (lastUser != null) push.register();
    sync.refreshForUser().then((_) => sync.sync());
    container.read(paletteProvider.notifier).restore(api.userId);
  });

  container = ProviderContainer(
    overrides: [
      sessionProvider.overrideWithValue(session),
      stringsProvider.overrideWithValue(strings),
      syncProvider.overrideWithValue(sync),
      liveProvider.overrideWithValue(live),
    ],
    // Screens offer their own Retry; silent automatic retries would hide
    // "no network" from a driver who needs to know an update did not send.
    retry: (_, _) => null,
  );

  runApp(UncontrolledProviderScope(container: container, child: const FleetOpsApp()));

  await container.read(languageProvider.notifier).restore();
  await container.read(themeModeProvider.notifier).restore();
  await session.restore();
  await push.handleLaunch();
  await container.read(languageProvider.notifier).restore(serverDefault: session.user?['language'] as String?);
}
