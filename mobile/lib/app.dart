import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'core/appearance.dart';
import 'core/session.dart';
import 'core/theme.dart';
import 'features/auth/change_password_screen.dart';
import 'features/auth/login_screen.dart';
import 'features/driver/driver_shell.dart';
import 'features/shell/role_home.dart';
import 'widgets/maintenance_gate.dart';
import 'widgets/update_banner.dart';
import 'widgets/settings.dart';

/// Lets code outside the widget tree (a tapped push) open a screen.
final rootNavigatorKey = GlobalKey<NavigatorState>();

final routerProvider = Provider<GoRouter>((ref) {
  final session = ref.watch(sessionProvider);
  return GoRouter(
    navigatorKey: rootNavigatorKey,
    initialLocation: '/',
    refreshListenable: session,
    redirect: (context, state) {
      final here = state.matchedLocation;
      switch (session.status) {
        case SessionStatus.restoring:
          return here == '/' ? null : '/';
        case SessionStatus.signedOut:
          return here == '/login' ? null : '/login';
        case SessionStatus.signedIn:
          if (session.mustChangePassword) return here == '/change-password' ? null : '/change-password';
          final home = session.isDriver ? '/driver' : '/staff';
          return here == home ? null : home;
      }
    },
    routes: [
      GoRoute(path: '/', builder: (_, _) => const _Splash()),
      GoRoute(path: '/login', builder: (_, _) => const LoginScreen()),
      GoRoute(path: '/change-password', builder: (_, _) => const ChangePasswordScreen(forced: true)),
      GoRoute(path: '/driver', builder: (_, _) => const DriverShell()),
      GoRoute(path: '/staff', builder: (_, _) => const RoleHome()),
    ],
  );
});

class FleetOpsApp extends ConsumerWidget {
  const FleetOpsApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);
    final themeMode = ref.watch(themeModeProvider);
    final palette = ref.watch(paletteProvider);
    return ListenableBuilder(
      listenable: session,
      builder: (context, _) {
        // Bento Bold: the lime accent, unless the user picked their own colour
        // (a company's dark brand colour would make a poor accent).
        final company = session.user?['company'] as Map?;
        final primary = palette.primary ?? AppTheme.fallbackSeed;
        final secondary = palette.secondary ?? AppTheme.parseHex(company?['brandSecondary'] as String?) ?? AppTheme.companion(primary);
        return MaterialApp.router(
          title: 'FleetOps',
          debugShowCheckedModeBanner: false,
          theme: AppTheme.light(primary, secondary, card: palette.card),
          darkTheme: AppTheme.dark(primary, secondary, card: palette.card),
          themeMode: themeMode,
          scrollBehavior: const AppScrollBehavior(),
          routerConfig: ref.watch(routerProvider),
          builder: (context, child) => MaintenanceGate(child: UpdateBanner(child: child ?? const SizedBox.shrink())),
        );
      },
    );
  }
}

/// Shown while the saved session is restored: the mark springs in and
/// breathes, the name rises, soft card-coloured blobs drift behind and a
/// thin accent bar sweeps along the bottom.
class _Splash extends StatelessWidget {
  const _Splash();

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final brand = BrandColors.of(context);
    final still = MediaQuery.disableAnimationsOf(context);
    Widget blob(double size, Color color) => Container(width: size, height: size, decoration: BoxDecoration(shape: BoxShape.circle, color: color));
    Widget drift(Widget w, Offset to, Duration d) =>
        still ? w : w.animate(onPlay: (c) => c.repeat(reverse: true)).move(begin: Offset.zero, end: to, duration: d, curve: Curves.easeInOut);
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: scheme.brightness == Brightness.dark ? SystemUiOverlayStyle.light : SystemUiOverlayStyle.dark,
      child: Scaffold(
        body: Stack(children: [
          Positioned(top: -120, right: -100, child: drift(blob(320, brand.card.withValues(alpha: .9)), const Offset(-30, 40), 4.seconds)),
          Positioned(bottom: -140, left: -120, child: drift(blob(300, brand.card.withValues(alpha: .6)), const Offset(40, -30), 5.seconds)),
          Center(
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              const BrandMark(size: 104, breathe: true),
              const SizedBox(height: 26),
              Text('FleetOps', style: headingStyle(36, color: scheme.onSurface, letterSpacing: -1.5))
                  .animate()
                  .fadeIn(delay: 220.ms, duration: 400.ms)
                  .slideY(begin: .5, end: 0, delay: 220.ms, duration: 600.ms, curve: Curves.easeOutBack),
              const SizedBox(height: 6),
              Text('Fleet operations, in your pocket', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: scheme.onSurfaceVariant))
                  .animate()
                  .fadeIn(delay: 420.ms, duration: 500.ms),
            ]),
          ),
          Positioned(
            left: 0,
            right: 0,
            bottom: 64,
            child: Center(
              child: ClipRRect(
                borderRadius: BorderRadius.circular(4),
                child: SizedBox(
                  width: 120,
                  height: 5,
                  child: Stack(children: [
                    Container(color: scheme.onSurface.withValues(alpha: .08)),
                    if (!still)
                      FractionallySizedBox(widthFactor: .4, child: Container(decoration: BoxDecoration(color: brand.accent, borderRadius: BorderRadius.circular(4))))
                          .animate(onPlay: (c) => c.repeat())
                          .slideX(begin: -1.1, end: 2.6, duration: 1100.ms, curve: Curves.easeInOutCubic),
                  ]),
                ),
              ),
            ).animate().fadeIn(delay: 500.ms),
          ),
        ]),
      ),
    );
  }
}
