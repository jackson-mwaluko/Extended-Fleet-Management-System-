import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/i18n.dart';
import '../../core/sync.dart';
import '../chat/chat_data.dart';
import '../chat/chats_tab.dart';
import '../notifications/notifications.dart';
import '../issues/issues_tab.dart';
import '../shell/role_shell.dart';
import 'driver_data.dart';
import 'history_tab.dart';
import 'home_tab.dart';
import 'me_tab.dart';
import 'post_trip_inspection_screen.dart';
import '../../core/session.dart';

class DriverShell extends ConsumerStatefulWidget {
  const DriverShell({super.key});

  @override
  ConsumerState<DriverShell> createState() => _DriverShellState();
}

class _DriverShellState extends ConsumerState<DriverShell> with WidgetsBindingObserver {
  String? _promptedInspectionId;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  /// Coming back to the app (e.g. after a call with the TC) shows fresh data.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      ref.read(sessionProvider).refreshMe();
      ref.invalidate(driverHomeProvider);
      ref.invalidate(notificationsProvider);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);

    // The post-trip check blocks the next dispatch, so open it once
    // automatically as soon as the backend reports it pending.
    ref.listen(driverHomeProvider, (_, next) {
      final inspection = next.value?.pendingInspection;
      final id = inspection?['id'] as String?;
      if (inspection == null || id == null || id == _promptedInspectionId) return;
      if (ref.read(syncProvider).entries.any((e) => e.kind == 'inspection' && e.refId == id)) return;
      _promptedInspectionId = id;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        Navigator.of(context).push(MaterialPageRoute(builder: (_) => PostTripInspectionScreen(inspection: inspection)));
      });
    });

    return RoleShell(tabs: [
      RoleTab(label: tr('Journey'), icon: Iconsax.truck_fast, builder: (_) => const DriverHomeTab()),
      RoleTab(label: tr('History'), icon: Iconsax.clock, builder: (_) => const DriverHistoryTab()),
      RoleTab(label: tr('Chats'), icon: Iconsax.messages_2, builder: (_) => const ChatsTab(), badge: chatUnreadProvider),
      RoleTab(label: tr('Issues'), icon: Iconsax.message_question, builder: (_) => const IssuesTab()),
      RoleTab(label: tr('Me'), icon: Iconsax.profile_circle, builder: (_) => const DriverMeTab()),
    ]);
  }
}
