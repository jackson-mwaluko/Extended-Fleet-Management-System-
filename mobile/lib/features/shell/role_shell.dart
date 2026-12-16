import 'dart:ui';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show ProviderListenable;

import '../../core/theme.dart';
import '../common/currency_setting.dart';
import '../common/sync_status.dart';
import '../notifications/notifications.dart';
import '../../core/session.dart';

/// One bottom-nav destination of a role's app.
class RoleTab {
  const RoleTab({required this.label, required this.icon, required this.builder, this.badge});
  final String label;
  final IconData icon;
  final WidgetBuilder builder;

  /// Optional live count shown on the icon (e.g. unread alerts, pending approvals).
  final ProviderListenable<int>? badge;
}

/// Generic shell used by every non-driver role: tabs keep their state, fade
/// in when selected, and refresh when the app returns to the foreground.
class RoleShell extends ConsumerStatefulWidget {
  const RoleShell({super.key, required this.tabs, this.onResume});
  final List<RoleTab> tabs;
  final void Function(WidgetRef ref)? onResume;

  /// Lets a tab jump to a sibling tab, e.g. an overview card opening Approvals.
  static void goTo(BuildContext context, String label) {
    final scope = context.getInheritedWidgetOfExactType<_ShellScope>();
    if (scope == null) return;
    final index = scope.tabs.indexWhere((t) => t.label == label);
    if (index >= 0) scope.select(index);
  }

  /// Whether the surrounding shell has a tab matching [test] (e.g. Chats).
  static bool hasTab(BuildContext context, bool Function(RoleTab tab) test) =>
      context.getInheritedWidgetOfExactType<_ShellScope>()?.tabs.any(test) ?? false;

  @override
  ConsumerState<RoleShell> createState() => _RoleShellState();
}

class _ShellScope extends InheritedWidget {
  const _ShellScope({required this.tabs, required this.select, required super.child});
  final List<RoleTab> tabs;
  final ValueChanged<int> select;

  @override
  bool updateShouldNotify(_ShellScope old) => false;
}

class _RoleShellState extends ConsumerState<RoleShell> with WidgetsBindingObserver {
  int _index = 0;
  final _built = <int>{0};

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    // A new day needs a new exchange rate before revenue converts again.
    WidgetsBinding.instance.addPostFrameCallback((_) { if (mounted) maybePromptDailyRate(context, ref); });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      // Modules switched on or off in Settings, new permissions: without signing out.
      ref.read(sessionProvider).refreshMe();
      ref.invalidate(notificationsProvider);
      widget.onResume?.call(ref);
      maybePromptDailyRate(context, ref);
    }
  }

  void _select(int i) {
    if (i == _index) return;
    HapticFeedback.selectionClick();
    setState(() {
      _index = i;
      _built.add(i);
    });
  }

  @override
  Widget build(BuildContext context) {
    final tabs = widget.tabs;
    return Scaffold(
      extendBody: true,
      body: _ShellScope(tabs: tabs, select: _select, child: Stack(children: [
        for (var i = 0; i < tabs.length; i++)
          Offstage(
            offstage: i != _index,
            child: TickerMode(
              enabled: i == _index,
              // Build lazily so roles with many tabs don't fetch everything at launch.
              child: _built.contains(i)
                  ? KeyedSubtree(key: ValueKey('tab$i'), child: Builder(builder: tabs[i].builder)).animate(key: ValueKey('fade$i$_index')).fadeIn(duration: 220.ms)
                  : const SizedBox.shrink(),
            ),
          ),
      ])),
      bottomNavigationBar: Column(mainAxisSize: MainAxisSize.min, children: [const SyncStatusPill(), FloatingNavBar(tabs: tabs, index: _index, onSelect: _select)]),
    );
  }
}

/// Floating bottom bar: the selected item expands into a tinted pill with
/// its label; others show only the icon.
class FloatingNavBar extends ConsumerWidget {
  const FloatingNavBar({super.key, required this.tabs, required this.index, required this.onSelect});
  final List<RoleTab> tabs;
  final int index;
  final ValueChanged<int> onSelect;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    // A white pill (charcoal in dark mode); the selected tab is an accent pill inside it.
    return SafeArea(
      minimum: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      child: DecoratedBox(
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(999),
          boxShadow: [BoxShadow(color: Colors.black.withValues(alpha: dark ? .4 : .14), blurRadius: 28, offset: const Offset(0, 12), spreadRadius: -8)],
        ),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(999),
          child: BackdropFilter(
            filter: ImageFilter.blur(sigmaX: 18, sigmaY: 18),
            child: Container(
              height: 68,
              padding: const EdgeInsets.symmetric(horizontal: 9),
              decoration: BoxDecoration(
                color: (dark ? const Color(0xFF232320) : Colors.white).withValues(alpha: .96),
                borderRadius: BorderRadius.circular(999),
                border: Border.all(color: dark ? Colors.white.withValues(alpha: .07) : AppTheme.ink.withValues(alpha: .05)),
              ),
              child: Row(children: [
                for (var i = 0; i < tabs.length; i++)
                  _AnimatedFlex(
                    flex: i == index ? 5 : 3,
                    child: _NavItem(tab: tabs[i], selected: i == index, onTap: () => onSelect(i)),
                  ),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}

class _NavItem extends ConsumerWidget {
  const _NavItem({required this.tab, required this.selected, required this.onTap});
  final RoleTab tab;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final brand = BrandColors.of(context);
    final count = tab.badge == null ? 0 : ref.watch(tab.badge!);
    final color = selected ? AppTheme.ink : (Theme.of(context).brightness == Brightness.dark ? const Color(0xFFB9B7AE) : const Color(0xFF6B6963));
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: Center(
        child: AnimatedContainer(
          duration: 320.ms,
          curve: Curves.easeOutCubic,
          padding: EdgeInsets.symmetric(horizontal: selected ? 16 : 8, vertical: 12),
          decoration: BoxDecoration(
            color: selected ? brand.accent : brand.accent.withValues(alpha: 0),
            borderRadius: BorderRadius.circular(999),
          ),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Badge(
              isLabelVisible: count > 0,
              backgroundColor: selected ? AppTheme.ink : brand.accent,
              textColor: selected ? Colors.white : AppTheme.ink,
              label: Text(count > 99 ? '99+' : '$count'),
              child: Icon(tab.icon, color: color, size: 23).animate(target: selected ? 1 : 0).scaleXY(begin: 1, end: 1.1, duration: 260.ms, curve: Curves.easeOutBack),
            ),
            if (selected)
              Flexible(
                child: Padding(
                  padding: const EdgeInsets.only(left: 8),
                  child: Text(tab.label, maxLines: 1, overflow: TextOverflow.fade, softWrap: false, style: TextStyle(color: color, fontWeight: FontWeight.w800, fontSize: 13)),
                ).animate().fadeIn(duration: 220.ms).slideX(begin: -.2, end: 0),
              ),
          ]),
        ),
      ),
    );
  }
}

/// [Expanded] whose flex eases to its new value, so the selected tab grows
/// smoothly instead of snapping.
class _AnimatedFlex extends StatelessWidget {
  const _AnimatedFlex({required this.flex, required this.child});
  final int flex;
  final Widget child;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(end: flex.toDouble()),
        duration: const Duration(milliseconds: 320),
        curve: Curves.easeOutCubic,
        builder: (_, v, child) => Expanded(flex: (v * 100).round(), child: child!),
        child: child,
      );
}
